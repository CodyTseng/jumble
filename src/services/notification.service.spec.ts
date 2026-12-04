import { ExtendedKind } from '@/constants'
import { getNotificationFilterType } from '@/lib/notification'
import { matchFilters, type Event, type Filter } from 'nostr-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import client from './client.service'
import notificationService from './notification.service'

vi.mock('@/lib/relay', () => ({ getDefaultRelayUrls: () => [] }))

vi.mock('./client.service', () => ({
  default: {
    fetchRelayList: vi.fn(),
    getEventsFromIndexed: vi.fn(),
    subscribeTimeline: vi.fn(),
    loadMoreTimeline: vi.fn()
  }
}))

vi.mock('./stuff-stats.service', () => ({
  default: { updateStuffStatsByEvents: vi.fn() }
}))

vi.mock('./thread.service', () => ({
  default: { addRepliesToThread: vi.fn() }
}))

const account = 'a'.repeat(64)
const other = 'b'.repeat(64)

function comment(id: string, createdAt: number, parent: string, author = other): Event {
  return {
    id: id.repeat(64),
    pubkey: author,
    kind: ExtendedKind.COMMENT,
    created_at: createdAt,
    tags: [
      ['E', 'c'.repeat(64), '', account],
      ['K', '1'],
      ['P', account],
      ['e', (parent === account ? 'c' : 'd').repeat(64), '', parent],
      ['k', parent === account ? '1' : '1111'],
      ['p', parent]
    ],
    content: '',
    sig: ''
  }
}

describe('notification timeline', () => {
  const relay = 'wss://example.com/'
  const direct = comment('1', 40, account)
  const indirect = comment('2', 30, other)
  const own = comment('3', 20, other, account)
  const olderIndirect = comment('4', 10, other)
  const unrelatedKind = { ...comment('5', 50, other), kind: 7 }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(client.fetchRelayList).mockResolvedValue({
      read: [relay],
      write: [],
      originalRelays: []
    })
    vi.mocked(client.getEventsFromIndexed).mockResolvedValue([])
    vi.mocked(client.subscribeTimeline).mockResolvedValue({
      closer: vi.fn(),
      timelineKey: 'notifications'
    })
  })

  afterEach(() => notificationService.stop())

  it('reads both author tags from cache without duplicating direct replies', async () => {
    const cached = [unrelatedKind, direct, indirect, own].map((event) => ({ event, relays: [] }))
    vi.mocked(client.getEventsFromIndexed).mockImplementation(async (filter) =>
      cached
        .filter(({ event }) => matchFilters(Array.isArray(filter) ? filter : [filter], event))
        .map(({ event }) => event)
    )

    await notificationService.start(account)

    expect(client.getEventsFromIndexed).toHaveBeenCalledTimes(1)
    expect(notificationService.getEvents()).toEqual([direct, indirect])
  })

  it('subscribes to both author tags and paginates their shared timeline', async () => {
    let filters: Filter[] = []
    vi.mocked(client.subscribeTimeline).mockImplementationOnce(async (requests, callbacks) => {
      filters = requests.map(({ filter }) => filter)
      const firstPage = [unrelatedKind, direct, own].filter((event) => matchFilters(filters, event))
      callbacks.onEvents(firstPage, true)
      if (matchFilters(filters, indirect)) callbacks.onNew(indirect)
      return { closer: vi.fn(), timelineKey: 'notifications' }
    })
    vi.mocked(client.loadMoreTimeline).mockImplementationOnce(async (_key, until) =>
      [olderIndirect].filter((event) => event.created_at <= until && matchFilters(filters, event))
    )

    await notificationService.start(account)

    expect(notificationService.getEvents()).toEqual([direct, indirect])
    expect(getNotificationFilterType(indirect, account)).toBe('replies')
    await expect(notificationService.loadMore()).resolves.toBe(true)
    expect(client.loadMoreTimeline).toHaveBeenCalledWith('notifications', 19, 100, {
      keepBoundaryTimestamp: true
    })
    expect(notificationService.getEvents()).toEqual([direct, indirect, olderIndirect])
  })
})
