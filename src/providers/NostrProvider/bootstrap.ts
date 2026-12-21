import { ApplicationDataKey, ExtendedKind } from '@/constants'
import { compareEvents, getReplaceableEventIdentifier } from '@/lib/event'
import { getRelayListFromEvent } from '@/lib/event-metadata'
import { getDefaultRelayUrls } from '@/lib/relay'
import client from '@/services/client.service'
import indexedDb from '@/services/indexed-db.service'
import storage from '@/services/local-storage.service'
import stuffStatsService from '@/services/stuff-stats.service'
import { type Event, type Filter, kinds } from 'nostr-tools'
import type { TRelayList } from '@/types'

export type AccountUpdate =
  | { type: 'relayListReady'; onChange: (event: Event) => void }
  | { type: 'reading' }
  | { type: 'accountDataReady'; complete: boolean; isCurrent: () => boolean }
  | { type: 'readFailed'; retry: () => void }
  | { type: 'event'; event: Event }
  | { type: 'relayList'; relayList: TRelayList }
  | { type: 'notificationsSeenAt'; time: number }

const accountKinds = [
  kinds.Metadata,
  kinds.Contacts,
  kinds.Mutelist,
  kinds.BookmarkList,
  ExtendedKind.NIP_CD_INSTALLED_COMMANDS,
  ExtendedKind.FAVORITE_RELAYS,
  ExtendedKind.BLOSSOM_SERVER_LIST,
  kinds.UserEmojiList,
  kinds.Pinlist,
  ExtendedKind.PINNED_USERS
]

function readAccountEvents(
  urls: string[],
  filters: Filter[],
  handleEvent: (event: Event) => Promise<void>,
  signal: AbortSignal,
  onReadComplete?: (url: string) => void
) {
  const pending = new Set<Promise<void>>()
  let stop!: () => void
  const done = new Promise<void>((resolve) => {
    const sub = client.subscribe(urls, filters, {
      onReadComplete,
      onevent: (event) => {
        const task = handleEvent(event)
          .catch((error) => console.error('Failed to load account event:', error))
          .finally(() => pending.delete(task))
        pending.add(task)
      },
      oneose: (settled) => {
        if (settled) stop()
      }
    })
    stop = () => {
      sub.close()
      signal.removeEventListener('abort', stop)
      void Promise.all(pending).then(() => resolve())
    }
    signal.addEventListener('abort', stop, { once: true })
  })
  return { stop, done }
}

export async function bootstrapAccount(
  pubkey: string,
  signal: AbortSignal,
  {
    isCurrent,
    applyUpdate
  }: {
    isCurrent: () => boolean
    applyUpdate: (update: AccountUpdate) => void
  }
) {
  const active = () => !signal.aborted && isCurrent()
  const defaultRelays = getDefaultRelayUrls()
  const accountFilters: Filter[] = [
    { authors: [pubkey], kinds: accountKinds },
    {
      authors: [pubkey],
      kinds: [kinds.Application],
      '#d': [ApplicationDataKey.NOTIFICATIONS_SEEN_AT]
    }
  ]
  const completed = new Set<string>()
  const markComplete = (url: string) => completed.add(url)
  const latest = new Map<number, Event>()
  let relayList = getRelayListFromEvent()
  const initialWrites = (list: TRelayList) => [...new Set(list.write)].slice(0, 4)
  let writes = initialWrites(relayList)
  let mailboxReady = false
  let revision = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retryDelay = 30_000
  signal.addEventListener('abort', () => clearTimeout(retryTimer), { once: true })
  let pendingRead: ReturnType<typeof readAccountEvents> | undefined
  let writeRead: ReturnType<typeof readAccountEvents> | undefined
  const writeReads: Promise<void>[] = []
  let interactionRelays: string[] = []
  let interactionRead: ReturnType<typeof readAccountEvents> | undefined

  const readInteractions = (urls: string[]) => {
    if (
      urls.length === interactionRelays.length &&
      urls.every((url) => interactionRelays.includes(url))
    ) {
      return
    }
    const previousRead = interactionRead
    interactionRelays = urls
    interactionRead = readAccountEvents(
      urls,
      [
        { authors: [pubkey], kinds: [kinds.Reaction, kinds.Repost], limit: 100 },
        { '#P': [pubkey], kinds: [kinds.Zap], limit: 100 }
      ],
      async (event) => {
        if (active()) stuffStatsService.updateStuffStatsByEvents([event])
      },
      signal
    )
    previousRead?.stop()
  }

  const apply = (event: Event, local = false) => {
    const previous = latest.get(event.kind)
    if (previous && compareEvents(previous, event) >= 0) return
    latest.set(event.kind, event)
    if (event.kind === kinds.RelayList) {
      relayList = getRelayListFromEvent(event, storage.getFilterOutOnionRelays())
      applyUpdate({ type: 'relayList', relayList })
      // At startup retain the existing fan-out limit. After an explicit change,
      // check every newly configured write relay, even beyond the first four.
      const next = mailboxReady ? [...new Set(relayList.write)] : initialWrites(relayList)
      readInteractions(next)
      // The first relay list makes its write relays required, even if they match the defaults.
      if (previous && next.length === writes.length && next.every((url) => writes.includes(url))) {
        return
      }
      if (mailboxReady) {
        applyUpdate({ type: 'reading' })
        for (const url of next) {
          // The recovering default relay may itself be a new write target.
          if (!writes.includes(url) && (local || !defaultRelays.includes(url)))
            completed.delete(url)
        }
      }
      writes = next
      const targets = writes.filter((url) => !defaultRelays.includes(url) && !completed.has(url))
      writeRead?.stop()
      writeRead = targets.length
        ? readAccountEvents(targets, accountFilters, handleEvent, signal, markComplete)
        : undefined
      // A replaced subscription can still have pending cache writes.
      if (writeRead) writeReads.push(writeRead.done)
    } else {
      applyUpdate({ type: 'event', event })
    }
  }

  async function handleEvent(event: Event) {
    if (!active() || event.pubkey !== pubkey) return
    if (event.kind === kinds.Application) {
      if (getReplaceableEventIdentifier(event) !== ApplicationDataKey.NOTIFICATIONS_SEEN_AT) return
      const previous = storage.getLastReadNotificationTime(pubkey)
      if (event.created_at > previous) {
        storage.setLastReadNotificationTime(pubkey, event.created_at)
        applyUpdate({ type: 'notificationsSeenAt', time: event.created_at })
      }
      return
    }
    const previous = latest.get(event.kind)
    if (previous && compareEvents(previous, event) >= 0) return
    if (event.kind === ExtendedKind.BLOSSOM_SERVER_LIST) {
      await client.updateBlossomServerListEventCache(event)
      return
    }
    const stored =
      event.kind === kinds.RelayList
        ? await client.updateRelayListCache(event).catch((error) => {
            console.error('Failed to cache relay list:', error)
            return event
          })
        : await indexedDb.putReplaceableEvent(event).catch((error) => {
            if (event.kind === ExtendedKind.NIP_CD_INSTALLED_COMMANDS) return event
            throw error
          })
    if (!active()) return
    apply(stored)
    if (event.kind === kinds.Contacts) {
      await client.updateFollowListCache(stored)
    }
  }

  const onMailboxChange = (event: Event) => {
    if (!active() || event.pubkey !== pubkey || event.kind !== kinds.RelayList) return
    const previous = writes
    apply(event, true)
    if (mailboxReady && previous !== writes) void sync()
  }

  client.onRelayList = onMailboxChange
  signal.addEventListener(
    'abort',
    () => {
      if (client.onRelayList === onMailboxChange) client.onRelayList = undefined
    },
    { once: true }
  )

  applyUpdate({ type: 'relayList', relayList })
  applyUpdate({ type: 'notificationsSeenAt', time: storage.getLastReadNotificationTime(pubkey) })
  const cached = await Promise.all(
    [kinds.RelayList, ...accountKinds].map((kind) =>
      indexedDb.getReplaceableEvent(pubkey, kind).catch((error) => {
        console.error('Failed to read cached account event:', error)
        return null
      })
    )
  )
  if (!active()) return
  cached.forEach((event) => {
    if (event) apply(event)
  })

  // Only a real EOSE confirms a read. A close or timeout merely ends the wait.
  const discoveryFilters = [{ authors: [pubkey], kinds: [kinds.RelayList] }, ...accountFilters]
  const sync = async (retryOnce = false) => {
    const current = ++revision
    clearTimeout(retryTimer)
    if (pendingRead) {
      pendingRead.stop()
      writeReads.push(pendingRead.done)
      pendingRead = undefined
    }
    const isCurrent = () => active() && current === revision
    const readMissing = async (urls: string[], filters: Filter[]) => {
      const missing = urls.filter((url) => !completed.has(url))
      if (!isCurrent() || !missing.length) return
      pendingRead = readAccountEvents(missing, filters, handleEvent, signal, markComplete)
      await pendingRead.done
      if (isCurrent()) pendingRead = undefined
    }

    await readMissing(defaultRelays, discoveryFilters)
    if (retryOnce) await readMissing(defaultRelays, discoveryFilters)
    if (!isCurrent()) return

    if (!mailboxReady && defaultRelays.some((url) => completed.has(url))) {
      mailboxReady = true
      applyUpdate({ type: 'relayListReady', onChange: onMailboxChange })
    }
    if (!interactionRead) readInteractions(writes)
    await Promise.all(writeReads)
    if (!isCurrent()) return
    writeReads.length = 0
    await readMissing(
      writes.filter((url) => !defaultRelays.includes(url)),
      accountFilters
    )
    if (!isCurrent()) return

    // Without a relay list, the defaults are discovery relays. mailboxReady already requires
    // at least one of them to have confirmed the read.
    const missingWrites = latest.has(kinds.RelayList) && writes.some((url) => !completed.has(url))
    if (!mailboxReady || !writes.length || missingWrites) {
      applyUpdate({
        type: 'readFailed',
        retry: () => {
          if (!isCurrent()) return
          applyUpdate({ type: 'reading' })
          void sync()
        }
      })
      return
    }
    const complete = defaultRelays.every((url) => completed.has(url))
    // A draft may outlive its write targets while signing or looking up relays.
    const checkedWrites = writes
    applyUpdate({
      type: 'accountDataReady',
      complete,
      isCurrent: () => active() && writes === checkedWrites
    })
    if (!complete) {
      // Keep manual edits available while recovering the remaining discovery reads.
      retryTimer = setTimeout(() => {
        if (isCurrent()) void sync()
      }, retryDelay)
      retryDelay = Math.min(retryDelay * 2, 5 * 60_000)
    }
  }

  await sync(true)
  if (active()) {
    await Promise.all([interactionRead?.done, client.initUserIndexFromFollowings(pubkey, signal)])
  }
}
