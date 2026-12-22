import { toast } from 'sonner'
import { expect, it, vi } from 'vitest'
import { PublishAttempt } from './publish-attempt'
import { showPublishToast } from './publish-toast'
import { SignerApprovalCancelledError } from './signer-approval'

vi.mock('@/i18n', () => ({
  default: {
    t: (key: string, options?: { minPow: number }) =>
      key.replace('{{minPow}}', String(options?.minPow))
  }
}))
vi.mock('sonner', () => ({
  toast: { loading: vi.fn(() => 'send'), dismiss: vi.fn(), error: vi.fn(), success: vi.fn() }
}))

it('dismisses the toast and returns to drafts when the editor cancels the same send', async () => {
  const attempt = new PublishAttempt()
  const onCancel = vi.fn()
  const promise = new Promise((_, reject) => {
    attempt.signal.addEventListener('abort', () => reject(attempt.signal.reason), { once: true })
  })
  showPublishToast({ attempt, promise, success: 'Published', failure: () => 'Failed', onCancel })

  attempt.setDifficulty(20)
  expect(toast.loading).toHaveBeenLastCalledWith(
    'Computing PoW (difficulty 20)...',
    expect.objectContaining({ id: 'send', description: undefined })
  )

  attempt.setDifficulty(21)
  expect(toast.loading).toHaveBeenLastCalledWith(
    'Computing PoW (difficulty 21)...',
    expect.objectContaining({
      id: 'send',
      description: 'Computing proof of work may take a long time.',
      action: expect.objectContaining({ label: 'Cancel' })
    })
  )

  attempt.setDifficulty()
  expect(toast.loading).toHaveBeenLastCalledWith(
    'Sending...',
    expect.objectContaining({ id: 'send', description: undefined })
  )

  attempt.setDifficulty(21)
  expect(attempt.cancel()).toBe(true)
  await promise.catch(() => {})
  expect(toast.dismiss).toHaveBeenCalledWith('send')
  expect(onCancel).toHaveBeenCalledOnce()
  expect(toast.error).not.toHaveBeenCalled()
})

it.each(['user', 'session'] as const)(
  'dismisses a signer approval cancelled by %s without a failure toast',
  async (source) => {
    vi.clearAllMocks()
    const onCancel = vi.fn()
    const promise = Promise.reject(new SignerApprovalCancelledError(source))
    showPublishToast({
      attempt: new PublishAttempt(),
      promise,
      success: 'Published',
      failure: () => 'Failed',
      onCancel
    })

    await promise.catch(() => {})
    expect(toast.dismiss).toHaveBeenCalledWith('send')
    expect(toast.error).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalledTimes(source === 'user' ? 1 : 0)
  }
)
