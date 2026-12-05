import { ExtendedKind } from '@/constants'
import { Event, kinds } from 'nostr-tools'
import { HighlightNotification } from './HighlightNotification'
import { MentionNotification } from './MentionNotification'
import { PollResponseNotification } from './PollResponseNotification'
import { ReactionNotification } from './ReactionNotification'
import { RepostNotification } from './RepostNotification'
import { ZapNotification } from './ZapNotification'

export function NotificationItem({
  notification,
  isNew = false,
  onVisibilityChange
}: {
  notification: Event
  isNew?: boolean
  onVisibilityChange?: (isVisible: boolean) => void
}) {
  if (notification.kind === kinds.Reaction) {
    return (
      <ReactionNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (
    notification.kind === kinds.ShortTextNote ||
    notification.kind === ExtendedKind.COMMENT ||
    notification.kind === ExtendedKind.VOICE_COMMENT ||
    notification.kind === ExtendedKind.POLL
  ) {
    return (
      <MentionNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === kinds.Repost || notification.kind === kinds.GenericRepost) {
    return (
      <RepostNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === kinds.Zap) {
    return (
      <ZapNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === ExtendedKind.POLL_RESPONSE) {
    return (
      <PollResponseNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  if (notification.kind === kinds.Highlights) {
    return (
      <HighlightNotification
        notification={notification}
        isNew={isNew}
        onVisibilityChange={onVisibilityChange}
      />
    )
  }
  return null
}
