import { ExtendedKind } from '@/constants'
import { getEventAuthorPubkey, isMentioningMutedUsers } from '@/lib/event'
import { isNip34EventKind } from '@/lib/nip34'
import { getTorrentTitle } from '@/lib/nip35'
import { parseNipCdDefinition } from '@/lib/nip-cd'
import { cn } from '@/lib/utils'
import { useContentPolicy } from '@/providers/ContentPolicyProvider'
import { useMuteList } from '@/providers/MuteListProvider'
import { useNostr } from '@/providers/NostrProvider'
import { Event, kinds } from 'nostr-tools'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import CommunityDefinitionPreview from './CommunityDefinitionPreview'
import EmojiPackPreview from './EmojiPackPreview'
import FavoriteRelaysPreview from './FavoriteRelaysPreview'
import FollowPackPreview from './FollowPackPreview'
import GroupMetadataPreview from './GroupMetadataPreview'
import HighlightPreview from './HighlightPreview'
import LiveEventPreview from './LiveEventPreview'
import LongFormArticlePreview from './LongFormArticlePreview'
import NormalContentPreview from './NormalContentPreview'
import Nip34EventPreview from './Nip34EventPreview'
import PictureNotePreview from './PictureNotePreview'
import PollPreview from './PollPreview'
import ReactionPreview from './ReactionPreview'
import RepostPreview from './RepostPreview'
import VideoNotePreview from './VideoNotePreview'
import ZapPreview from './ZapPreview'

export default function ContentPreview({
  event,
  className
}: {
  event?: Event
  className?: string
}) {
  const { t } = useTranslation()
  const { pubkey } = useNostr()
  const { mutePubkeySet } = useMuteList()
  const { hideContentMentioningMutedUsers } = useContentPolicy()
  const isMuted = useMemo(
    () => (event ? mutePubkeySet.has(getEventAuthorPubkey(event)) : false),
    [mutePubkeySet, event]
  )
  const isMentioningMuted = useMemo(
    () =>
      hideContentMentioningMutedUsers && event && getEventAuthorPubkey(event) !== pubkey
        ? isMentioningMutedUsers(event, mutePubkeySet)
        : false,
    [event, hideContentMentioningMutedUsers, mutePubkeySet, pubkey]
  )

  if (!event) {
    return <div className={cn('pointer-events-none', className)}>{`[${t('Note not found')}]`}</div>
  }

  if (isMuted) {
    return (
      <div className={cn('pointer-events-none', className)}>[{t('This user has been muted')}]</div>
    )
  }

  if (isMentioningMuted) {
    return (
      <div className={cn('pointer-events-none', className)}>
        [{t('This note mentions a user you muted')}]
      </div>
    )
  }

  if (isNip34EventKind(event.kind)) {
    return <Nip34EventPreview event={event} className={className} />
  }

  if (event.kind === ExtendedKind.NIP_CD_COMMAND) {
    const command = parseNipCdDefinition(event)
    const title = command?.title.trim()
    return (
      <div className={cn('pointer-events-none min-w-0 truncate', className)}>
        <span>[{t('Slash command')}]</span>
        {command && (
          <>
            {' '}
            <bdi className="font-medium">/{command.command}</bdi>
          </>
        )}
        {title && title.toLowerCase() !== command?.command.toLowerCase() && (
          <>
            {' · '}
            <bdi>{title}</bdi>
          </>
        )}
      </div>
    )
  }

  if (
    [
      kinds.ShortTextNote,
      ExtendedKind.GROUP_MESSAGE,
      ExtendedKind.COMMENT,
      ExtendedKind.VOICE,
      ExtendedKind.VOICE_COMMENT,
      ExtendedKind.RELAY_REVIEW
    ].includes(event.kind)
  ) {
    return <NormalContentPreview event={event} className={className} />
  }

  if (event.kind === kinds.Highlights) {
    return <HighlightPreview event={event} className={className} />
  }

  if (event.kind === kinds.Torrent) {
    return (
      <div className={cn('pointer-events-none min-w-0 truncate', className)}>
        [BitTorrent] <bdi>{getTorrentTitle(event) || event.content}</bdi>
      </div>
    )
  }

  if (event.kind === ExtendedKind.POLL) {
    return <PollPreview event={event} className={className} />
  }

  if (event.kind === kinds.LongFormArticle) {
    return <LongFormArticlePreview event={event} className={className} />
  }

  if (
    event.kind === ExtendedKind.VIDEO ||
    event.kind === ExtendedKind.SHORT_VIDEO ||
    event.kind === ExtendedKind.ADDRESSABLE_NORMAL_VIDEO ||
    event.kind === ExtendedKind.ADDRESSABLE_SHORT_VIDEO
  ) {
    return <VideoNotePreview event={event} className={className} />
  }

  if (event.kind === ExtendedKind.PICTURE) {
    return <PictureNotePreview event={event} className={className} />
  }

  if (event.kind === ExtendedKind.GROUP_METADATA) {
    return <GroupMetadataPreview event={event} className={className} />
  }

  if (event.kind === kinds.CommunityDefinition) {
    return <CommunityDefinitionPreview event={event} className={className} />
  }

  if (event.kind === kinds.LiveEvent) {
    return <LiveEventPreview event={event} className={className} />
  }

  if (event.kind === kinds.Emojisets) {
    return <EmojiPackPreview event={event} className={className} />
  }

  if (event.kind === ExtendedKind.FOLLOW_PACK) {
    return <FollowPackPreview event={event} className={className} />
  }

  if (event.kind === ExtendedKind.FAVORITE_RELAYS) {
    return <FavoriteRelaysPreview event={event} className={className} />
  }

  if (event.kind === kinds.Reaction || event.kind === ExtendedKind.EXTERNAL_CONTENT_REACTION) {
    return <ReactionPreview event={event} className={className} />
  }

  if (event.kind === kinds.Repost || event.kind === kinds.GenericRepost) {
    return <RepostPreview event={event} className={className} />
  }

  if (event.kind === kinds.Zap) {
    return <ZapPreview event={event} className={className} />
  }

  return (
    <div className={className}>
      [
      {event.kind === kinds.EncryptedDirectMessage
        ? t('Encrypted direct messages not supported')
        : t('Cannot handle event of kind k', { k: event.kind })}
      ]
    </div>
  )
}
