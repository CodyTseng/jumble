import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Modal, ModalContent } from '@/components/ui/modal'
import { useFilteredRepostCount } from '@/hooks/useFilteredRepostCount'
import { useStuff } from '@/hooks/useStuff'
import { useStuffStatsById } from '@/hooks/useStuffStatsById'
import { createRepostDraftEvent } from '@/lib/draft-event'
import { formatError } from '@/lib/error'
import { SignerApprovalCancelledError } from '@/lib/signer-approval'
import { getNoteBech32Id } from '@/lib/event'
import { cn } from '@/lib/utils'
import { useNostr } from '@/providers/NostrProvider'
import { useScreenSize } from '@/providers/ScreenSizeProvider'
import stuffStatsService from '@/services/stuff-stats.service'
import { Loader, PencilLine, Repeat } from 'lucide-react'
import { Event } from 'nostr-tools'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import PostEditor from '../PostEditor'
import { formatCount } from './utils'

const ALREADY_REPOSTED = Symbol('already reposted')

export default function RepostButton({ stuff }: { stuff: Event | string }) {
  const { t } = useTranslation()
  const { isSmallScreen } = useScreenSize()
  const { publish, checkLogin, pubkey } = useNostr()
  const { event, stuffKey } = useStuff(stuff)
  const noteStats = useStuffStatsById(stuffKey)
  const repostCount = useFilteredRepostCount(stuffKey)
  const [reposting, setReposting] = useState(false)
  const repostingRef = useRef(false)
  const [isPostDialogOpen, setIsPostDialogOpen] = useState(false)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const hasReposted = useMemo(() => {
    return pubkey ? noteStats?.repostPubkeySet?.has(pubkey) : false
  }, [noteStats, pubkey])

  const canRepost = !hasReposted && !reposting && !!event

  const repost = async () => {
    checkLogin(async () => {
      if (repostingRef.current || !event || !pubkey) return
      const currentStats = stuffStatsService.getStuffStats(stuffKey)
      if (currentStats?.repostPubkeySet?.has(pubkey)) return

      repostingRef.current = true
      setReposting(true)

      try {
        const statsRequest = currentStats?.updatedAt
          ? undefined
          : stuffStatsService.fetchStuffStats(event, pubkey)
        // Signing can fail before the stats request settles.
        void statsRequest?.catch(() => {})

        const repost = createRepostDraftEvent(event)
        const evt = await publish(repost, {
          beforeBroadcast: async (signedEvent) => {
            const signingPubkey = signedEvent.pubkey
            const hasReposted = () =>
              stuffStatsService.getStuffStats(stuffKey)?.repostPubkeySet?.has(signingPubkey)
            if (hasReposted()) throw ALREADY_REPOSTED

            if (signingPubkey === pubkey) {
              await statsRequest
            } else {
              await stuffStatsService.fetchStuffStats(event, signingPubkey)
            }
            if (hasReposted()) {
              throw ALREADY_REPOSTED
            }
          }
        })
        stuffStatsService.updateStuffStatsByEvents([evt])
      } catch (error) {
        if (error === ALREADY_REPOSTED) return
        const errors = formatError(error)
        if (error instanceof SignerApprovalCancelledError) return
        errors.forEach((err) => {
          toast.error(`${t('Failed to repost')}: ${err}`, { duration: 10_000 })
        })
      } finally {
        repostingRef.current = false
        setReposting(false)
      }
    })
  }

  const trigger = (
    <button
      className={cn(
        'disabled:text-muted-foreground/40 flex h-full cursor-pointer items-center gap-1 px-3 enabled:hover:text-lime-500',
        hasReposted ? 'text-lime-500' : 'text-muted-foreground'
      )}
      disabled={!event}
      title={t('Repost')}
      onClick={() => {
        if (!event) return

        if (isSmallScreen) {
          setIsDrawerOpen(true)
        }
      }}
    >
      {reposting ? <Loader className="animate-spin" /> : <Repeat />}
      {!!repostCount && <div className="text-sm">{formatCount(repostCount)}</div>}
    </button>
  )

  if (!event) {
    return trigger
  }

  const postEditor = (
    <PostEditor
      open={isPostDialogOpen}
      setOpen={setIsPostDialogOpen}
      defaultContent={'\nnostr:' + getNoteBech32Id(event)}
    />
  )

  const menu = isSmallScreen ? (
    <>
      {trigger}
      <Modal open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
        <ModalContent title={t('Repost')}>
          <div className="py-2">
            <Button
              onClick={(e) => {
                e.stopPropagation()
                setIsDrawerOpen(false)
                repost()
              }}
              disabled={!canRepost}
              className="w-full justify-start gap-4 p-6 text-lg [&_svg]:size-5"
              variant="ghost"
            >
              <Repeat /> {t('Repost')}
            </Button>
            <Button
              onClick={(e) => {
                e.stopPropagation()
                setIsDrawerOpen(false)
                checkLogin(() => {
                  setIsPostDialogOpen(true)
                })
              }}
              className="w-full justify-start gap-4 p-6 text-lg [&_svg]:size-5"
              variant="ghost"
            >
              <PencilLine /> {t('Quote')}
            </Button>
          </div>
        </ModalContent>
      </Modal>
    </>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation()
            repost()
          }}
          disabled={!canRepost}
        >
          <Repeat /> {t('Repost')}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation()
            checkLogin(() => {
              setIsPostDialogOpen(true)
            })
          }}
        >
          <PencilLine /> {t('Quote')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <>
      {menu}
      {/* Keep the composer outside the responsive menu branch so its draft survives resizing. */}
      {postEditor}
    </>
  )
}
