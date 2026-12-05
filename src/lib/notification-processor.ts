import { matchFilters, type Filter, type NostrEvent } from 'nostr-tools'
import type { TNotificationFilter } from '@/types'
import { getEventAuthorPubkey } from './event-core'
import { getNotificationFilterType, getNotificationSubscriptionFilters } from './notification'
import { verifyEvent } from './nostr-verifier'

export type NotificationCursor = { pubkey: string; ids: string[] }
export type NotificationProcessorOptions = {
  pubkey: string
  filters: ReadonlySet<TNotificationFilter>
  filter: (event: NostrEvent) => Promise<boolean>
  isMutedNote?: (event: NostrEvent) => boolean
  canNotify: () => boolean
  notify: (event: NostrEvent, type: TNotificationFilter) => Promise<unknown>
  cursor?: NotificationCursor | null
  saveCursor?: (cursor: NotificationCursor) => Promise<void>
  since?: number
  maxAgeSeconds?: number
  now?: () => number
}

/** One verified/filter/dedupe pipeline for foreground and service-owned JS runtimes. */
export class NotificationProcessor {
  private subscriptionFilters: Filter[]
  private seen: Set<string>
  private pending = new Set<string>()
  private stopped = false
  private writes: Promise<void> = Promise.resolve()
  constructor(private options: NotificationProcessorOptions) {
    this.subscriptionFilters = getNotificationSubscriptionFilters(options.pubkey)
    this.seen = new Set(
      options.cursor?.pubkey === options.pubkey ? options.cursor.ids.slice(-4096) : []
    )
  }
  stop() {
    this.stopped = true
  }
  async process(event: NostrEvent): Promise<boolean> {
    if (this.stopped || this.seen.has(event.id) || this.pending.has(event.id)) return false
    if (
      !verifyEvent(event) ||
      getEventAuthorPubkey(event) === this.options.pubkey ||
      !matchFilters(this.subscriptionFilters, event)
    )
      return false
    const now = this.options.now?.() ?? Math.floor(Date.now() / 1000)
    if (
      this.options.maxAgeSeconds !== undefined &&
      (event.created_at < now - this.options.maxAgeSeconds || event.created_at > now + 60)
    )
      return false
    if (this.options.since !== undefined && event.created_at < this.options.since) return false
    const type = getNotificationFilterType(event, this.options.pubkey)
    if (!type) return false
    this.pending.add(event.id)
    try {
      const muted = this.options.isMutedNote?.(event) ?? false
      const passesFilter =
        !this.stopped &&
        (muted || (this.options.filters.has(type) && (await this.options.filter(event))))
      if (!passesFilter || this.stopped) return false
      // A replay after unmuting should not alert for an interaction already
      // received while the note was muted.
      this.seen.add(event.id)
      if (this.seen.size > 4096) this.seen.delete(this.seen.values().next().value!)
      if (this.options.saveCursor) {
        const cursor = { pubkey: this.options.pubkey, ids: Array.from(this.seen) }
        this.writes = this.writes.catch(() => {}).then(() => this.options.saveCursor!(cursor))
        await this.writes
      }
      if (muted || this.stopped || !this.options.canNotify()) return false
      await this.options.notify(event, type)
      return true
    } finally {
      this.pending.delete(event.id)
    }
  }
}
