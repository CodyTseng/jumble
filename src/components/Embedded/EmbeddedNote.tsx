import { UserAvatarSkeleton } from '@/components/UserAvatar'
import { Skeleton } from '@/components/ui/skeleton'
import { isRepostEvent, useFetchEvent, useRepostTarget } from '@/hooks'
import { cn } from '@/lib/utils'
import { Event } from 'nostr-tools'
import { forwardRef, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ClientSelect from '../ClientSelect'
import MainNoteCard from '../NoteCard/MainNoteCard'

export function EmbeddedNote({ noteId, className }: { noteId: string; className?: string }) {
  const { event, isFetching } = useFetchEvent(noteId)
  const isRepost = isRepostEvent(event)
  const { targetEvent, isResolving } = useRepostTarget(isRepost ? event : undefined)
  const skeletonRef = useRef<HTMLDivElement>(null)
  const [revealed, setRevealed] = useState(false)

  const stillLoading = isFetching || (isRepost && isResolving)

  useEffect(() => {
    if (revealed || stillLoading) return
    const el = skeletonRef.current
    if (!el) return
    // Only freeze skeleton if the element is above the viewport (already scrolled past).
    // If it's in view or still below, reveal immediately so the user sees real content
    // as they reach it.
    if (el.getBoundingClientRect().bottom > 0) {
      setRevealed(true)
      return
    }
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setRevealed(true)
      }
    })
    io.observe(el)
    return () => io.disconnect()
  }, [stillLoading, revealed])

  if (!revealed) {
    return <EmbeddedNoteSkeleton ref={skeletonRef} className={className} />
  }

  if (!event) {
    return <EmbeddedNoteNotFound className={className} noteId={noteId} />
  }

  if (isRepost) {
    if (!targetEvent) {
      return <EmbeddedNoteNotFound className={className} noteId={noteId} />
    }
    return (
      <EmbeddedRenderedNote className={className} event={targetEvent} reposters={[event.pubkey]} />
    )
  }

  return <EmbeddedRenderedNote className={className} event={event} originalNoteId={noteId} />
}

function EmbeddedRenderedNote({
  event,
  className,
  originalNoteId,
  reposters
}: {
  event: Event
  className?: string
  originalNoteId?: string
  reposters?: string[]
}) {
  return (
    <MainNoteCard
      className={cn('w-full', className)}
      event={event}
      embedded
      originalNoteId={originalNoteId}
      reposters={reposters}
    />
  )
}

const EmbeddedNoteSkeleton = forwardRef<HTMLDivElement, { className?: string }>(
  ({ className }, ref) => {
    return (
      <div
        ref={ref}
        className={cn('bg-card w-full rounded-xl border p-3 text-start sm:p-4', className)}
        data-clickable-card
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatarSkeleton className="h-9 w-9" />
          <div className="w-0 flex-1">
            <div className="flex h-5 items-center">
              <Skeleton className="h-3 w-16" />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3 w-12" />
            </div>
          </div>
        </div>
        <Skeleton className="my-1 mt-2 h-4 w-full" />
        <Skeleton className="my-1 h-4 w-2/3" />
      </div>
    )
  }
)
EmbeddedNoteSkeleton.displayName = 'EmbeddedNoteSkeleton'

function EmbeddedNoteNotFound({ noteId, className }: { noteId: string; className?: string }) {
  const { t } = useTranslation()

  return (
    <div className={cn('bg-card rounded-xl border p-2 text-start sm:p-3', className)}>
      <div className="text-muted-foreground flex flex-col items-center gap-2 font-medium">
        <div>{t('Sorry! The note cannot be found 😔')}</div>
        <ClientSelect className="mt-2 w-full" originalNoteId={noteId} />
      </div>
    </div>
  )
}
