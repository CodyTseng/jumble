import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cancelSignerApprovals,
  getSignerApprovalSnapshot,
  SignerApprovalCancelledError,
  withSignerApproval
} from './signer-approval'

vi.mock('i18next', () => ({ t: (key: string) => key }))

describe('signer approval status', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cancelSignerApprovals()
    vi.useRealTimers()
  })

  it('appears after a delay and still accepts approval after 30 seconds', async () => {
    const reply = pendingReply()
    const signing = withSignerApproval(() => reply.promise)

    expect(getSignerApprovalSnapshot()).toBe(false)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(getSignerApprovalSnapshot()).toBe(true)

    reply.resolve('signed')
    await expect(signing).resolves.toBe('signed')
    expect(getSignerApprovalSnapshot()).toBe(false)
  })

  it('times out at five minutes, hides the indicator and ignores a late approval', async () => {
    const reply = pendingReply()
    const publish = vi.fn()
    const timedOut = expect(withSignerApproval(() => reply.promise).then(publish)).rejects.toThrow(
      'Signer did not respond in time'
    )
    await vi.advanceTimersByTimeAsync(299_999)
    expect(getSignerApprovalSnapshot()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await timedOut
    expect(getSignerApprovalSnapshot()).toBe(false)
    reply.resolve('late')
    await Promise.resolve()
    expect(publish).not.toHaveBeenCalled()
  })

  it('cancels the current batch and discards late signatures without affecting a retry', async () => {
    const reply = pendingReply()
    const lateError = pendingReply()
    const publish = vi.fn()
    const first = withSignerApproval(() => reply.promise).then(publish)
    const second = withSignerApproval(() => lateError.promise).then(publish)
    const results = Promise.allSettled([first, second])

    await vi.advanceTimersByTimeAsync(1_000)
    cancelSignerApprovals()
    expect(await results).toEqual([
      { status: 'rejected', reason: expect.any(SignerApprovalCancelledError) },
      { status: 'rejected', reason: expect.any(SignerApprovalCancelledError) }
    ])
    expect(getSignerApprovalSnapshot()).toBe(false)

    const retry = withSignerApproval(async () => 'retry').then(publish)
    reply.resolve('late signature')
    lateError.reject(new Error('late rejection'))
    await retry
    expect(publish.mock.calls).toEqual([['retry']])
  })

  it('cancels a single publish attempt and propagates a real signer error', async () => {
    const attempt = new AbortController()
    const slowReply = pendingReply()
    const failure = pendingReply()
    const signing = withSignerApproval(() => slowReply.promise, attempt.signal)
    const other = withSignerApproval(() => failure.promise)

    await vi.advanceTimersByTimeAsync(1_000)
    attempt.abort()
    await expect(signing).rejects.toBe(attempt.signal.reason)
    expect(getSignerApprovalSnapshot()).toBe(true)

    const error = new Error('Signer rejected the signature')
    failure.reject(error)
    await expect(other).rejects.toBe(error)
    expect(getSignerApprovalSnapshot()).toBe(false)
  })
})

function pendingReply() {
  let resolve!: (value: string) => void
  let reject!: (error: Error) => void
  const promise = new Promise<string>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}
