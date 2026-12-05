import { ExtendedKind, SUPPORTED_KINDS } from '@/constants'
import { TNotificationFilter } from '@/types'
import { kinds, validateEvent, type Filter, type NostrEvent } from 'nostr-tools'
import {
  getEmbeddedPubkeys,
  getEventAuthorPubkey,
  getEventKey,
  getParentStuff,
  getParentTag,
  isMentioningMutedUsers
} from './event-core'
import { generateBech32IdFromATag, generateBech32IdFromETag, tagNameEquals } from './tag'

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

export function getNotificationSubscriptionFilters(pubkey: string): Filter[] {
  return [
    { '#p': [pubkey], kinds: NOTIFICATION_KINDS },
    { '#P': [pubkey], kinds: [ExtendedKind.COMMENT] }
  ]
}

function isDirectComment(event: NostrEvent, pubkey: string) {
  return (
    event.tags.findLast(tagNameEquals('p'))?.[1] === pubkey ||
    getEmbeddedPubkeys(event).includes(pubkey)
  )
}

export function isIndirectCommentNotification(event: NostrEvent, pubkey: string): boolean {
  return event.kind === ExtendedKind.COMMENT && !isDirectComment(event, pubkey)
}

export function getReactionTargetId(event: NostrEvent): string | undefined {
  const address = event.tags.findLast(tagNameEquals('a'))
  if (address) return generateBech32IdFromATag(address)
  const reference = event.tags.findLast(tagNameEquals('e'))
  return reference ? generateBech32IdFromETag(reference) : undefined
}

export function getRepostedNotificationEvent(event: NostrEvent): NostrEvent | undefined {
  try {
    const target = JSON.parse(event.content) as NostrEvent
    return target && validateEvent(target) ? target : undefined
  } catch {
    return undefined
  }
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

type FetchNotificationTarget = (id: string) => Promise<NostrEvent | undefined>

export async function isDirectNotification(
  event: NostrEvent,
  pubkey: string,
  fetchTarget?: FetchNotificationTarget
): Promise<boolean | undefined> {
  switch (event.kind) {
    case ExtendedKind.COMMENT:
    case ExtendedKind.VOICE_COMMENT:
      return isDirectComment(event, pubkey)
    case kinds.Repost:
    case kinds.GenericRepost: {
      const target = getRepostedNotificationEvent(event)
      return Boolean(target && getEventAuthorPubkey(target) === pubkey)
    }
    case kinds.Reaction: {
      const id = getReactionTargetId(event)
      if (!id) return false
      const target = await fetchTarget?.(id)
      return target && getEventAuthorPubkey(target) === pubkey
    }
    case kinds.ShortTextNote: {
      if (getEmbeddedPubkeys(event).includes(pubkey)) return true
      const parent = getParentTag(event)
      if (parent?.type === 'a') return parent.tag[1]?.split(':')[1] === pubkey
      if (parent?.type !== 'e') return false
      const parentPubkey = parent.tag[4]
      if (parentPubkey) return parentPubkey === pubkey
      const id = generateBech32IdFromETag(parent.tag)
      if (!id) return false
      const target = await fetchTarget?.(id)
      return target && target.pubkey === pubkey
    }
    default:
      return true
  }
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
    fetchTarget,
    hideContentMentioningMutedUsers,
    meetsMinTrustScore,
    validateZapReceipt
  }: {
    pubkey?: string | null
    mutePubkeySet: Set<string>
    mutedNoteKeys?: ReadonlySet<string>
    hideIndirect?: boolean
    fetchTarget?: FetchNotificationTarget
    hideContentMentioningMutedUsers?: boolean
    meetsMinTrustScore: (pubkey: string) => Promise<boolean>
    validateZapReceipt: (event: NostrEvent) => Promise<boolean>
  }
): Promise<boolean> {
  if (mutedNoteKeys && isForMutedNote(event, mutedNoteKeys)) return false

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

  return (
    !hideIndirect || !pubkey || (await isDirectNotification(event, pubkey, fetchTarget)) === true
  )
}
