import { Event, Filter, kinds, matchFilters } from 'nostr-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import stuffStats from './stuff-stats.service'

const mocks = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  fetchProfile: vi.fn(async (): Promise<{ lightningAddress?: string }> => ({})),
  validateZapReceipt: vi.fn(async () => true),
  getSeenEventRelayUrls: vi.fn((): string[] => [])
}))
const authorRelay = 'wss://author.example/'
const seenRelay = 'wss://seen.example/'
vi.mock('@/services/client.service', () => ({
  default: {
    fetchEvents: mocks.fetchEvents,
    fetchProfile: mocks.fetchProfile,
    fetchRelayList: async () => ({ read: ['wss://author.example'] }),
    getSeenEventRelayUrls: mocks.getSeenEventRelayUrls,
    getEventHints: () => []
  }
}))
vi.mock('@/services/local-storage.service', () => ({
  default: { getDefaultRelayUrls: () => ['wss://author.example/'] }
}))
vi.mock('@/services/lightning.service', () => ({
  default: { validateZapReceipt: mocks.validateZapReceipt }
}))
vi.mock('@/lib/lightning-invoice', () => ({ getAmountFromInvoice: () => 521 }))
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

describe('zap attribution', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.fetchProfile.mockResolvedValue({ lightningAddress: 'author@example.com' })
  })

  function serveZap(zap: Event) {
    mocks.fetchEvents.mockImplementation(async (_, filters, { onevent }) => {
      if (matchFilters(filters, zap)) onevent(zap)
    })
  }

  function receipt(...targetTags: string[][]) {
    return makeEvent('9', {
      kind: kinds.Zap,
      tags: [['p', 'f'.repeat(64)], ['P', 'b'.repeat(64)], ['bolt11', 'invoice'], ...targetTags]
    })
  }

  it('finds a previous version’s zap by coordinate and counts it once across reads and notifications', async () => {
    const article = makeEvent('1', {
      kind: kinds.LongFormArticle,
      tags: [['d', 'the-house-style']]
    })
    const key = `30023:${article.pubkey}:the-house-style`
    const oldId = '2'.repeat(64)
    const zap = receipt(['e', oldId], ['a', key])
    serveZap(zap)

    await stuffStats.fetchStuffStats(article)
    expect(stuffStats.getStuffStats(key)?.zaps).toMatchObject([{ amount: 521 }])
    stuffStats.updateStuffStatsByEvents([zap])
    await Promise.resolve()
    expect(stuffStats.getStuffStats(key)?.zaps).toHaveLength(1)
    expect(stuffStats.getStuffStats(oldId)?.zaps).toBeUndefined()
  })

  it('resolves an e-only receipt for the article version being fetched', async () => {
    const article = makeEvent('3', { kind: kinds.LongFormArticle, tags: [['d', 'legacy']] })
    const zap = receipt(['e', article.id])
    serveZap(zap)

    await stuffStats.fetchStuffStats(article)
    expect(stuffStats.getStuffStats(`30023:${article.pubkey}:legacy`)?.zaps).toHaveLength(1)
  })

  it('does not infer a coordinate from a different version for an e-only receipt', async () => {
    const article = makeEvent('5', { kind: kinds.LongFormArticle, tags: [['d', 'other']] })
    const oldId = '6'.repeat(64)
    stuffStats.updateStuffStatsByEvents([receipt(['e', oldId])], article)
    await Promise.resolve()

    expect(stuffStats.getStuffStats(oldId)?.zaps).toHaveLength(1)
    expect(stuffStats.getStuffStats(`30023:${article.pubkey}:other`)?.zaps).toBeUndefined()
  })

  it('handles coordinate-only and ordinary note receipts while rejecting invalid ones', async () => {
    const key = `30023:${'f'.repeat(64)}:article`
    const noteId = '4'.repeat(64)
    mocks.validateZapReceipt.mockResolvedValueOnce(false)
    stuffStats.updateStuffStatsByEvents([receipt(['a', key])])
    await Promise.resolve()
    expect(stuffStats.getStuffStats(key)?.zaps).toBeUndefined()

    stuffStats.updateStuffStatsByEvents([receipt(['a', key]), receipt(['e', noteId])])
    await Promise.resolve()
    expect(stuffStats.getStuffStats(key)?.zaps).toHaveLength(1)
    expect(stuffStats.getStuffStats(noteId)?.zaps).toHaveLength(1)
  })
})
