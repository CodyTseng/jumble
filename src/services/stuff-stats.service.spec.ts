import { Event, Filter, kinds, matchFilters } from 'nostr-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import stuffStats from './stuff-stats.service'

const mocks = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  getSeenEventRelayUrls: vi.fn((): string[] => [])
}))
const authorRelay = 'wss://author.example/'
const seenRelay = 'wss://seen.example/'
vi.mock('@/services/client.service', () => ({
  default: {
    fetchEvents: mocks.fetchEvents,
    fetchProfile: async () => ({}),
    fetchRelayList: async () => ({ read: ['wss://author.example'] }),
    getSeenEventRelayUrls: mocks.getSeenEventRelayUrls,
    getEventHints: () => []
  }
}))
vi.mock('@/services/local-storage.service', () => ({
  default: { getDefaultRelayUrls: () => ['wss://author.example/'] }
}))
vi.mock('@/services/lightning.service', () => ({ default: {} }))
vi.mock('@/lib/draft-event', () => ({}))

function makeEvent(id: string, props: Partial<Event> = {}): Event {
  return {
    id: id.repeat(64),
    pubkey: 'f'.repeat(64),
    kind: kinds.ShortTextNote,
    created_at: 1,
    tags: [],
    content: '',
    sig: '0'.repeat(128),
    ...props
  }
}

describe('fetchStuffStats relay history', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
  })

  afterEach(() => vi.useRealTimers())

  it('backfills older interactions on a new relay and retries its history after a timeout', async () => {
    const note = makeEvent('a')
    const reaction = makeEvent('b', {
      kind: kinds.Reaction,
      tags: [['e', note.id]],
      created_at: 50,
      content: '+'
    })
    let seenRelayResponds = false
    mocks.fetchEvents.mockImplementation(
      async (
        urls: string[],
        filters: Filter[],
        {
          onevent,
          onReadComplete
        }: { onevent: (event: Event) => void; onReadComplete?: (url: string) => void }
      ) => {
        for (const url of urls) {
          if (url === seenRelay) {
            if (!seenRelayResponds) continue
            if (matchFilters(filters, reaction)) onevent(reaction)
          }
          onReadComplete?.(url)
        }
      }
    )

    await stuffStats.fetchStuffStats(note)
    mocks.getSeenEventRelayUrls.mockReturnValue(['wss://seen.example', 'wss://author.example/'])
    vi.setSystemTime(110_000)
    await stuffStats.fetchStuffStats(note)
    expect(stuffStats.getStuffStats(note.id)?.likes).toBeUndefined()
    const callFor = (relay: string) =>
      mocks.fetchEvents.mock.calls.find(([urls]) => urls.includes(relay))
    expect(callFor(seenRelay)?.[1].every((filter: Filter) => filter.since === undefined)).toBe(true)

    seenRelayResponds = true
    mocks.fetchEvents.mockClear()
    vi.setSystemTime(120_000)
    await stuffStats.fetchStuffStats(note)
    expect(callFor(authorRelay)?.[1].every((filter: Filter) => filter.since === 110)).toBe(true)
    expect(callFor(seenRelay)?.[1].every((filter: Filter) => filter.since === undefined)).toBe(true)
    expect(stuffStats.getStuffStats(note.id)?.likes).toEqual([
      expect.objectContaining({ id: reaction.id })
    ])

    mocks.fetchEvents.mockClear()
    vi.setSystemTime(130_000)
    await stuffStats.fetchStuffStats(note)
    expect(mocks.fetchEvents).toHaveBeenCalledTimes(1)
    expect(callFor(seenRelay)?.[1].every((filter: Filter) => filter.since === 120)).toBe(true)
  })

  it('keeps a new relay’s cursor when an earlier fetch finishes later', async () => {
    const note = makeEvent('d')
    let finishOlderRead!: () => void
    const olderRead = new Promise<void>((resolve) => {
      finishOlderRead = resolve
    })
    mocks.fetchEvents
      .mockImplementationOnce(async (_urls, _filters, { onReadComplete }) => {
        await olderRead
        onReadComplete(authorRelay)
      })
      .mockImplementation(async (urls, _filters, { onReadComplete }) => {
        urls.forEach(onReadComplete)
      })

    const firstFetch = stuffStats.fetchStuffStats(note)
    await vi.waitFor(() => expect(mocks.fetchEvents).toHaveBeenCalledTimes(1))
    mocks.getSeenEventRelayUrls.mockReturnValue([seenRelay])
    vi.setSystemTime(110_000)
    await stuffStats.fetchStuffStats(note)

    finishOlderRead()
    await firstFetch
    mocks.fetchEvents.mockClear()
    vi.setSystemTime(120_000)
    await stuffStats.fetchStuffStats(note)

    expect(mocks.fetchEvents).toHaveBeenCalledTimes(1)
    const [urls, filters] = mocks.fetchEvents.mock.lastCall!
    expect(urls).toEqual([authorRelay, seenRelay])
    expect(filters.every((filter: Filter) => filter.since === 110)).toBe(true)
  })

  it('shares the same pending read and retries after it fails', async () => {
    const note = makeEvent('e')
    const pubkey = 'b'.repeat(64)
    mocks.fetchEvents.mockRejectedValueOnce(new Error('relay failed'))
    const first = stuffStats.fetchStuffStats(note, pubkey)
    expect(stuffStats.fetchStuffStats({ ...note }, pubkey)).toBe(first)
    await expect(first).rejects.toThrow('relay failed')
    expect(mocks.fetchEvents).toHaveBeenCalledOnce()

    mocks.fetchEvents.mockResolvedValueOnce([])
    await stuffStats.fetchStuffStats(note, pubkey)
    expect(mocks.fetchEvents).toHaveBeenCalledTimes(2)
  })

  it('fetches a different account’s historical interactions with its new filters', async () => {
    const note = makeEvent('c')
    const pubkey = 'b'.repeat(64)
    mocks.fetchEvents.mockImplementation(async (_urls, _filters, { onReadComplete }) => {
      onReadComplete?.(authorRelay)
    })
    await stuffStats.fetchStuffStats(note)
    mocks.fetchEvents.mockClear()
    vi.setSystemTime(110_000)
    await stuffStats.fetchStuffStats(note, pubkey)

    const [, filters] = mocks.fetchEvents.mock.lastCall!
    expect(filters).toContainEqual(expect.objectContaining({ authors: [pubkey] }))
    expect(filters.every((filter: Filter) => filter.since === undefined)).toBe(true)
  })
})
