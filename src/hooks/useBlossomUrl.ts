import { hasBlossomScheme } from '@/lib/blossom-uri'
import { isInsecureUrl } from '@/lib/url'
import { useUserPreferences } from '@/providers/UserPreferencesProvider'
import blossomService from '@/services/blossom.service'
import { acquireBlossomUri } from '@/services/blossom-uri-resolver.service'
import { useCallback, useEffect, useState } from 'react'

const FALLBACK_TIMEOUT_MS = 5000

function computeInitial(src: string, pubkey: string | undefined, allowInsecureConnection: boolean) {
  if (hasBlossomScheme(src)) return { url: undefined, error: false }
  if (!allowInsecureConnection && isInsecureUrl(src)) {
    return { url: undefined, error: true }
  }
  if (!pubkey) {
    return { url: src, error: false }
  }
  return { url: blossomService.peekValidUrl(src, pubkey), error: false }
}

export function useBlossomUrl(src: string, pubkey?: string) {
  const { allowInsecureConnection } = useUserPreferences()
  const isBlossom = hasBlossomScheme(src)
  const [{ url: legacyUrl, error: legacyError }, setState] = useState(() =>
    computeInitial(src, pubkey, allowInsecureConnection)
  )

  const [verified, setVerified] = useState<{
    src: string
    pubkey?: string
    allowInsecure: boolean
    url?: string
    error: boolean
  }>()
  const current =
    verified?.src === src &&
    verified.pubkey === pubkey &&
    verified.allowInsecure === allowInsecureConnection
      ? verified
      : undefined
  const url = isBlossom ? current?.url : legacyUrl
  const error = isBlossom ? (current?.error ?? false) : legacyError

  useEffect(() => {
    if (!isBlossom) return
    let cancelled = false
    const download = acquireBlossomUri(src, pubkey, allowInsecureConnection)
    void download.result.then((url) => {
      if (!cancelled) {
        setVerified({ src, pubkey, allowInsecure: allowInsecureConnection, url, error: !url })
      }
    })
    return () => {
      cancelled = true
      download.release()
      setVerified(undefined)
    }
  }, [src, pubkey, allowInsecureConnection, isBlossom])

  useEffect(() => {
    if (isBlossom) {
      setState({ url: undefined, error: false })
      return
    }
    if (!allowInsecureConnection && isInsecureUrl(src)) {
      setState({ url: undefined, error: true })
      return
    }

    if (!pubkey) {
      setState({ url: src, error: false })
      return
    }

    let cancelled = false
    const timer = setTimeout(() => {
      if (cancelled) return
      setState({ url: src, error: false })
    }, FALLBACK_TIMEOUT_MS)

    blossomService.getValidUrl(src, pubkey).then((validUrl) => {
      if (cancelled) return
      setState({ url: validUrl, error: false })
      clearTimeout(timer)
    })

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [src, pubkey, allowInsecureConnection, isBlossom])

  const handleError = useCallback(async () => {
    if (isBlossom) {
      setVerified((current) => current && { ...current, error: true })
      return
    }
    const nextUrl = await blossomService.tryNextUrl(src)
    if (nextUrl) {
      setState({ url: nextUrl, error: false })
    } else {
      setState((prev) => ({ url: prev.url, error: true }))
    }
  }, [src, isBlossom])

  const markSuccess = useCallback(() => {
    if (!isBlossom) blossomService.markAsSuccess(src, url || src)
  }, [src, url, isBlossom])

  return { url, error, handleError, markSuccess }
}
