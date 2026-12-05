import { toast } from 'sonner'
import { expect, it, vi } from 'vitest'
import { PublishAttempt } from './publish-attempt'
import { showPublishToast } from './publish-toast'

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

  attempt.setDifficulty(24)
  expect(toast.loading).toHaveBeenLastCalledWith(
    'Computing PoW (difficulty 24)...',
    expect.objectContaining({ id: 'send' })
  )

  expect(attempt.cancel()).toBe(true)
  await promise.catch(() => {})
  expect(toast.dismiss).toHaveBeenCalledWith('send')
  expect(onCancel).toHaveBeenCalledOnce()
  expect(toast.error).not.toHaveBeenCalled()
})
