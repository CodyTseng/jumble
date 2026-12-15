import { ExtendedKind } from '@/constants'
import { BoundedMap } from '@/lib/bounded-map'
import {
  getEventKey,
  getEventAuthorPubkey,
  getNoteBech32Id,
  getReplaceableCoordinateFromEvent,
  isProtectedEvent,
  isReplaceableEvent
} from '@/lib/event'
import { getZapInfoFromEvent } from '@/lib/event-metadata'
import { getDefaultRelayUrls, getInteractionRelayUrls, mergeRelayUrls } from '@/lib/relay'
import { getEmojiInfosFromEmojiTags, tagNameEquals } from '@/lib/tag'
import client from '@/services/client.service'
import lightning from '@/services/lightning.service'
import { TEmoji } from '@/types'
import dayjs from 'dayjs'
import { Event, Filter, kinds } from 'nostr-tools'

export type TStuffStats = {
  likeIdSet: Set<string>
  likes: {
    id: string
    eventId: string
    pubkey: string
    created_at: number
    emoji: TEmoji | string
  }[]
  repostPubkeySet: Set<string>
  reposts: { id: string; pubkey: string; created_at: number }[]
  zapPrSet: Set<string>
  zaps: {
    pr: string
    eventId?: string
    pubkey: string
    amount: number
    created_at: number
    comment?: string
  }[]
  updatedAt?: number
}

const relayCursors = Symbol('relayCursors')
type TCachedStuffStats = Partial<TStuffStats> & {
  [relayCursors]?: Map<string, { filterKey: string; since: number }>
}

class StuffStatsService {
  static instance: StuffStatsService
  private stuffStatsMap = new BoundedMap<string, TCachedStuffStats>({ maxSize: 2_000 })
  private pendingStats = new Map<string, Promise<TCachedStuffStats>>()
  private stuffStatsSubscribers = new Map<string, Set<() => void>>()

  constructor() {
    if (!StuffStatsService.instance) {
      StuffStatsService.instance = this
    }
    return StuffStatsService.instance
  }

  fetchStuffStats(stuff: Event | string, pubkey?: string | null) {
    const isExternalContent = typeof stuff === 'string'
    const seenOnRelays = isExternalContent ? [] : client.getSeenEventRelayUrls(stuff.id)
    // A different event version, account or newly discovered relay needs its own read.
    const requestKey = JSON.stringify([
      isExternalContent,
      isExternalContent ? stuff : stuff.id,
      pubkey ?? null,
      seenOnRelays
    ])
    const pending = this.pendingStats.get(requestKey)
    if (pending) return pending

    const request = this.loadStuffStats(stuff, seenOnRelays, pubkey).finally(() => {
      this.pendingStats.delete(requestKey)
    })
    this.pendingStats.set(requestKey, request)
    return request
  }

  private async loadStuffStats(
    stuff: Event | string,
    seenOnRelays: string[],
    pubkey?: string | null
  ) {
    const { event, externalContent } =
      typeof stuff === 'string'
        ? { event: undefined, externalContent: stuff }
        : { event: stuff, externalContent: undefined }
    const key = event ? getEventKey(event) : externalContent
    const authorPubkey = event ? getEventAuthorPubkey(event) : undefined
    const [relayList, authorProfile] = authorPubkey
      ? await Promise.all([client.fetchRelayList(authorPubkey), client.fetchProfile(authorPubkey)])
      : []

    const replaceableCoordinate =
      event && isReplaceableEvent(event.kind) ? getReplaceableCoordinateFromEvent(event) : undefined

    const filters: Filter[] = []

    if (event) {
      filters.push(
        {
          '#e': [event.id],
          kinds: [kinds.Reaction],
          limit: 500
        },
        {
          '#e': [event.id],
          kinds: [kinds.Repost, kinds.GenericRepost],
          limit: 100
        }
      )
    } else {
      filters.push({
        '#i': [externalContent],
        kinds: [ExtendedKind.EXTERNAL_CONTENT_REACTION],
        limit: 500
      })
    }

    if (replaceableCoordinate) {
      filters.push(
        {
          '#a': [replaceableCoordinate],
          kinds: [kinds.Reaction],
          limit: 500
        },
        {
          '#a': [replaceableCoordinate],
          kinds: [kinds.Repost, kinds.GenericRepost],
          limit: 100
        }
      )
    }

    if (event && authorProfile?.lightningAddress) {
      filters.push({
        '#e': [event.id],
        kinds: [kinds.Zap],
        limit: 500
      })

      if (replaceableCoordinate) {
        filters.push({
          '#a': [replaceableCoordinate],
          kinds: [kinds.Zap],
          limit: 500
        })
      }
    }

    if (pubkey) {
      filters.push(
        event
          ? {
              '#e': [event.id],
              authors: [pubkey],
              kinds:
                event.kind === kinds.ShortTextNote
                  ? [kinds.Reaction, kinds.Repost]
                  : [kinds.Reaction, kinds.Repost, kinds.GenericRepost]
            }
          : {
              '#i': [externalContent],
              authors: [pubkey],
              kinds: [ExtendedKind.EXTERNAL_CONTENT_REACTION]
            }
      )

      if (replaceableCoordinate) {
        filters.push({
          '#a': [replaceableCoordinate],
          authors: [pubkey],
          kinds: [kinds.Reaction, kinds.Repost, kinds.GenericRepost]
        })
      }

      if (event && authorProfile?.lightningAddress) {
        filters.push({
          '#e': [event.id],
          '#P': [pubkey],
          kinds: [kinds.Zap]
        })

        if (replaceableCoordinate) {
          filters.push({
            '#a': [replaceableCoordinate],
            '#P': [pubkey],
            kinds: [kinds.Zap]
          })
        }
      }
    }

    const relays = event
      ? getInteractionRelayUrls({
          authorReadRelays: relayList?.read ?? [],
          seenOnRelays,
          isProtected: isProtectedEvent(event)
        })
      : mergeRelayUrls(5, getDefaultRelayUrls())

    const startedAt = dayjs().unix()
    // The same cache item can be queried with a different event version or account.
    const filterKey = JSON.stringify(filters)
    const cursors = this.stuffStatsMap.get(key)?.[relayCursors]
    const relaysBySince = new Map<number | undefined, string[]>()
    for (const relay of relays) {
      const cursor = cursors?.get(relay)
      const since = cursor?.filterKey === filterKey ? cursor.since : undefined
      const group = relaysBySince.get(since) ?? []
      group.push(relay)
      relaysBySince.set(since, group)
    }

    const completedRelays = new Set<string>()
    await Promise.all(
      Array.from(relaysBySince, ([since, urls]) =>
        client.fetchEvents(
          urls,
          since === undefined ? filters : filters.map((f) => ({ ...f, since })),
          {
            onevent: (evt) => this.updateStuffStatsByEvents([evt], event),
            onReadComplete: (url) => completedRelays.add(url)
          }
        )
      )
    )

    const currentStats = this.stuffStatsMap.get(key)
    const nextCursors = new Map(currentStats?.[relayCursors])
    for (const relay of completedRelays) {
      const previous = nextCursors.get(relay)
      if (!previous || previous.since <= startedAt) {
        nextCursors.set(relay, { filterKey, since: startedAt })
      }
    }
    this.stuffStatsMap.set(key, {
      ...currentStats,
      [relayCursors]: nextCursors,
      updatedAt: Math.max(currentStats?.updatedAt ?? 0, startedAt)
    })
    return this.stuffStatsMap.get(key) ?? {}
  }

  subscribeStuffStats(stuffKey: string, callback: () => void) {
    let set = this.stuffStatsSubscribers.get(stuffKey)
    if (!set) {
      set = new Set()
      this.stuffStatsSubscribers.set(stuffKey, set)
    }
    set.add(callback)
    return () => {
      set?.delete(callback)
      if (set?.size === 0) this.stuffStatsSubscribers.delete(stuffKey)
    }
  }

  private notifyStuffStats(stuffKey: string) {
    const set = this.stuffStatsSubscribers.get(stuffKey)
    if (set) {
      set.forEach((cb) => cb())
    }
  }

  getStuffStats(stuffKey: string): Partial<TStuffStats> | undefined {
    return this.stuffStatsMap.get(stuffKey)
  }

  addZap(
    pubkey: string,
    stuffKey: string,
    pr: string,
    amount: number,
    comment?: string,
    created_at: number = dayjs().unix(),
    notify: boolean = true,
    zapEventId?: string
  ) {
    const old = this.stuffStatsMap.get(stuffKey) || {}
    const zapPrSet = old.zapPrSet || new Set()
    let zaps = old.zaps || []
    if (zapPrSet.has(pr)) {
      // A local payment can appear before its verified receipt arrives.
      if (!zapEventId) return
      const index = zaps.findIndex((zap) => zap.pr === pr)
      if (index < 0 || zaps[index].eventId) return
      zaps = zaps.slice()
      zaps[index] = { ...zaps[index], eventId: zapEventId, created_at }
    } else {
      zapPrSet.add(pr)
      zaps.push({ pr, eventId: zapEventId, pubkey, amount, comment, created_at })
    }
    this.stuffStatsMap.set(stuffKey, { ...old, zapPrSet, zaps })
    if (notify) {
      this.notifyStuffStats(stuffKey)
    }
    return stuffKey
  }

  updateStuffStatsByEvents(events: Event[], target?: Event) {
    const targetKeySet = new Set<string>()
    events.forEach((evt) => {
      let targetKey: string | undefined
      if (evt.kind === kinds.Reaction) {
        targetKey = this.addLikeByEvent(evt)
      } else if (evt.kind === ExtendedKind.EXTERNAL_CONTENT_REACTION) {
        targetKey = this.addExternalContentLikeByEvent(evt)
      } else if (evt.kind === kinds.Repost || evt.kind === kinds.GenericRepost) {
        targetKey = this.addRepostByEvent(evt)
      } else if (evt.kind === kinds.Zap) {
        // Zap receipts need an async issuer check before counting; the
        // method validates the receipt and notifies subscribers itself.
        this.addZapByEvent(evt, target)
      }
      if (targetKey) {
        targetKeySet.add(targetKey)
      }
    })
    targetKeySet.forEach((targetKey) => {
      this.notifyStuffStats(targetKey)
    })
  }

  private addLikeByEvent(evt: Event) {
    let targetEventKey
    targetEventKey = evt.tags.findLast(tagNameEquals('a'))?.[1]
    if (!targetEventKey) {
      targetEventKey = evt.tags.findLast(tagNameEquals('e'))?.[1]
    }

    if (!targetEventKey) {
      return
    }

    const old = this.stuffStatsMap.get(targetEventKey) || {}
    const likeIdSet = old.likeIdSet || new Set()
    const likes = old.likes || []
    if (likeIdSet.has(evt.id)) return

    let emoji: TEmoji | string = evt.content.trim()
    if (!emoji) return

    if (emoji.startsWith(':') && emoji.endsWith(':')) {
      const emojiInfos = getEmojiInfosFromEmojiTags(evt.tags)
      const shortcode = emoji.split(':')[1]
      const emojiInfo = emojiInfos.find((info) => info.shortcode === shortcode)
      if (emojiInfo) {
        emoji = emojiInfo
      } else {
        emoji = '+'
      }
    }

    likeIdSet.add(evt.id)
    likes.push({
      id: evt.id,
      eventId: getNoteBech32Id(evt),
      pubkey: evt.pubkey,
      created_at: evt.created_at,
      emoji
    })
    this.stuffStatsMap.set(targetEventKey, { ...old, likeIdSet, likes })
    return targetEventKey
  }

  private addExternalContentLikeByEvent(evt: Event) {
    const target = evt.tags.findLast(tagNameEquals('i'))?.[1]
    if (!target) return

    const old = this.stuffStatsMap.get(target) || {}
    const likeIdSet = old.likeIdSet || new Set()
    const likes = old.likes || []
    if (likeIdSet.has(evt.id)) return

    let emoji: TEmoji | string = evt.content.trim()
    if (!emoji) return

    if (emoji.startsWith(':') && emoji.endsWith(':')) {
      const emojiInfos = getEmojiInfosFromEmojiTags(evt.tags)
      const shortcode = emoji.split(':')[1]
      const emojiInfo = emojiInfos.find((info) => info.shortcode === shortcode)
      if (emojiInfo) {
        emoji = emojiInfo
      } else {
        emoji = '+'
      }
    }

    likeIdSet.add(evt.id)
    likes.push({
      id: evt.id,
      eventId: getNoteBech32Id(evt),
      pubkey: evt.pubkey,
      created_at: evt.created_at,
      emoji
    })
    this.stuffStatsMap.set(target, { ...old, likeIdSet, likes })
    return target
  }

  private addRepostByEvent(evt: Event) {
    let targetEventKey
    targetEventKey = evt.tags.find(tagNameEquals('a'))?.[1]
    if (!targetEventKey) {
      targetEventKey = evt.tags.find(tagNameEquals('e'))?.[1]
    }

    if (!targetEventKey) {
      return
    }

    const old = this.stuffStatsMap.get(targetEventKey) || {}
    const repostPubkeySet = old.repostPubkeySet || new Set()
    const reposts = old.reposts || []
    if (repostPubkeySet.has(evt.pubkey)) return

    repostPubkeySet.add(evt.pubkey)
    reposts.push({ id: evt.id, pubkey: evt.pubkey, created_at: evt.created_at })
    this.stuffStatsMap.set(targetEventKey, { ...old, repostPubkeySet, reposts })
    return targetEventKey
  }

  private async addZapByEvent(evt: Event, target?: Event) {
    const info = getZapInfoFromEvent(evt, target)
    if (!info) return
    const { targetKey, senderPubkey, invoice, amount, comment } = info
    if (!targetKey || !senderPubkey || amount <= 0) return

    const valid = await lightning.validateZapReceipt(evt)
    if (!valid) return

    this.addZap(
      senderPubkey,
      targetKey,
      invoice,
      amount,
      comment,
      evt.created_at,
      true,
      getNoteBech32Id(evt)
    )
  }
}

const instance = new StuffStatsService()

export default instance
