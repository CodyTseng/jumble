import { getRepostedNotificationEvent } from '@/lib/notification'
import client from '@/services/client.service'
import { Repeat } from 'lucide-react'
import { Event } from 'nostr-tools'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import Notification from './Notification'

export function RepostNotification({
  notification,
  isNew = false,
  onVisibilityChange
}: {
  notification: Event
  isNew?: boolean
  onVisibilityChange?: (isVisible: boolean) => void
}) {
  const { t } = useTranslation()
  const event = useMemo(() => {
    const target = getRepostedNotificationEvent(notification)
    if (target) client.addEventToCache(target)
    return target
  }, [notification])
  if (!event) return null

  return (
    <Notification
      notificationId={notification.id}
      icon={<Repeat size={24} className="text-green-400" />}
      sender={notification.pubkey}
      sentAt={notification.created_at}
      targetEvent={event}
      targetIsContext
      description={t('reposted your note')}
      otherNoteDescription={t('reposted a note')}
      isNew={isNew}
      onVisibilityChange={onVisibilityChange}
    />
  )
}
