import { hasBlossomScheme } from '@/lib/blossom-uri'
import { useImageSave } from '@/hooks/useImageSave'
import { randomString } from '@/lib/random'
import { cn } from '@/lib/utils'
import { useContentPolicy } from '@/providers/ContentPolicyProvider'
import { useNotePreview } from '@/providers/NotePreviewProvider'
import { useUserPreferences } from '@/providers/UserPreferencesProvider'
import { acquireBlossomUri } from '@/services/blossom-uri-resolver.service'
import blossomService from '@/services/blossom.service'
import modalManager from '@/services/modal-manager.service'
import { TImetaInfo } from '@/types'
import { ReactNode, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { SlideImage } from 'yet-another-react-lightbox'
import Download from 'yet-another-react-lightbox/plugins/download'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import Image from '../Image'
import Lightbox from '../Lightbox'
import ImageStrip from './ImageStrip'

export default function ImageGallery({
  className,
  images,
  start = 0,
  end = images.length,
  mustLoad = false,
  enableLightbox: lightboxPreference = true
}: {
  className?: string
  images: TImetaInfo[]
  start?: number
  end?: number
  mustLoad?: boolean
  enableLightbox?: boolean
}) {
  const id = useMemo(() => `image-gallery-${randomString()}`, [])
  const { t } = useTranslation()
  const preview = useNotePreview()
  const enableLightbox = lightboxPreference && !preview
  const { autoLoadMedia } = useContentPolicy()
  const { allowInsecureConnection } = useUserPreferences()
  const [index, setIndex] = useState(-1)
  const [revealed, setRevealed] = useState(false)
  const shouldLoad = mustLoad || autoLoadMedia || revealed
  const [loaded, setLoaded] = useState<{
    images: TImetaInfo[]
    allowInsecure: boolean
    slides: Record<number, SlideImage>
  }>()
  const resolvedSlides =
    loaded?.images === images && loaded.allowInsecure === allowInsecureConnection
      ? loaded.slides
      : undefined
  const slides = useMemo(
    () =>
      images.map(
        ({ url, dim }, index) =>
          resolvedSlides?.[index] ?? { src: hasBlossomScheme(url) ? '' : url, ...dim }
      ),
    [images, resolvedSlides]
  )
  const saveLightboxImage = useImageSave(slides[index]?.src, index >= 0)
  useEffect(() => {
    if (index >= 0) {
      modalManager.register(id, () => {
        setIndex(-1)
      })
    } else {
      modalManager.unregister(id)
    }
  }, [index])

  useEffect(() => {
    if (!shouldLoad) return
    let cancelled = false
    const releases: (() => void)[] = []
    const updateSlide = (index: number, slide: SlideImage) => {
      if (cancelled) return
      setLoaded((previous) => ({
        images,
        allowInsecure: allowInsecureConnection,
        slides: { ...previous?.slides, [index]: slide }
      }))
    }

    images.forEach(({ url, pubkey, dim }, index) => {
      if (hasBlossomScheme(url)) {
        const download = acquireBlossomUri(url, pubkey, allowInsecureConnection)
        releases.push(download.release)
        void download.result.then((src) => {
          if (src) updateSlide(index, { src, ...dim })
        })
        return
      }

      const img = new window.Image()
      let validUrl = url
      img.onload = () => {
        blossomService.markAsSuccess(url, validUrl)
        updateSlide(index, {
          src: validUrl,
          width: dim?.width ?? img.naturalWidth,
          height: dim?.height ?? img.naturalHeight
        })
      }
      img.onerror = () => {
        void blossomService.tryNextUrl(url).then((nextUrl) => {
          if (nextUrl) updateSlide(index, { src: nextUrl, ...dim })
        })
      }
      if (pubkey) {
        void blossomService
          .getValidUrl(url, pubkey)
          .then((resolved) => {
            if (cancelled) return
            validUrl = resolved
            img.src = validUrl
          })
          .catch(() => {})
      } else {
        img.src = url
      }
    })
    return () => {
      cancelled = true
      for (const release of releases) release()
      setLoaded(undefined)
    }
  }, [images, shouldLoad, allowInsecureConnection])

  const handlePhotoClick = (event: React.MouseEvent, current: number) => {
    event.preventDefault()
    if (enableLightbox && slides[start + current]?.src) setIndex(start + current)
  }

  const displayImages = images.slice(start, end)

  if (!shouldLoad) {
    return (
      <button
        type="button"
        className={cn('text-primary w-fit cursor-pointer truncate hover:underline', className)}
        onClick={() => setRevealed(true)}
      >
        [{t('Click to load image')}]
      </button>
    )
  }

  let imageContent: ReactNode | null = null
  if (displayImages.length === 1) {
    imageContent = (
      <Image
        key={0}
        className="max-h-[80vh] object-contain sm:max-h-[50vh]"
        classNames={{
          errorPlaceholder: 'aspect-square h-[30vh]',
          wrapper: cn('w-fit max-w-full border', enableLightbox && 'cursor-zoom-in')
        }}
        image={displayImages[0]}
        upscaleSmall
        fillNearRow
        role={enableLightbox ? 'button' : undefined}
        tabIndex={enableLightbox ? 0 : undefined}
        aria-label={enableLightbox ? t('Open image') : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.currentTarget.click()
          }
        }}
        onClick={(e) => handlePhotoClick(e, 0)}
      />
    )
  } else if (displayImages.length > 1) {
    imageContent = (
      <ImageStrip
        images={displayImages}
        onPhotoClick={enableLightbox ? handlePhotoClick : undefined}
      />
    )
  }

  return (
    <div className={cn('w-full', className)}>
      {imageContent}
      {index >= 0 &&
        createPortal(
          <div onClick={(e) => e.stopPropagation()}>
            <Lightbox
              upscaleSmall
              index={index}
              slides={slides}
              plugins={[Download, Zoom]}
              labels={{ Download: t('Save') }}
              download={{
                download: ({ saveAs }) => saveLightboxImage(saveAs)
              }}
              on={{ view: ({ index }) => setIndex(index) }}
              open={index >= 0}
              close={() => setIndex(-1)}
              controller={{
                closeOnBackdropClick: true,
                closeOnPullUp: true,
                closeOnPullDown: true
              }}
              styles={{
                toolbar: { paddingTop: '2.25rem' }
              }}
            />
          </div>,
          document.body
        )}
    </div>
  )
}
