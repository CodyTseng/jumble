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
  signal: AbortSignal
) {
  const pending = new Set<Promise<void>>()
  let stop!: () => void
  const done = new Promise<void>((resolve) => {
    const sub = client.subscribe(urls, filters, {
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
  const latest = new Map<number, Event>()
  let relayList = getRelayListFromEvent()
  let writeRelays: string[] = []
  let writeRead: ReturnType<typeof readAccountEvents> | undefined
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

  const apply = (event: Event) => {
    const previous = latest.get(event.kind)
    if (previous && compareEvents(previous, event) >= 0) return
    latest.set(event.kind, event)
    if (event.kind === kinds.RelayList) {
      relayList = getRelayListFromEvent(event, storage.getFilterOutOnionRelays())
      applyUpdate({ type: 'relayList', relayList })
      const relays = [...new Set(relayList.write)].slice(0, 4)
      readInteractions(relays)
      const nextRelays = relays.filter((url) => !defaultRelays.includes(url))
      if (
        nextRelays.length === writeRelays.length &&
        nextRelays.every((url) => writeRelays.includes(url))
      ) {
        return
      }
      const previousRead = writeRead
      writeRelays = nextRelays
      writeRead = nextRelays.length
        ? readAccountEvents(nextRelays, accountFilters, handleEvent, signal)
        : undefined
      previousRead?.stop()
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
        ? await client.updateRelayListCache(event)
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

  await readAccountEvents(
    defaultRelays,
    [{ authors: [pubkey], kinds: [kinds.RelayList] }, ...accountFilters],
    handleEvent,
    signal
  ).done
  if (!active()) return

  // A cold account with no relay list can still load interactions from defaults.
  if (!interactionRead) readInteractions([...new Set(relayList.write)].slice(0, 4))
  await Promise.all([
    interactionRead?.done,
    (writeRead?.done ?? Promise.resolve()).then(() => {
      if (active()) return client.initUserIndexFromFollowings(pubkey, signal)
    })
  ])
}
