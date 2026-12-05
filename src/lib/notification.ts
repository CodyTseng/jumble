import { ExtendedKind, SUPPORTED_KINDS } from '@/constants'
import { TNotificationFilter } from '@/types'
import { kinds, type Filter, type NostrEvent } from 'nostr-tools'
import {
  getEmbeddedPubkeys,
  getEventAuthorPubkey,
  getEventKey,
  getParentStuff,
  isMentioningMutedUsers
} from './event-core'
import { tagNameEquals } from './tag'

export const NOTIFICATION_KINDS = [
  kinds.ShortTextNote,
  kinds.Repost,
  kinds.GenericRepost,
  kinds.Reaction,
  kinds.Zap,
  kinds.Highlights,
  ExtendedKind.COMMENT,
  ExtendedKind.POLL_RESPONSE,
  ExtendedKind.VOICE_COMMENT,
  ExtendedKind.POLL
]

export function getNotificationSubscriptionFilters(pubkey: string, includeRootReplies = true) {
  const filters: Filter[] = [{ '#p': [pubkey], kinds: NOTIFICATION_KINDS }]
  if (includeRootReplies) {
    filters.push({ '#P': [pubkey], kinds: [ExtendedKind.COMMENT] })
  }
  return filters
}

export function isIndirectCommentNotification(event: NostrEvent, pubkey: string): boolean {
  return (
    event.kind === ExtendedKind.COMMENT &&
    event.tags.findLast(tagNameEquals('p'))?.[1] !== pubkey &&
    !getEmbeddedPubkeys(event).includes(pubkey)
  )
}

export function getNotificationFilterType(
  event: NostrEvent,
  pubkey?: string | null
): TNotificationFilter | null {
  if (event.kind === kinds.Reaction) return 'likes'
  if (event.kind === kinds.Repost || event.kind === kinds.GenericRepost) return 'reposts'
  if (event.kind === kinds.Zap) return 'zaps'
  if (event.kind === kinds.Highlights) return 'highlights'
  if (event.kind === ExtendedKind.POLL_RESPONSE) return 'pollResponses'
  if (event.kind === ExtendedKind.POLL) return 'mentions'

  if (
    ![kinds.ShortTextNote, ExtendedKind.COMMENT, ExtendedKind.VOICE_COMMENT].includes(event.kind)
  ) {
    return null
  }

  if (pubkey && getEmbeddedPubkeys(event).includes(pubkey)) {
    return 'mentions'
  }

  const { parentEventId, parentExternalContent } = getParentStuff(event)
  if (parentEventId || parentExternalContent) return 'replies'

  return event.kind === kinds.ShortTextNote ? 'quotes' : 'replies'
}

const mutedNoteReferenceTags = new Set(['e', 'E', 'a', 'A', 'q'])

export function isForMutedNote(event: NostrEvent, mutedNoteKeys: ReadonlySet<string>): boolean {
  if (mutedNoteKeys.size === 0) return false
  return (
    mutedNoteKeys.has(getEventKey(event)) ||
    event.tags.some(([name, key]) => mutedNoteReferenceTags.has(name) && mutedNoteKeys.has(key))
  )
}

export async function notificationFilter(
  event: NostrEvent,
  {
    pubkey,
    mutePubkeySet,
    mutedNoteKeys,
    hideIndirect,
    hideContentMentioningMutedUsers,
    meetsMinTrustScore,
    validateZapReceipt
  }: {
    pubkey?: string | null
    mutePubkeySet: Set<string>
    mutedNoteKeys?: ReadonlySet<string>
    hideIndirect?: boolean
    hideContentMentioningMutedUsers?: boolean
    meetsMinTrustScore: (pubkey: string) => Promise<boolean>
    validateZapReceipt: (event: NostrEvent) => Promise<boolean>
  }
): Promise<boolean> {
  if (mutedNoteKeys && isForMutedNote(event, mutedNoteKeys)) return false
  if (hideIndirect && pubkey && isIndirectCommentNotification(event, pubkey)) return false

  // Zap receipts must be validated before trusting their embedded sender data.
  // Keeping this in the shared filter makes the list, unread badge/count and
  // native system notifications agree on which zaps actually exist.
  if (event.kind === kinds.Zap && !(await validateZapReceipt(event))) {
    return false
  }

  const authorPubkey = getEventAuthorPubkey(event)
  if (
    mutePubkeySet.has(authorPubkey) ||
    (hideContentMentioningMutedUsers && isMentioningMutedUsers(event, mutePubkeySet)) ||
    !(await meetsMinTrustScore(authorPubkey))
  ) {
    return false
  }

  if (event.kind === kinds.Reaction) {
    if (pubkey) {
      const targetPubkey = event.tags.findLast(tagNameEquals('p'))?.[1]
      if (targetPubkey !== pubkey) return false
    }

    // NIP-25 reactions to kind 1 may omit the k tag. Other target kinds
    // should declare it so clients can decide whether they support the target.
    const targetKindTag = event.tags.findLast(tagNameEquals('k'))
    const targetKind = targetKindTag ? Number(targetKindTag[1]) : kinds.ShortTextNote
    if (!Number.isInteger(targetKind) || !SUPPORTED_KINDS.includes(targetKind)) return false
  }

  return true
}
