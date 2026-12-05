import ParentNotePreview from '@/components/ParentNotePreview'
import { ExtendedKind, NOTIFICATION_LIST_STYLE } from '@/constants'
import { getEmbeddedPubkeys, getParentStuff, getParentTag } from '@/lib/event'
import { toExternalContent, toNote } from '@/lib/link'
import { generateBech32IdFromETag, tagNameEquals } from '@/lib/tag'
import { useSecondaryPage } from '@/PageManager'
import { useNostr } from '@/providers/NostrProvider'
import { useNotificationUserPreference } from '@/providers/NotificationUserPreferenceProvider'
import { useUserPreferences } from '@/providers/UserPreferencesProvider'
import client from '@/services/client.service'
import { AtSign, MessageCircle, Quote } from 'lucide-react'
import { Event } from 'nostr-tools'
import { useEffect, useMemo, useState } from 'react'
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
  const { hideIndirect } = useNotificationUserPreference()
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
  const [isDirectMention, setIsDirectMention] = useState(false)
  useEffect(() => {
    const checkIsDirectMention = async () => {
      if (!pubkey) return false
      if (isMention) return true
      if (notification.kind === ExtendedKind.POLL) return true

      if (notification.kind === ExtendedKind.VOICE_COMMENT) {
        const parentPTag = notification.tags.findLast(tagNameEquals('p'))
        const parentPubkey = parentPTag?.[1]
        return parentPubkey === pubkey
      }

      const parentTag = getParentTag(notification)
      if (parentTag?.type === 'e') {
        const [, , , , parentPubkey] = parentTag.tag
        if (parentPubkey) {
          return parentPubkey === pubkey
        }
        const parentEventId = generateBech32IdFromETag(parentTag.tag)
        if (!parentEventId) return false
        const parentEvent = await client.fetchEvent(parentEventId)
        if (parentEvent) {
          return parentEvent.pubkey === pubkey
        }
        return false
      }
      if (parentTag?.type === 'a') {
        const coordinate = parentTag.tag[1]
        const [, parentPubkey] = coordinate.split(':')
        return parentPubkey === pubkey
      }
      return false
    }
    if (notification.kind !== ExtendedKind.COMMENT) {
      checkIsDirectMention().then(setIsDirectMention)
    }
  }, [pubkey, notification, isMention])

  if (hideIndirect && notification.kind !== ExtendedKind.COMMENT && !isDirectMention) {
    return null
  }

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
