// @vitest-environment jsdom

import { ExtendedKind } from '@/constants'
import { matchFilter, nip19, type Event, type Filter } from 'nostr-tools'
import { afterEach, expect, it, vi } from 'vitest'
import client from './client.service'

vi.mock('./indexed-db.service', () => ({
  default: {
    getEventById: vi.fn().mockResolvedValue(undefined),
    iterateProfileEvents: vi.fn().mockResolvedValue(undefined),
    putEvents: vi.fn()
  }
}))

vi.mock('./relay-observation.service', () => ({
  default: { record: vi.fn() }
}))

afterEach(() => vi.restoreAllMocks())

it('completes a partially cached second before advancing a merged notification timeline', async () => {
  const pubkey = 'a'.repeat(64)
  const relays = ['wss://example.com/']
  const authorTags = ['p', 'P']
  const events = [42, 41, 40].flatMap((created_at) =>
    Array.from({ length: created_at === 40 ? 2 : 120 }, (_, index): Event => ({
      id: (created_at * 1000 + index).toString(16).padStart(64, '0'),
      pubkey: 'b'.repeat(64),
      created_at,
      kind: ExtendedKind.COMMENT,
      tags: [[authorTags[index % 2], pubkey]],
      content: '',
      sig: ''
    }))
  )

  const subscriptions = vi
    .spyOn(client, 'subscribe')
    .mockImplementation((_urls, filters, handlers) => {
      for (const filter of Array.isArray(filters) ? filters : [filters]) {
        for (const event of events
          .filter((event) => matchFilter(filter, event))
          .slice(0, filter.limit)) {
          handlers.onevent?.(event)
        }
      }
      queueMicrotask(() => handlers.oneose?.(true))
      return { close: vi.fn() }
    })

  const onEvents = vi.fn()
  const { closer, timelineKey } = await client.subscribeTimeline(
    [
      { urls: relays, filter: { '#p': [pubkey], kinds: [ExtendedKind.COMMENT], limit: 100 } },
      { urls: relays, filter: { '#P': [pubkey], kinds: [ExtendedKind.COMMENT], limit: 100 } }
    ],
    { onEvents, onNew: vi.fn() }
  )

  try {
    expect(onEvents).toHaveBeenLastCalledWith(events.slice(0, 120), true)

    const secondPage = await client.loadMoreTimeline(timelineKey, 41, 100)
    expect(secondPage).toEqual(events.slice(120, 240))
    const pageFilters = subscriptions.mock.calls.slice(2).map(([, filter]) => filter as Filter)
    expect(pageFilters).toHaveLength(2)
    expect(pageFilters).toEqual(
      expect.arrayContaining([expect.objectContaining({ until: 41, limit: 100 })])
    )
    expect(pageFilters.every(({ until, limit }) => until === 41 && limit === 100)).toBe(true)

    await expect(client.loadMoreTimeline(timelineKey, 40, 100)).resolves.toEqual(events.slice(240))

    // Repeating the same request still returns those events once.
    await expect(client.loadMoreTimeline(timelineKey, 41, 100)).resolves.toEqual(secondPage)
  } finally {
    closer()
  }
})

it.each([true, false])(
  'uses the subscription ordering to handle the page boundary (sort: %s)',
  async (needSort) => {
    const [oldest, boundaryFirst, newest, boundarySecond] = [29, 30, 31, 30].map(
      (created_at, index): Event => ({
        id: String(index + 1).repeat(64),
        pubkey: 'c'.repeat(64),
        created_at,
        kind: 1,
        tags: [],
        content: '',
        sig: ''
      })
    )
    const relayOrder = [oldest, boundaryFirst, newest, boundarySecond]
    vi.spyOn(client, 'subscribe').mockImplementation((_urls, _filter, handlers) => {
      relayOrder.forEach((event) => handlers.onevent?.(event))
      queueMicrotask(() => handlers.oneose?.(true))
      return { close: vi.fn() }
    })
    const onEvents = vi.fn()
    const { closer } = await client.subscribeTimeline(
      [{ urls: ['wss://feed.example/'], filter: { kinds: [1], limit: 2 } }],
      { onEvents, onNew: vi.fn() },
      { needSort }
    )
    try {
      expect(onEvents).toHaveBeenLastCalledWith(
        needSort ? [newest, boundaryFirst, boundarySecond] : relayOrder,
        true
      )
    } finally {
      closer()
    }
  }
)

it('retries a missing notification target and keeps the event once found', async () => {
  const target: Event = {
    id: 'a'.repeat(64),
    pubkey: 'b'.repeat(64),
    kind: 1,
    created_at: 10,
    tags: [],
    content: 'Target',
    sig: ''
  }
  const owner = client as unknown as { _fetchEvent: (id: string) => Promise<Event | undefined> }
  const fetch = vi
    .spyOn(owner, '_fetchEvent')
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue(target)
  const id = nip19.neventEncode({ id: target.id })

  await expect(client.fetchEvent(id)).resolves.toBeUndefined()
  await expect(client.fetchEvent(id)).resolves.toEqual(target)
  await expect(client.fetchEvent(id)).resolves.toEqual(target)
  expect(fetch).toHaveBeenCalledTimes(2)
})
