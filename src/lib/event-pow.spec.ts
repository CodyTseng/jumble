import { afterEach, describe, expect, it, vi } from 'vitest'
import { minePow } from './event-pow'

const draft = {
  kind: 30023,
  created_at: 123,
  pubkey: 'a'.repeat(64),
  tags: [['d', 'article']],
  content: 'Article content'
}

class TestWorker {
  onmessage?: (event: { data: unknown }) => void
  onerror?: (event: { message: string }) => void
  postMessage = vi.fn()
  terminate = vi.fn()
}

function mockWorker() {
  const worker = new TestWorker()
  const constructor = vi.fn(function () {
    return worker
  })
  vi.stubGlobal('Worker', constructor)
  return { worker, constructor }
}

describe('minePow', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('does not start a worker for an already aborted request', async () => {
    const { constructor } = mockWorker()
    const controller = new AbortController()
    controller.abort()

    await expect(minePow(draft, 24, controller.signal)).rejects.toBe(controller.signal.reason)
    expect(constructor).not.toHaveBeenCalled()
  })

  it('terminates on cancellation and discards a late result', async () => {
    const { worker } = mockWorker()
    const controller = new AbortController()
    const mining = minePow(draft, 24, controller.signal)

    expect(worker.postMessage).toHaveBeenCalledWith({ unsigned: draft, difficulty: 24 })
    controller.abort()
    expect(worker.terminate).toHaveBeenCalledOnce()

    worker.onmessage?.({ data: { ...draft, id: 'late result' } })
    await expect(mining).rejects.toBe(controller.signal.reason)
  })

  it('terminates a failed worker and can retry with a fresh one', async () => {
    const first = mockWorker().worker
    const mining = minePow(draft, 24)
    first.onerror?.({ message: 'Worker failed' })
    await expect(mining).rejects.toThrow('Worker failed')
    expect(first.terminate).toHaveBeenCalledOnce()

    const second = mockWorker().worker
    const controller = new AbortController()
    const retry = minePow(draft, 8, controller.signal)
    const result = { ...draft, id: 'mined' }
    second.onmessage?.({ data: result })
    await expect(retry).resolves.toEqual(result)
    controller.abort()
    expect(second.terminate).toHaveBeenCalledOnce()
  })
})
