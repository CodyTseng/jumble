import i18n from '@/i18n'
import type { MouseEvent } from 'react'
import { toast } from 'sonner'
import type { PublishAttempt } from './publish-attempt'

export function showPublishToast({
  promise,
  attempt,
  success,
  failure,
  onCancel,
  openDrafts
}: {
  promise: Promise<unknown>
  attempt?: PublishAttempt
  success: string
  failure: (error: unknown) => string
  onCancel?: () => void
  openDrafts?: (event: MouseEvent<HTMLButtonElement>) => void
}) {
  let id: string | number
  let cancelled = false
  const loading = () => {
    const minPow = attempt?.difficulty
    id = toast.loading(
      minPow === undefined
        ? i18n.t('Sending...')
        : i18n.t('Computing PoW (difficulty {{minPow}})...', { minPow }),
      {
        id,
        dismissible: !attempt?.canCancel,
        action: attempt?.canCancel
          ? {
              label: i18n.t('Cancel'),
              onClick: (event) => {
                event.preventDefault()
                if (!attempt.cancel()) return
                cancelled = true
                attempt.removeEventListener('change', loading)
                toast.dismiss(id)
                onCancel?.()
              }
            }
          : undefined
      }
    )
  }

  loading()
  attempt?.addEventListener('change', loading)
  void promise.then(
    () => {
      attempt?.removeEventListener('change', loading)
      if (!cancelled) toast.success(success, { id, action: undefined, dismissible: true })
    },
    (error: unknown) => {
      attempt?.removeEventListener('change', loading)
      if (cancelled) return
      toast.error(failure(error), {
        id,
        duration: openDrafts ? Infinity : undefined,
        action: openDrafts ? { label: i18n.t('Open drafts'), onClick: openDrafts } : undefined,
        dismissible: true
      })
    }
  )
}
