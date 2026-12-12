import { hasBlossomScheme } from '@/lib/blossom-uri'
import { isInsecureUrl } from '@/lib/url'
import { useUserPreferences } from '@/providers/UserPreferencesProvider'
import blossomService from '@/services/blossom.service'
import { useCallback, useEffect, useMemo, useState } from 'react'

const FALLBACK_TIMEOUT_MS = 5000

export function useBlossomUrl(src: string, pubkey?: string) {
  const { allowInsecureConnection } = useUserPreferences()
  const isBlossom = hasBlossomScheme(src)
  const blocked = !allowInsecureConnection && isInsecureUrl(src)
  const source = useMemo(
    () => ({ src, pubkey, allowInsecure: allowInsecureConnection }),
    [src, pubkey, allowInsecureConnection]
  )
  const [state, setState] = useState<{ source: typeof source; url?: string; error: boolean }>()
  const current = state?.source === source ? state : undefined
  const url = blocked
    ? undefined
    : current
      ? current.url
      : blossomService.peekValidUrl(src, pubkey, allowInsecureConnection)
  const error = blocked || (current?.error ?? false)

  useEffect(() => {
    if (blocked || (!isBlossom && !pubkey)) return

    let cancelled = false
    const timer = isBlossom
      ? undefined
      : setTimeout(() => {
          if (!cancelled) setState({ source, url: src, error: false })
        }, FALLBACK_TIMEOUT_MS)

    void blossomService.getValidUrl(src, pubkey, allowInsecureConnection).then((resolved) => {
      if (!cancelled) setState({ source, url: resolved, error: !resolved })
      clearTimeout(timer)
    })

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [source, src, pubkey, blocked, isBlossom, allowInsecureConnection])

  const handleError = useCallback(async () => {
    const nextUrl = await blossomService.tryNextUrl(src, { ...source, failedUrl: url })
    setState((previous) => {
      if (previous?.source !== source && isBlossom) return previous
      return { source, url: nextUrl ?? url, error: !nextUrl }
    })
  }, [src, source, url, isBlossom])

  const markSuccess = useCallback(() => {
    if (url) blossomService.markAsSuccess(src, url, source)
  }, [src, source, url])

  return { url, error, handleError, markSuccess }
}
