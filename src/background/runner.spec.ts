import { ExtendedKind } from '@/constants'
import { getEventKey } from '@/lib/event-core'
import { finalizeEvent, kinds, matchFilters, type Filter, type NostrEvent } from 'nostr-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BackgroundNotificationRunner,
  type BackgroundNotificationConfig,
  type BackgroundPorts
} from './runner'

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static urls: string[] = []
  static events: NostrEvent[] = []
  static requests: Filter[][] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  constructor(url: string) {
    FakeWebSocket.urls.push(url)
    queueMicrotask(() => {
      this.readyState = 1
      this.onopen?.()
    })
  }
  send(message: string) {
    if (!message.startsWith('["REQ"')) return
    const [, id, ...filters] = JSON.parse(message)
    FakeWebSocket.requests.push(filters)
    queueMicrotask(() => {
      for (const event of FakeWebSocket.events) {
        if (matchFilters(filters, event)) {
          this.onmessage?.({ data: JSON.stringify(['EVENT', id, event]) })
        }
      }
      this.onmessage?.({ data: JSON.stringify(['EOSE', id]) })
    })
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
}

afterEach(() => {
  FakeWebSocket.events = []
  FakeWebSocket.requests = []
  vi.useRealTimers()
})

describe('background local relay permissions', () => {
  it.each([
    [['wss://LOCALHOST:7447'], ['wss://localhost:7447/', 'wss://public.example/']],
    [[], ['wss://public.example/']],
    [undefined, ['wss://public.example/']]
  ])('allows only configured local relays (%j)', async (configuredRelayUrls, expected) => {
    vi.useFakeTimers()
    FakeWebSocket.urls = []
    const config: BackgroundNotificationConfig = {
      pubkey: 'a'.repeat(64),
      relays: ['wss://localhost:7447/', 'wss://192.168.1.1/', 'wss://public.example/'],
      configuredRelayUrls,
      enabledAt: 0,
      filters: [],
      descriptions: {},
      muted: [],
      trusted: [],
      minTrustScore: 0,
      hideMutedMentions: false,
      zapIssuer: ''
    }
    const ports: BackgroundPorts = {
      websocket: FakeWebSocket as unknown as typeof WebSocket,
      fetchJson: vi.fn(),
      saveCursor: vi.fn(),
      notify: vi.fn(),
      isForeground: () => false,
      isOnline: () => true,
      status: vi.fn(),
      error: vi.fn()
    }
    const runner = new BackgroundNotificationRunner(config, ports)
    try {
      await runner.start()
      for (let i = 0; i < 20; i++) await Promise.resolve()
      expect(FakeWebSocket.urls).toEqual(expected)
    } finally {
      runner.stop()
    }
  })
})

it('records a muted article reaction without fetching its target', async () => {
  const created_at = Math.floor(Date.now() / 1000)
  const article = finalizeEvent(
    { kind: kinds.LongFormArticle, created_at, tags: [['d', 'article']], content: 'New revision' },
    new Uint8Array(32).fill(8)
  )
  const reaction = finalizeEvent(
    {
      kind: kinds.Reaction,
      created_at,
      tags: [
        ['e', article.id],
        ['a', getEventKey(article)],
        ['p', article.pubkey],
        ['k', `${article.kind}`]
      ],
      content: '+'
    },
    new Uint8Array(32).fill(9)
  )
  FakeWebSocket.events = [reaction]
  const ports: BackgroundPorts = {
    websocket: FakeWebSocket as unknown as typeof WebSocket,
    fetchJson: vi.fn(),
    saveCursor: vi.fn(),
    notify: vi.fn(),
    isForeground: () => false,
    isOnline: () => true,
    status: vi.fn(),
    error: vi.fn()
  }
  const runner = new BackgroundNotificationRunner(
    {
      pubkey: article.pubkey,
      relays: ['wss://public.example/'],
      enabledAt: created_at,
      filters: ['likes'],
      descriptions: {},
      muted: [],
      mutedNoteKeys: [getEventKey(article)],
      trusted: [],
      minTrustScore: 0,
      hideMutedMentions: false,
      zapIssuer: ''
    },
    ports
  )
  try {
    await runner.start()
    await vi.waitFor(() =>
      expect(ports.saveCursor).toHaveBeenCalledWith({ pubkey: article.pubkey, ids: [reaction.id] })
    )
    expect(ports.notify).not.toHaveBeenCalled()
    expect(FakeWebSocket.requests).toHaveLength(1)
    expect(FakeWebSocket.requests[0][0]).not.toHaveProperty('ids')
    expect(ports.error).not.toHaveBeenCalled()
  } finally {
    runner.stop()
  }
})

it.each([false, true, undefined])(
  'shares the NIP-22 notification scope with the list (hide indirect: %s)',
  async (hideIndirect) => {
    const created_at = Math.floor(Date.now() / 1000)
    const account = finalizeEvent(
      { kind: 1, created_at, tags: [], content: 'Root note' },
      new Uint8Array(32).fill(8)
    )
    const otherKey = new Uint8Array(32).fill(9)
    const makeReply = (parent: string, kind = ExtendedKind.COMMENT) =>
      finalizeEvent(
        {
          kind,
          created_at,
          tags: [
            ['P', account.pubkey],
            ['E', account.id],
            ['p', parent],
            ['e', account.id]
          ],
          content: 'Reply'
        },
        otherKey
      )
    const direct = makeReply(account.pubkey)
    const indirect = makeReply(direct.pubkey)
    const unrelated = makeReply(direct.pubkey, kinds.ShortTextNote)
    FakeWebSocket.events = [direct, indirect, unrelated, direct]
    const ports: BackgroundPorts = {
      websocket: FakeWebSocket as unknown as typeof WebSocket,
      fetchJson: vi.fn(),
      saveCursor: vi.fn(),
      notify: vi.fn(),
      isForeground: () => false,
      isOnline: () => true,
      status: vi.fn(),
      error: vi.fn()
    }
    const runner = new BackgroundNotificationRunner(
      {
        pubkey: account.pubkey,
        relays: ['wss://public.example/'],
        enabledAt: created_at,
        filters: ['replies'],
        descriptions: { replies: 'replied to your note' },
        ...(hideIndirect !== undefined && { indirectReplyDescription: 'replied', hideIndirect }),
        muted: [],
        trusted: [],
        minTrustScore: 0,
        hideMutedMentions: false,
        zapIssuer: ''
      },
      ports
    )
    try {
      await runner.start()
      await vi.waitFor(() =>
        expect(ports.notify).toHaveBeenCalledWith(direct.id, 'replied to your note')
      )
      if (!hideIndirect) {
        const description = hideIndirect === undefined ? 'Jumble' : 'replied'
        await vi.waitFor(() => expect(ports.notify).toHaveBeenCalledWith(indirect.id, description))
      }
      expect(ports.notify).toHaveBeenCalledTimes(hideIndirect ? 1 : 2)
      expect(FakeWebSocket.requests[0]).toContainEqual(
        expect.objectContaining({ '#P': [account.pubkey], kinds: [ExtendedKind.COMMENT] })
      )
      expect(ports.error).not.toHaveBeenCalled()
    } finally {
      runner.stop()
    }
  }
)

it('looks up reply and reaction targets before showing direct-only notifications', async () => {
  const created_at = Math.floor(Date.now() / 1000)
  const own = finalizeEvent(
    { kind: kinds.ShortTextNote, created_at, tags: [], content: 'My note' },
    new Uint8Array(32).fill(8)
  )
  const otherKey = new Uint8Array(32).fill(9)
  const other = finalizeEvent(
    { kind: kinds.ShortTextNote, created_at, tags: [], content: 'Other note' },
    otherKey
  )
  function interaction(kind: number, target: NostrEvent) {
    return finalizeEvent(
      {
        kind,
        created_at,
        tags: [
          ['e', target.id, '', kind === kinds.ShortTextNote ? 'reply' : ''],
          ['p', own.pubkey]
        ],
        content: kind === kinds.Reaction ? '+' : 'Reply'
      },
      otherKey
    )
  }
  const directReply = interaction(kinds.ShortTextNote, own)
  const indirectReply = interaction(kinds.ShortTextNote, other)
  const directReaction = interaction(kinds.Reaction, own)
  const indirectReaction = interaction(kinds.Reaction, other)
  FakeWebSocket.events = [directReply, indirectReply, directReaction, indirectReaction, own, other]
  const ports: BackgroundPorts = {
    websocket: FakeWebSocket as unknown as typeof WebSocket,
    fetchJson: vi.fn(),
    saveCursor: vi.fn(),
    notify: vi.fn(),
    isForeground: () => false,
    isOnline: () => true,
    status: vi.fn(),
    error: vi.fn()
  }
  const runner = new BackgroundNotificationRunner(
    {
      pubkey: own.pubkey,
      relays: ['wss://public.example/'],
      enabledAt: created_at,
      filters: ['likes', 'replies'],
      descriptions: {},
      hideIndirect: true,
      muted: [],
      trusted: [],
      minTrustScore: 0,
      hideMutedMentions: false,
      zapIssuer: ''
    },
    ports
  )
  try {
    await runner.start()
    await vi.waitFor(() =>
      expect(
        vi
          .mocked(ports.notify)
          .mock.calls.map(([id]) => id)
          .sort()
      ).toEqual([directReply.id, directReaction.id].sort())
    )
    expect(FakeWebSocket.requests.flat().filter(({ ids }) => ids)).toEqual(
      expect.arrayContaining([
        { ids: [own.id], limit: 1 },
        { ids: [other.id], limit: 1 }
      ])
    )
    expect(ports.error).not.toHaveBeenCalled()
  } finally {
    runner.stop()
  }
})
