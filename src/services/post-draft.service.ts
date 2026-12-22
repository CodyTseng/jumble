import { deleteDraftEventCache } from '@/lib/draft-event'
import { formatError } from '@/lib/error'
import { minePow } from '@/lib/event'
import { PublishAttempt } from '@/lib/publish-attempt'
import client from '@/services/client.service'
import indexedDb from '@/services/indexed-db.service'
import threadService from '@/services/thread.service'
import { ISigner, TDraftEvent, TPublishOptions } from '@/types'
import {
  TPostDraft,
  TPostDraftSigned,
  TPostDraftStatus,
  TPostDraftUnsigned
} from '@/types/post-draft'
import type { Event as NostrEvent, VerifiedEvent } from 'nostr-tools'
import { validateEvent } from 'nostr-tools'
import { useEffect, useState } from 'react'

export type TSignedDraftInput = Omit<
  TPostDraftSigned,
  'status' | 'error' | 'failedAt' | 'updatedAt'
>

/**
 * Everything needed to take an unsigned, already-persisted draft through the
 * parallel relay lookup/signing → pending → publish pipeline. The signer is built by the
 * renderer (it may require NIP-07/bunker interaction) and handed in.
 */
export type TSendInput = {
  id: string
  pubkey: string
  ownerPubkey?: string
  createdAt: number
  signer: ISigner
  draftEvent: TDraftEvent
  minPow?: number
  publishOptions?: TPublishOptions
  parentEvent?: NostrEvent
  parentEventCoordinate?: string
  highlightedText?: string
}

class PostDraftService extends EventTarget {
  static instance: PostDraftService

  private map = new Map<string, TPostDraft>()
  private inflight = new Set<string>()
  private preparing = new Map<string, { attempt: PublishAttempt; originalOwner?: string }>()
  private initialized = false
  private initPromise: Promise<void> | null = null

  static getInstance(): PostDraftService {
    if (!PostDraftService.instance) {
      PostDraftService.instance = new PostDraftService()
    }
    return PostDraftService.instance
  }

  async init(): Promise<void> {
    if (this.initialized) return
    if (this.initPromise) return this.initPromise
    this.initPromise = (async () => {
      try {
        const all = await indexedDb.getAllPostDrafts()
        for (const draft of all) {
          this.map.set(draft.id, draft)
        }
        this.initialized = true
        this.emitChange()
      } catch (err) {
        console.error('postDraftService.init failed', err)
      }
    })()
    return this.initPromise
  }

  /**
   * Resume publishes interrupted by a previous shutdown, scoped to one account.
   * Called once the account (and its signer, needed for relay AUTH) is ready —
   * NOT at module init, where there is no signer and a foreign account's pending
   * would be broadcast/failed with the wrong identity. Reusing the stored signed
   * event (same id) means relays dedupe, so re-sending is safe.
   */
  resumePending(pubkey: string): void {
    void this.init().then(() => this.resumePendingAfterInit(pubkey))
  }

  private resumePendingAfterInit(pubkey: string): void {
    for (const d of this.map.values()) {
      if (d.pubkey === pubkey && d.status === 'pending' && !this.inflight.has(d.id)) {
        void this.startPublish(d as TPostDraftSigned, { silent: true }).catch(() => {})
      }
    }
  }

  list(pubkey: string, status?: TPostDraftStatus): TPostDraft[] {
    const items: TPostDraft[] = []
    for (const d of this.map.values()) {
      if (this.visibleOwner(d) !== pubkey) continue
      if (status && d.status !== status) continue
      items.push(d)
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt)
    return items
  }

  private visibleOwner(draft: TPostDraft): string {
    // Keep an in-progress send visible where it was started. An alternate
    // author's failed record belongs to that author for signed-event retries.
    return (
      (draft.status === 'pending' && this.preparing.get(draft.id)?.originalOwner) || draft.pubkey
    )
  }

  get(id: string): TPostDraft | undefined {
    return this.map.get(id)
  }

  isSending(id: string): boolean {
    return this.preparing.has(id) || this.map.get(id)?.status === 'pending'
  }

  /**
   * Find an existing unsigned draft that replies to the given parent, so opening
   * a reply composer can resume it instead of starting blank.
   */
  findDraftForParent(
    pubkey: string,
    parentStuff: NostrEvent | string
  ): TPostDraftUnsigned | undefined {
    const parentId = typeof parentStuff === 'string' ? undefined : parentStuff.id
    const parentCoordinate = typeof parentStuff === 'string' ? parentStuff : undefined
    for (const d of this.map.values()) {
      if (d.pubkey !== pubkey || d.status !== 'draft' || this.preparing.has(d.id)) continue
      const u = d as TPostDraftUnsigned
      // A highlight draft isn't a plain reply — don't resume it as one.
      if (u.highlightedText) continue
      if (parentId && u.parentEvent?.id === parentId) return u
      if (parentCoordinate && u.parentEventCoordinate === parentCoordinate) return u
    }
    return undefined
  }

  countByStatus(pubkey: string): Record<TPostDraftStatus, number> {
    const counts: Record<TPostDraftStatus, number> = { draft: 0, pending: 0, failed: 0 }
    for (const d of this.map.values()) {
      if (this.visibleOwner(d) !== pubkey) continue
      counts[d.status]++
    }
    return counts
  }

  async saveDraft(
    input: Omit<TPostDraftUnsigned, 'status' | 'createdAt' | 'updatedAt'>
  ): Promise<TPostDraftUnsigned> {
    const now = Date.now()
    const existing = this.map.get(input.id) as TPostDraftUnsigned | undefined
    const record: TPostDraftUnsigned = {
      ...input,
      status: 'draft',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    await indexedDb.putPostDraft(record)
    this.map.set(record.id, record)
    this.emitChange()
    return record
  }

  /** The editor has already saved this draft. Prepare, sign, and deliver it in the background. */
  async send(id: string, prepare: () => Promise<TSendInput>): Promise<void> {
    if (this.preparing.has(id) || this.inflight.has(id)) return
    const attempt = new PublishAttempt()
    this.preparing.set(id, { attempt, originalOwner: this.map.get(id)?.pubkey })
    this.emitChange()
    const release = () => {
      if (this.preparing.get(id)?.attempt !== attempt) return
      this.preparing.delete(id)
      this.emitChange()
    }
    attempt.signal.addEventListener('abort', release, { once: true })

    const promise = Promise.resolve()
      .then(() => {
        attempt.signal.throwIfAborted()
        return prepare()
      })
      .then((input) => this.runSend(input, attempt))
      .catch((error) => {
        attempt.stopPreparing(error)
        throw error
      })
      .finally(release)
    this.dispatchEvent(new CustomEvent('publish-start', { detail: { id, promise, attempt } }))
    return promise.catch(() => {})
  }

  private async runSend(input: TSendInput, attempt: PublishAttempt): Promise<void> {
    attempt.signal.throwIfAborted()
    const {
      id,
      pubkey,
      ownerPubkey,
      createdAt,
      signer,
      draftEvent,
      minPow,
      publishOptions,
      parentEvent,
      parentEventCoordinate,
      highlightedText
    } = input

    // Start signing immediately; relay discovery does not need a signature.
    // Promise.all also observes both rejections if either operation fails first.
    const [signed, targetRelays] = await Promise.all([
      (async (): Promise<VerifiedEvent> => {
        if (minPow && minPow > 0) {
          attempt.setDifficulty(minPow)
          let mined: Awaited<ReturnType<typeof minePow>>
          try {
            mined = await minePow({ ...draftEvent, pubkey }, minPow, attempt.signal)
          } finally {
            attempt.setDifficulty()
          }
          attempt.signal.throwIfAborted()
          return signer.signEvent(mined, attempt.signal)
        }
        return signer.signEvent(draftEvent, attempt.signal)
      })(),
      client.determineTargetRelays({ ...draftEvent, pubkey } as NostrEvent, publishOptions)
    ])
    attempt.signal.throwIfAborted()
    // External signers are a runtime boundary: the TypeScript return type does
    // not guarantee the event contains tags (or the other required fields).
    // Keep the editable draft when the signer returns an incomplete event.
    if (!validateEvent(signed)) {
      throw new Error('Signer returned an invalid event')
    }
    attempt.beginBroadcast()
    deleteDraftEventCache(draftEvent)

    // Signed → persist as immutable pending, then broadcast.
    const pending = await this.persistPending({
      id,
      pubkey: ownerPubkey ?? pubkey,
      createdAt,
      signedEvent: signed,
      targetRelays,
      parentEvent,
      parentEventCoordinate,
      highlightedText
    })
    await this.publishPending(pending)
  }

  async retry(id: string): Promise<void> {
    const existing = this.map.get(id)
    if (!existing || existing.status !== 'failed') return
    if (this.inflight.has(id)) return
    const pending = await this.persistPending(existing as TPostDraftSigned)
    this.startPublish(pending)
  }

  private async persistPending(input: TSignedDraftInput): Promise<TPostDraftSigned> {
    const now = Date.now()
    const existing = this.map.get(input.id)
    const pending: TPostDraftSigned = {
      ...input,
      status: 'pending',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      error: undefined,
      failedAt: undefined
    }
    await indexedDb.putPostDraft(pending)
    this.map.set(pending.id, pending)
    this.emitChange()
    return pending
  }

  /**
   * Broadcast a pending record and settle its outbox state: on success delete
   * it and surface the note in open threads; on failure mark it `failed`. The
   * failure is rethrown so a caller tracking the promise (the "Sending..."
   * toast) reports it. No-op if the same id is already being published.
   */
  private async publishPending(pending: TPostDraftSigned): Promise<void> {
    // Don't double-publish the same id (e.g. a foreground send racing a
    // resume), and never hand an empty relay set to publishEvent — its success
    // threshold loop would never settle, wedging the record in `inflight`.
    if (this.inflight.has(pending.id)) return
    if (!pending.targetRelays.length) {
      await this.markFailed(pending, 'No relays to publish to')
      throw new Error('No relays to publish to')
    }
    this.inflight.add(pending.id)
    try {
      // publishEvent handles relay AUTH with ClientService's current signer; the
      // event signature itself is already fixed in pending.signedEvent.
      await client.publishEvent(pending.targetRelays, pending.signedEvent)
      await indexedDb.deletePostDraft(pending.id)
      this.map.delete(pending.id)
      this.emitChange()
      // Optimistically surface the published note in any open thread, matching
      // the pre-drafts-box behavior where post() inserted the reply directly.
      threadService.addRepliesToThread([pending.signedEvent])
    } catch (err) {
      // One relay reason per line so the failed draft can list them readably.
      await this.markFailed(pending, formatError(err).join('\n'))
      throw err
    } finally {
      this.inflight.delete(pending.id)
    }
  }

  /**
   * Fire-and-forget publish used by retry and resume. The foreground send path
   * uses runSend → publishPending directly so its toast spans the full chain
   * (relay lookup + signing + publish). Swallows the rejection so a background
   * failure isn't an unhandled rejection — publishPending already marked it
   * `failed`.
   */
  private async startPublish(pending: TPostDraftSigned, { silent = false } = {}): Promise<void> {
    const promise = this.publishPending(pending)
    if (!silent) {
      this.dispatchEvent(new CustomEvent('publish-start', { detail: { id: pending.id, promise } }))
    }
    return promise.catch(() => {})
  }

  private async markFailed(pending: TPostDraftSigned, error: string): Promise<void> {
    const now = Date.now()
    const failed: TPostDraftSigned = {
      ...pending,
      status: 'failed',
      error,
      failedAt: now,
      updatedAt: now
    }
    await indexedDb.putPostDraft(failed)
    this.map.set(failed.id, failed)
    this.emitChange()
  }

  async delete(id: string): Promise<void> {
    if (this.inflight.has(id) || this.isSending(id)) return
    await indexedDb.deletePostDraft(id)
    this.map.delete(id)
    this.emitChange()
  }

  private emitChange() {
    this.dispatchEvent(new Event('change'))
  }
}

const instance = PostDraftService.getInstance()
export default instance

export function useDrafts(pubkey: string | undefined): TPostDraft[] {
  const [drafts, setDrafts] = useState<TPostDraft[]>(() => (pubkey ? instance.list(pubkey) : []))
  useEffect(() => {
    if (!pubkey) {
      setDrafts([])
      return
    }
    const update = () => setDrafts(instance.list(pubkey))
    update()
    instance.addEventListener('change', update)
    return () => instance.removeEventListener('change', update)
  }, [pubkey])
  return drafts
}

export function useDraftCounts(pubkey: string | undefined): Record<TPostDraftStatus, number> {
  const [counts, setCounts] = useState<Record<TPostDraftStatus, number>>(() =>
    pubkey ? instance.countByStatus(pubkey) : { draft: 0, pending: 0, failed: 0 }
  )
  useEffect(() => {
    if (!pubkey) {
      setCounts({ draft: 0, pending: 0, failed: 0 })
      return
    }
    const update = () => setCounts(instance.countByStatus(pubkey))
    update()
    instance.addEventListener('change', update)
    return () => instance.removeEventListener('change', update)
  }, [pubkey])
  return counts
}
