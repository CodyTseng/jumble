import { ApplicationDataKey } from '@/constants'
import { compareEvents } from '@/lib/event-core'
import { subscribeRelays } from '@/lib/relay-subscription'
import client from '@/services/client.service'
import indexedDb from '@/services/indexed-db.service'
import storage from '@/services/local-storage.service'
import stuffStatsService from '@/services/stuff-stats.service'
import type { IRelayPool } from '@/types/relay-pool'
import { type Event, type Filter, kinds, matchFilters } from 'nostr-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AccountUpdate, bootstrapAccount } from './bootstrap'

const fast = 'wss://fast.example/'
const slow = 'wss://slow.example/'
const write = 'wss://write.example/'
const pubkey = 'a'.repeat(64)

vi.mock('@/lib/relay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/relay')>()),
  getDefaultRelayUrls: () => ['wss://fast.example/', 'wss://slow.example/']
}))
vi.mock('@/lib/draft-event', () => ({}))

vi.mock('@/services/client.service', () => ({
  default: {
    subscribe: vi.fn(),
    updateRelayListCache: vi.fn(),
    updateFollowListCache: vi.fn(),
    updateBlossomServerListEventCache: vi.fn(),
    initUserIndexFromFollowings: vi.fn()
  }
}))
vi.mock('@/services/indexed-db.service', () => ({
  default: { putReplaceableEvent: vi.fn(), getReplaceableEvent: vi.fn() }
}))
vi.mock('@/services/local-storage.service', () => ({
  default: {
    getFilterOutOnionRelays: () => true,
    getLastReadNotificationTime: vi.fn(),
    setLastReadNotificationTime: vi.fn()
  }
}))
vi.mock('@/services/stuff-stats.service', () => ({
  default: { updateStuffStatsByEvents: vi.fn() }
}))

function event(kind: number, created_at: number, tags: string[][] = [], content = ''): Event {
  return { kind, created_at, tags, content, pubkey, id: String(created_at), sig: '' }
}

type Reply = { after: number; event?: Event; closed?: boolean }

function mockRelays(replies: Record<string, Reply[]>) {
  const close = vi.fn()
  const pool: IRelayPool = {
    async ensureRelay(url) {
      return {
        url,
        publishTimeout: 1000,
        async publish() {},
        async auth() {},
        subscribe(filters, handlers) {
          const timers = (replies[url] ?? []).map((reply) =>
            setTimeout(() => {
              if (reply.closed) handlers.onclose?.('closed')
              else if (!reply.event) handlers.oneose?.(true)
              else if (matchFilters(filters, reply.event)) handlers.onevent?.(reply.event)
            }, reply.after)
          )
          return {
            close() {
              close(url)
              timers.forEach(clearTimeout)
            }
          }
        }
      }
    },
    trackRelays: false,
    getSeenRelays: () => [],
    trackEventSeen: () => {},
    close: () => {},
    setAllowInsecure: () => {},
    setTrustedInsecureRelayUrls: () => {}
  }
  vi.mocked(client.subscribe).mockImplementation((urls, filters, handlers) =>
    subscribeRelays(pool, urls, Array.isArray(filters) ? filters : [filters], handlers)
  )
  return close
}

function queryUntilSettled(urls: string[], filter: Filter) {
  return new Promise<Event[]>((resolve) => {
    const events: Event[] = []
    const sub = client.subscribe(urls, filter, {
      onevent: (event) => events.push(event),
      oneose: (settled) => {
        if (!settled) return
        sub.close()
        resolve(events)
      }
    })
  })
}

function start() {
  const controller = new AbortController()
  const isCurrent = vi.fn(() => true)
  const applyUpdate = vi.fn<(update: AccountUpdate) => void>()
  const updates = <Type extends AccountUpdate['type']>(type: Type) =>
    applyUpdate.mock.calls
      .map(([update]) => update)
      .filter((update): update is Extract<AccountUpdate, { type: Type }> => update.type === type)
  const done = bootstrapAccount(pubkey, controller.signal, { isCurrent, applyUpdate })
  return { controller, isCurrent, updates, done }
}

describe('account startup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    const cache = new Map<number, Event>()
    vi.mocked(indexedDb.getReplaceableEvent).mockImplementation(async (_, kind) => cache.get(kind))
    vi.mocked(indexedDb.putReplaceableEvent).mockImplementation(async (event) => {
      const previous = cache.get(event.kind)
      if (previous && compareEvents(previous, event) >= 0) return previous
      cache.set(event.kind, event)
      return event
    })
    vi.mocked(client.updateRelayListCache).mockImplementation(indexedDb.putReplaceableEvent)
    vi.mocked(storage.getLastReadNotificationTime).mockReturnValue(0)
  })

  afterEach(() => vi.useRealTimers())

  it('applies fast relay data before either timeout in the previous sequential startup', async () => {
    const mailbox = event(kinds.RelayList, 1, [['r', write, 'write']])
    const profile = event(kinds.Metadata, 2)
    const follows = event(kinds.Contacts, 3)
    mockRelays({
      [fast]: [{ after: 100, event: mailbox }, { after: 300, event: profile }, { after: 400 }],
      [write]: [{ after: 100, event: follows }, { after: 200 }]
    })
    const previousProfile = vi.fn()
    const previous = (async () => {
      await queryUntilSettled([fast, slow], { authors: [pubkey], kinds: [kinds.RelayList] })
      const profiles = await queryUntilSettled([write, fast, slow], {
        authors: [pubkey],
        kinds: [kinds.Metadata]
      })
      previousProfile(profiles[0])
    })()
    const { controller, updates, done } = start()

    await vi.advanceTimersByTimeAsync(300)
    expect(updates('event')).toEqual(
      expect.arrayContaining([
        { type: 'event', event: profile },
        { type: 'event', event: follows }
      ])
    )
    expect(updates('relayList').at(-1)?.relayList.write).toEqual([write])
    expect(previousProfile).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(19_699)
    expect(previousProfile).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(previousProfile).toHaveBeenCalledWith(profile)
    controller.abort()
    await Promise.all([done, previous])
  })

  it('keeps cached data over older replies, applies a newer encrypted list, and preserves local read time', async () => {
    const cached = event(kinds.Mutelist, 20, [], 'cached ciphertext')
    const older = event(kinds.Mutelist, 19, [], 'older ciphertext')
    const newer = event(kinds.Mutelist, 21, [], 'newer ciphertext')
    await indexedDb.putReplaceableEvent(cached)
    mockRelays({
      [fast]: [{ after: 100, event: older }, { after: 200 }],
      [slow]: [
        { after: 400, event: newer },
        {
          after: 500,
          event: event(kinds.Application, 50, [['d', ApplicationDataKey.NOTIFICATIONS_SEEN_AT]])
        },
        { after: 600 }
      ]
    })
    vi.mocked(storage.getLastReadNotificationTime).mockReturnValue(10)
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(200)
    expect(updates('event').map(({ event }) => event)).toEqual([cached])
    vi.mocked(storage.getLastReadNotificationTime).mockReturnValue(100)
    await vi.advanceTimersByTimeAsync(1000)
    await done
    expect(updates('event').map(({ event }) => event)).toEqual([cached, newer])
    expect(updates('notificationsSeenAt').map(({ time }) => time)).toEqual([10])
    expect(storage.setLastReadNotificationTime).not.toHaveBeenCalled()
  })

  it('replaces a cached event with a smaller ID at the same timestamp', async () => {
    const cached = { ...event(kinds.Metadata, 20), id: 'b'.repeat(64) }
    const preferred = { ...cached, id: 'a'.repeat(64) }
    const discarded = { ...cached, id: 'c'.repeat(64) }
    await indexedDb.putReplaceableEvent(cached)
    mockRelays({
      [fast]: [{ after: 100, event: preferred }, { after: 200 }],
      [slow]: [{ after: 300, event: discarded }, { after: 400 }]
    })
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(1000)
    await done
    expect(updates('event').map(({ event }) => event)).toEqual([cached, preferred])
    expect(indexedDb.putReplaceableEvent).not.toHaveBeenCalledWith(discarded)
    await expect(indexedDb.getReplaceableEvent(pubkey, kinds.Metadata)).resolves.toEqual(preferred)
  })

  it('loads interactions from cached write relays before the default relays settle', async () => {
    const mailbox = event(kinds.RelayList, 20, [['r', write, 'write']])
    const outdatedMailbox = event(kinds.RelayList, 10, [['r', 'wss://obsolete.example/', 'write']])
    const reaction = event(kinds.Reaction, 30)
    await indexedDb.putReplaceableEvent(mailbox)
    mockRelays({
      [fast]: [{ after: 50, event: outdatedMailbox }, { after: 200 }],
      [write]: [{ after: 100, event: reaction }, { after: 200 }]
    })
    const { controller, updates, done } = start()
    await vi.advanceTimersByTimeAsync(100)
    expect(stuffStatsService.updateStuffStatsByEvents).toHaveBeenCalledExactlyOnceWith([reaction])
    expect(updates('relayList').at(-1)?.relayList.write).toEqual([write])
    expect(client.initUserIndexFromFollowings).not.toHaveBeenCalled()
    controller.abort()
    await done
  })

  it('enables mailbox edits before account edits and does not wait for indexing', async () => {
    const mailbox = event(kinds.RelayList, 1, [['r', write, 'write']])
    mockRelays({
      [fast]: [{ after: 10, event: mailbox }, { after: 20 }],
      [slow]: [{ after: 30 }],
      [write]: [{ after: 40, event: event(kinds.Metadata, 2) }, { after: 50 }]
    })
    let finish!: () => void
    vi.mocked(client.initUserIndexFromFollowings).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(20)
    expect(updates('relayListReady')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(10)
    expect(updates('relayListReady')).toHaveLength(1)
    expect(updates('accountDataReady')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(30)
    expect(updates('accountDataReady')).toHaveLength(1)
    finish()
    await done
  })

  it('waits for in-flight metadata from a replaced write relay', async () => {
    const profile = event(kinds.Metadata, 3)
    await indexedDb.putReplaceableEvent(event(kinds.RelayList, 1, [['r', write, 'write']]))
    let finish!: (event: Event) => void
    vi.mocked(indexedDb.putReplaceableEvent).mockImplementationOnce(
      () =>
        new Promise<Event>((resolve) => {
          finish = resolve
        })
    )
    mockRelays({
      [write]: [{ after: 10, event: profile }],
      [fast]: [{ after: 20, event: event(kinds.RelayList, 2, [['r', fast]]) }, { after: 30 }],
      [slow]: [{ after: 30 }]
    })
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(100)
    expect(updates('accountDataReady')).toHaveLength(0)
    finish(profile)
    await done
    expect(updates('event').at(-1)?.event).toEqual(profile)
    expect(updates('accountDataReady')).toHaveLength(1)
  })

  it('retries only the failed write relay and never marks a timeout as ready', async () => {
    const mailbox = event(kinds.RelayList, 1, [['r', write, 'write']])
    const replies: Record<string, Reply[]> = {
      [fast]: [
        { after: 10, event: mailbox },
        { after: 20, event: event(kinds.Metadata, 1) },
        { after: 30 }
      ],
      [slow]: [{ after: 30 }]
    }
    mockRelays(replies)
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(21000)
    await done
    expect(updates('relayListReady')).toHaveLength(1)
    expect(updates('accountDataReady')).toHaveLength(0)
    expect(updates('readFailed')).toHaveLength(1)
    expect(vi.mocked(client.subscribe).mock.calls.map(([urls]) => urls)).toEqual([
      [fast, slow],
      [write],
      [write],
      [write]
    ])
    const latest = event(kinds.Metadata, 2)
    replies[write] = [{ after: 10, event: latest }, { after: 20 }]
    updates('readFailed')[0].retry()
    await vi.advanceTimersByTimeAsync(30)
    expect(updates('event').at(-1)?.event).toEqual(latest)
    expect(updates('accountDataReady')).toMatchObject([
      { type: 'accountDataReady', complete: true }
    ])
  })

  it('allows manual edits with a confirmed write relay but skips automatic writes on partial discovery', async () => {
    mockRelays({
      [fast]: [{ after: 10, event: event(kinds.RelayList, 1, [['r', fast]]) }, { after: 20 }]
    })
    const { controller, updates, done } = start()
    await vi.advanceTimersByTimeAsync(21000)
    await done
    expect(updates('accountDataReady')).toMatchObject([
      { type: 'accountDataReady', complete: false }
    ])
    controller.abort()
    vi.mocked(client.subscribe).mockClear()
    await vi.advanceTimersByTimeAsync(60000)
    expect(client.subscribe).not.toHaveBeenCalled()
  })

  it('requires explicit writes even when caching the relay list fails', async () => {
    const mailbox = event(kinds.RelayList, 1, [
      ['r', fast],
      ['r', slow]
    ])
    vi.mocked(client.updateRelayListCache).mockRejectedValueOnce(new Error('Storage full'))
    mockRelays({ [fast]: [{ after: 10, event: mailbox }, { after: 20 }] })
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(21000)
    expect(updates('accountDataReady')).toHaveLength(0)
    expect(updates('readFailed')).toHaveLength(1)
    await done
  })

  it('invalidates pending edits when a profile lookup finds a new write relay', async () => {
    const replies: Record<string, Reply[]> = { [fast]: [{ after: 10 }] }
    mockRelays(replies)
    const { controller, updates, done } = start()
    await vi.advanceTimersByTimeAsync(21000)
    const initial = updates('accountDataReady')[0]
    replies[write] = [{ after: 10, event: event(kinds.Metadata, 2) }, { after: 20 }]
    client.onRelayList?.(event(kinds.RelayList, 1, [['r', write]]))
    expect(updates('reading')).toHaveLength(1)
    expect(initial.isCurrent()).toBe(false)
    await vi.advanceTimersByTimeAsync(10000)
    await done
    expect(updates('event').at(-1)?.event.kind).toBe(kinds.Metadata)
    expect(updates('accountDataReady')).toHaveLength(2)
    expect(updates('accountDataReady')[1].isCurrent()).toBe(true)
    expect(initial.isCurrent()).toBe(false)
    controller.abort()
    expect(client.onRelayList).toBeUndefined()
  })

  it('keeps explicitly selected defaults locked until every write relay confirms', async () => {
    await indexedDb.putReplaceableEvent(
      event(kinds.RelayList, 1, [
        ['r', fast],
        ['r', slow]
      ])
    )
    mockRelays({ [fast]: [{ after: 10 }] })
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(21000)
    await done
    expect(updates('accountDataReady')).toHaveLength(0)
    expect(updates('readFailed')).toHaveLength(1)
  })

  it.each(['local', 'discovered'])(
    'rechecks the same default URLs when a %s relay list makes them required',
    async (source) => {
      const replies: Record<string, Reply[]> = { [fast]: [{ after: 10 }] }
      mockRelays(replies)
      const { updates, done } = start()
      await vi.advanceTimersByTimeAsync(21000)
      expect(updates('accountDataReady')).toMatchObject([
        { type: 'accountDataReady', complete: false }
      ])
      const mailbox = event(kinds.RelayList, 1, [
        ['r', fast],
        ['r', slow]
      ])
      if (source === 'local') {
        updates('relayListReady')[0].onChange(mailbox)
      } else {
        replies[slow] = [{ after: 10, event: mailbox }]
        await vi.advanceTimersByTimeAsync(30000)
      }
      expect(updates('reading')).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(10000)
      expect(updates('readFailed')).toHaveLength(1)
      expect(updates('accountDataReady')).toHaveLength(1)
      await done
    }
  )

  it.each([false, true])(
    'finishes partial discovery without blocking manual edits (has relay list: %s)',
    async (hasList) => {
      const metadata = event(kinds.Metadata, 2)
      const replies: Record<string, Reply[]> = {
        [fast]: [{ after: 10, event: metadata }, { after: 20 }]
      }
      if (hasList)
        replies[fast].unshift({ after: 5, event: event(kinds.RelayList, 1, [['r', fast]]) })
      mockRelays(replies)
      const { updates, done } = start()
      await vi.advanceTimersByTimeAsync(21000)
      expect(updates('event').at(-1)?.event).toEqual(metadata)
      expect(updates('readFailed')).toHaveLength(0)
      expect(updates('accountDataReady')).toMatchObject([
        { type: 'accountDataReady', complete: false }
      ])
      const profile = event(kinds.Metadata, 3)
      replies[slow] = [{ after: 10, event: profile }, { after: 20 }]
      vi.mocked(client.subscribe).mockClear()
      await vi.advanceTimersByTimeAsync(30000)
      await done
      expect(updates('reading')).toHaveLength(0)
      expect(updates('event').at(-1)?.event).toEqual(profile)
      expect(updates('accountDataReady').map(({ complete }) => complete)).toEqual([false, true])
      await vi.advanceTimersByTimeAsync(60000)
      expect(vi.mocked(client.subscribe).mock.calls.map(([urls]) => urls)).toEqual([[slow]])
    }
  )

  it('checks a new mailbox found during recovery before enabling automatic writes', async () => {
    const replies: Record<string, Reply[]> = {
      [fast]: [{ after: 10, event: event(kinds.RelayList, 1, [['r', fast]]) }, { after: 20 }]
    }
    mockRelays(replies)
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(21000)
    await done
    replies[slow] = [
      {
        after: 10,
        event: event(kinds.RelayList, 2, [
          ['r', slow],
          ['r', write]
        ])
      },
      { after: 20 }
    ]
    const profile = event(kinds.Metadata, 4)
    replies[write] = [{ after: 100, event: profile }, { after: 200 }]
    await vi.advanceTimersByTimeAsync(29050)
    expect(updates('reading')).toHaveLength(1)
    expect(updates('accountDataReady').map(({ complete }) => complete)).toEqual([false])
    await vi.advanceTimersByTimeAsync(200)
    expect(updates('event').at(-1)?.event).toEqual(profile)
    expect(updates('accountDataReady').map(({ complete }) => complete)).toEqual([false, true])
  })

  it('invalidates ready data on mailbox changes and ignores superseded completions', async () => {
    const other = 'wss://other.example/'
    const profile = event(kinds.Metadata, 5)
    mockRelays({
      [fast]: [{ after: 10, event: event(kinds.RelayList, 1, [['r', fast]]) }, { after: 20 }],
      [slow]: [{ after: 20 }],
      [write]: [{ after: 100, event: event(kinds.Metadata, 6) }, { after: 110 }],
      [other]: [{ after: 150, event: profile }, { after: 200 }]
    })
    const { updates, done } = start()
    await vi.advanceTimersByTimeAsync(100)
    await done
    const { onChange } = updates('relayListReady')[0]
    onChange(
      event(kinds.RelayList, 2, [
        ['r', fast],
        ['r', slow, 'read']
      ])
    )
    expect(updates('reading')).toHaveLength(0)
    onChange(event(kinds.RelayList, 3, [['r', write]]))
    expect(updates('reading')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10)
    onChange(event(kinds.RelayList, 4, [['r', other]]))
    expect(updates('reading')).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(165)
    expect(updates('event').map(({ event }) => event)).toEqual([profile])
    expect(updates('accountDataReady')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(35)
    expect(updates('accountDataReady')).toHaveLength(2)
    expect(updates('readFailed')).toHaveLength(0)
  })

  it('does not unlock a closed mailbox or let an old retry run after logout', async () => {
    mockRelays({ [fast]: [{ after: 5, closed: true }], [slow]: [{ after: 10, closed: true }] })
    const { controller, updates, done } = start()
    await vi.advanceTimersByTimeAsync(100)
    await done
    expect(updates('relayListReady')).toHaveLength(0)
    expect(updates('accountDataReady')).toHaveLength(0)
    controller.abort()
    vi.mocked(client.subscribe).mockClear()
    updates('readFailed')[0].retry()
    expect(client.subscribe).not.toHaveBeenCalled()
  })

  it('closes old subscriptions and ignores an IndexedDB reply already in flight', async () => {
    const profile = event(kinds.Metadata, 3)
    let finishWrite!: (event: Event) => void
    vi.mocked(indexedDb.putReplaceableEvent).mockImplementationOnce(
      () =>
        new Promise<Event>((resolve) => {
          finishWrite = resolve
        })
    )
    const close = mockRelays({ [fast]: [{ after: 100, event: profile }] })
    const { controller, isCurrent, updates, done } = start()
    await vi.advanceTimersByTimeAsync(100)
    isCurrent.mockReturnValue(false)
    controller.abort()
    finishWrite(profile)
    await done
    expect(close.mock.calls).toEqual([[fast], [slow]])
    expect(updates('event')).toEqual([])
    expect(updates('relayListReady')).toHaveLength(0)
    expect(updates('accountDataReady')).toHaveLength(0)
    expect(client.initUserIndexFromFollowings).not.toHaveBeenCalled()
  })
})
