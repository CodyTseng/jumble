// @vitest-environment jsdom

import { ExtendedKind } from '@/constants'
import { matchFilter, type Event, type Filter } from 'nostr-tools'
import { afterEach, expect, it, vi } from 'vitest'
import client from './client.service'

vi.mock('./indexed-db.service', () => ({
  default: { iterateProfileEvents: vi.fn().mockResolvedValue(undefined) }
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

  const options = { keepBoundaryTimestamp: true }
  const onEvents = vi.fn()
  const { closer, timelineKey } = await client.subscribeTimeline(
    [
      { urls: relays, filter: { '#p': [pubkey], kinds: [ExtendedKind.COMMENT], limit: 100 } },
      { urls: relays, filter: { '#P': [pubkey], kinds: [ExtendedKind.COMMENT], limit: 100 } }
    ],
    { onEvents, onNew: vi.fn() },
    options
  )

  try {
    expect(onEvents).toHaveBeenLastCalledWith(events.slice(0, 120), true)

    const secondPage = await client.loadMoreTimeline(timelineKey, 41, 100, options)
    expect(secondPage).toEqual(events.slice(120, 240))
    const pageFilters = subscriptions.mock.calls.slice(2).map(([, filter]) => filter as Filter)
    expect(pageFilters).toHaveLength(2)
    expect(pageFilters).toEqual(
      expect.arrayContaining([expect.objectContaining({ until: 41, limit: 100 })])
    )
    expect(pageFilters.every(({ until, limit }) => until === 41 && limit === 100)).toBe(true)

    // Repeating the same request still returns those events once.
    await expect(client.loadMoreTimeline(timelineKey, 41, 100, options)).resolves.toEqual(
      secondPage
    )
  } finally {
    closer()
  }
})
