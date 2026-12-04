import { hasBlossomScheme, parseBlossomUri } from '@/lib/blossom-uri'
import { cn } from '@/lib/utils'
import { useContentPolicy } from '@/providers/ContentPolicyProvider'
import { useUserPreferences } from '@/providers/UserPreferencesProvider'
import { acquireBlossomUri } from '@/services/blossom-uri-resolver.service'
import blossomService from '@/services/blossom.service'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import AudioPlayer from '../AudioPlayer'
import VideoPlayer from '../VideoPlayer'
import ExternalLink from '../ExternalLink'
import { getVideoDisplayStyle, VideoSize } from '../VideoPlayer/display-size'

const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'opus', 'wma']

type MediaInfo = { type: 'video'; dim: VideoSize } | { type: 'audio' }

function probeMediaType(url: string): Promise<MediaInfo | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    video.src = url
    video.preload = 'metadata'

    const cleanup = () => {
      video.onloadedmetadata = null
      video.onerror = null
      video.src = ''
    }

    video.onloadedmetadata = () => {
      const info: MediaInfo =
        video.videoWidth > 0 && video.videoHeight > 0
          ? { type: 'video', dim: { width: video.videoWidth, height: video.videoHeight } }
          : { type: 'audio' }
      cleanup()
      resolve(info)
    }
    video.onerror = () => {
      cleanup()
      resolve(null)
    }
  })
}

export default function MediaPlayer({
  src,
  pubkey,
  className,
  mustLoad = false,
  dim
}: {
  src: string
  pubkey?: string
  className?: string
  mustLoad?: boolean
  dim?: { width: number; height: number }
}) {
  const { t } = useTranslation()
  const { autoLoadMedia } = useContentPolicy()
  const { allowInsecureConnection } = useUserPreferences()
  const [display, setDisplay] = useState(autoLoadMedia)
  const [detectedMedia, setDetectedMedia] = useState<{
    src: string
    pubkey?: string
    info: MediaInfo
  } | null>(null)
  const mediaInfo =
    detectedMedia?.src === src && detectedMedia.pubkey === pubkey ? detectedMedia.info : null
  const [error, setError] = useState(false)

  useEffect(() => {
    if (autoLoadMedia) {
      setDisplay(true)
    } else {
      setDisplay(false)
    }
  }, [autoLoadMedia])

  useEffect(() => {
    if (!mustLoad && !display) {
      setDetectedMedia(null)
      return
    }
    if (!src) {
      setDetectedMedia(null)
      return
    }

    let cancelled = false
    let release: (() => void) | undefined
    setError(false)

    const detect = async () => {
      let extension: string | undefined
      try {
        extension = hasBlossomScheme(src)
          ? parseBlossomUri(src)?.extension
          : new URL(src).pathname.split('.').pop()?.toLowerCase()
      } catch {
        // ignore
      }
      if (extension && AUDIO_EXTENSIONS.includes(extension)) {
        if (!cancelled) setDetectedMedia({ src, pubkey, info: { type: 'audio' } })
        return
      }

      if (hasBlossomScheme(src)) {
        const download = acquireBlossomUri(src, pubkey, allowInsecureConnection)
        release = download.release
        const url = await download.result
        if (cancelled) return
        const info = url && (await probeMediaType(url))
        if (cancelled) return
        if (info) setDetectedMedia({ src, pubkey, info })
        else setError(true)
        return
      }

      let probeUrl = pubkey ? await blossomService.getValidUrl(src, pubkey) : src
      if (cancelled) return

      while (!cancelled) {
        const info = await probeMediaType(probeUrl)
        if (cancelled) return
        if (info) {
          setDetectedMedia({ src, pubkey, info })
          blossomService.markAsSuccess(src, probeUrl)
          return
        }
        const nextUrl = pubkey ? await blossomService.tryNextUrl(src) : null
        if (cancelled) return
        if (!nextUrl) {
          setError(true)
          return
        }
        probeUrl = nextUrl
      }
    }

    detect()

    return () => {
      cancelled = true
      release?.()
    }
  }, [src, pubkey, display, mustLoad, allowInsecureConnection])

  if (error) {
    return <ExternalLink url={src} />
  }

  if (!mustLoad && !display) {
    return (
      <div
        className="text-primary w-fit cursor-pointer truncate hover:underline"
        onClick={(e) => {
          e.stopPropagation()
          setDisplay(true)
        }}
      >
        [{t('Click to load media')}]
      </div>
    )
  }

  if (!mediaInfo) {
    return (
      <div
        className={cn('bg-muted block overflow-hidden rounded-xl border', className)}
        style={getVideoDisplayStyle(dim)}
      />
    )
  }

  if (mediaInfo.type === 'video') {
    return <VideoPlayer src={src} pubkey={pubkey} className={className} dim={mediaInfo.dim} />
  }

  return <AudioPlayer src={src} pubkey={pubkey} className={className} />
}
