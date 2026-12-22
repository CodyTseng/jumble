import { SLOW_POW_WARNING_THRESHOLD } from '@/constants'
import i18n from '@/i18n'
import type { MouseEvent } from 'react'
import { toast } from 'sonner'
import type { PublishAttempt } from './publish-attempt'
import { SignerApprovalCancelledError } from './signer-approval'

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
        description:
          minPow !== undefined && minPow > SLOW_POW_WARNING_THRESHOLD
            ? i18n.t('Computing proof of work may take a long time.')
            : undefined,
        dismissible: !attempt?.canCancel,
        action: attempt?.canCancel
          ? {
              label: i18n.t('Cancel'),
              onClick: (event) => {
                event.preventDefault()
                attempt.cancel()
              }
            }
          : undefined
      }
    )
  }

  const cancel = () => {
    cancelled = true
    cleanup()
    toast.dismiss(id)
    onCancel?.()
  }
  const cleanup = () => {
    attempt?.removeEventListener('change', loading)
    attempt?.removeEventListener('cancel', cancel)
  }

  loading()
  attempt?.addEventListener('change', loading)
  attempt?.addEventListener('cancel', cancel)
  void promise.then(
    () => {
      cleanup()
      if (!cancelled) {
        toast.success(success, { id, description: undefined, action: undefined, dismissible: true })
      }
    },
    (error: unknown) => {
      cleanup()
      if (cancelled) return
      if (error instanceof SignerApprovalCancelledError) {
        if (error.source === 'user') cancel()
        else toast.dismiss(id)
        return
      }
      toast.error(failure(error), {
        id,
        description: undefined,
        duration: openDrafts ? Infinity : undefined,
        action: openDrafts ? { label: i18n.t('Open drafts'), onClick: openDrafts } : undefined,
        dismissible: true
      })
    }
  )
}
