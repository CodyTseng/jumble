import ParentNotePreview from '@/components/ParentNotePreview'
import { NOTIFICATION_LIST_STYLE } from '@/constants'
import { getEmbeddedPubkeys, getParentStuff } from '@/lib/event'
import { toExternalContent, toNote } from '@/lib/link'
import { useSecondaryPage } from '@/PageManager'
import { useNostr } from '@/providers/NostrProvider'
import { useUserPreferences } from '@/providers/UserPreferencesProvider'
import { AtSign, MessageCircle, Quote } from 'lucide-react'
import { Event } from 'nostr-tools'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import Notification from './Notification'

export function MentionNotification({
  notification,
  isNew = false,
  onVisibilityChange
}: {
  notification: Event
  isNew?: boolean
  onVisibilityChange?: (isVisible: boolean) => void
}) {
  const { t } = useTranslation()
  const { push } = useSecondaryPage()
  const { pubkey } = useNostr()
  const { notificationListStyle } = useUserPreferences()
  const isMention = useMemo(() => {
    if (!pubkey) return false
    const mentions = getEmbeddedPubkeys(notification)
    return mentions.includes(pubkey)
  }, [pubkey, notification])
  const { parentEventId, parentExternalContent } = useMemo(() => {
    return getParentStuff(notification)
  }, [notification])
  const isReply = Boolean(parentEventId || parentExternalContent)
  const isDetailed = notificationListStyle === NOTIFICATION_LIST_STYLE.DETAILED
  const showReplyIcon = isDetailed ? isReply : !isMention && Boolean(parentEventId)
  return (
    <Notification
      notificationId={notification.id}
      icon={
        showReplyIcon ? (
          <MessageCircle size={24} className="text-blue-400" />
        ) : isMention ? (
          <AtSign size={24} className="text-pink-400" />
        ) : (
          <Quote size={24} className="text-green-400" />
        )
      }
      sender={notification.pubkey}
      sentAt={notification.created_at}
      targetEvent={notification}
      middle={
        isDetailed && (
          <ParentNotePreview
            eventId={parentEventId}
            externalContent={parentExternalContent}
            className=""
            onClick={(e) => {
              e.stopPropagation()
              if (parentExternalContent) {
                push(toExternalContent(parentExternalContent))
              } else if (parentEventId) {
                push(toNote(parentEventId))
              }
            }}
          />
        )
      }
      description={
        isReply ? t('replied') : isMention ? t('mentioned you in a note') : t('quoted your note')
      }
      isNew={isNew}
      showStats
      onVisibilityChange={onVisibilityChange}
    />
  )
}
