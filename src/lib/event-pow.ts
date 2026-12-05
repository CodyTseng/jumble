import type { Event, UnsignedEvent } from 'nostr-tools'

export async function minePow(
  unsigned: UnsignedEvent,
  difficulty: number,
  signal?: AbortSignal
): Promise<Omit<Event, 'sig'>> {
  signal?.throwIfAborted()
  const worker = new Worker(new URL('./event-pow.worker.ts', import.meta.url), { type: 'module' })

  return new Promise((resolve, reject) => {
    const stop = () => {
      worker.terminate()
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => {
      stop()
      reject(signal?.reason)
    }
    const fail = (error: unknown) => {
      stop()
      reject(error)
    }

    worker.onmessage = ({ data }) => {
      stop()
      resolve(data)
    }
    worker.onerror = ({ message }) => fail(new Error(message || 'Failed to compute proof of work'))
    worker.onmessageerror = () => fail(new Error('Failed to read proof of work result'))
    signal?.addEventListener('abort', abort, { once: true })

    try {
      worker.postMessage({ unsigned, difficulty })
    } catch (error) {
      fail(error)
    }
  })
}
