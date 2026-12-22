import { t } from 'i18next'

export const SIGNER_TIMEOUT_MS = 5 * 60_000
const SHOW_DELAY_MS = 1000

const pending = new Set<AbortController>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
let visible = false

export class SignerApprovalCancelledError extends Error {
  constructor(readonly source: 'user' | 'session' = 'session') {
    super('Signer approval cancelled')
  }
}

function setVisible(nextVisible: boolean) {
  if (visible === nextVisible) return
  visible = nextVisible
  listeners.forEach((listener) => listener())
}

export function subscribeToSignerApproval(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSignerApprovalSnapshot() {
  return visible
}

export function cancelSignerApprovals() {
  for (const controller of pending) {
    controller.abort(new SignerApprovalCancelledError('user'))
  }
}

export async function withSignerApproval<T>(
  request: () => Promise<T>,
  ...signals: AbortSignal[]
): Promise<T> {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, ...signals])
  signal.throwIfAborted()

  if (pending.size === 0) {
    timer = setTimeout(() => setVisible(true), SHOW_DELAY_MS)
  }
  pending.add(controller)

  const timeout = setTimeout(() => {
    controller.abort(new Error(t('Signer did not respond in time')))
  }, SIGNER_TIMEOUT_MS)
  let rejectOnAbort!: () => void
  const aborted = new Promise<never>((_, reject) => {
    rejectOnAbort = () => reject(signal.reason)
    signal.addEventListener('abort', rejectOnAbort, { once: true })
  })
  try {
    // Starting in a microtask also observes synchronous errors from extensions.
    const result = await Promise.race([
      Promise.resolve().then(() => {
        signal.throwIfAborted()
        return request()
      }),
      aborted
    ])
    signal.throwIfAborted()
    return result
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', rejectOnAbort)
    pending.delete(controller)
    if (pending.size === 0) {
      clearTimeout(timer)
      timer = undefined
      setVisible(false)
    }
  }
}
