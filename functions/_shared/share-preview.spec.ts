import { finalizeEvent, kinds, nip19, type Event, type Filter, matchFilters } from 'nostr-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findMetadata, shareFilter } from './metadata'
import { sharePreview } from './share-preview'

const secret = new Uint8Array(32).fill(1)
function signedEvent(kind: number, content: string, tags: string[][] = [], created_at = 1) {
  return finalizeEvent({ kind, created_at, content, tags }, secret)
}

const note = signedEvent(
  kinds.ShortTextNote,
  'Hello & welcome!\nhttps://images.example.org/sky.png'
)
const profile = signedEvent(kinds.Metadata, '{"display_name":"Alice","about":"Hello from Nostr"}')

function serveEvents(
  events: Event[],
  {
    end = () => 'EOSE',
    raw = [] as Event[]
  }: { end?: (url: string, filters: Filter[]) => string | undefined; raw?: Event[] } = {}
) {
  const fetch = vi.fn(async (url: string, _options: RequestInit) => {
    const socket = new EventTarget()
    return {
      status: 101,
      webSocket: Object.assign(socket, {
        readyState: WebSocket.OPEN,
        accept() {},
        close() {},
        send(request: string) {
          const [type, subscription, ...filters] = JSON.parse(request) as [
            string,
            string,
            ...Filter[]
          ]
          if (type !== 'REQ') return
          const messages = [...events.filter((event) => matchFilters(filters, event)), ...raw].map(
            (event) => ['EVENT', subscription, event]
          )
          const last = end(url, filters)
          if (last) messages.push([last, subscription])
          for (const message of messages) {
            socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
          }
        }
      })
    }
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Jumble share previews', () => {
  it('uses the original copy-link identifiers and queries only known public relays', async () => {
    const fetch = serveEvents([note, profile])
    const link = nip19.neventEncode({ id: note.id, relays: ['wss://other.example.org/'] })
    await expect(findMetadata('note', shareFilter('note', link)!)).resolves.toEqual({
      title: 'Alice on Jumble',
      description: 'Hello & welcome!',
      image: 'https://images.example.org/sky.png'
    })
    const publicRelays = new Set(['https://relay.primal.net/', 'https://nos.lol/'])
    expect(fetch.mock.calls).toHaveLength(2)
    for (const [url, options] of fetch.mock.calls) {
      expect(publicRelays.has(url)).toBe(true)
      expect(options.redirect).toBe('manual')
      expect(options.headers).toEqual({ Upgrade: 'websocket' })
    }
  })

  it('uses the most recent signed profile and excludes unsuitable image URLs', async () => {
    const updated = signedEvent(
      kinds.Metadata,
      '{"name":"New name","picture":"https://127.0.0.1/photo.png"}',
      [],
      2
    )
    serveEvents([profile, updated])
    const link = nip19.npubEncode(profile.pubkey)
    await expect(findMetadata('profile', shareFilter('profile', link)!)).resolves.toEqual({
      title: 'New name',
      description: undefined,
      image: undefined
    })
  })

  it.each([[['content-warning']], [['t', 'NSFW']], [['-']], [['expiration', '2']]])(
    'falls back for hidden events with tag %j',
    async (tag) => {
      const hidden = signedEvent(kinds.ShortTextNote, 'Hidden content', [tag])
      const fetch = serveEvents([hidden])
      await expect(findMetadata('note', shareFilter('note', hidden.id)!)).resolves.toBeUndefined()
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  )

  it('rejects forged and unrelated events even when a relay sends them', async () => {
    const forged = { ...note, content: 'Tampered preview' }
    serveEvents([], { raw: [forged, profile] })
    await expect(findMetadata('note', shareFilter('note', note.id)!)).resolves.toBeUndefined()
  })

  it('respects author deletion of a note', async () => {
    const deletion = signedEvent(kinds.EventDeletion, '', [['e', note.id]])
    serveEvents([note, deletion])
    await expect(findMetadata('note', shareFilter('note', note.id)!)).resolves.toBeUndefined()
  })

  it('ignores partial primary results and falls back when the deletion check is incomplete', async () => {
    serveEvents([note], { end: (url) => (url.includes('primal') ? 'CLOSED' : 'EOSE') })
    await expect(findMetadata('note', shareFilter('note', note.id)!)).resolves.toBeUndefined()
    serveEvents([note], {
      end: (url, filters) =>
        url.includes('primal') && filters.some(({ kinds: filterKinds }) => filterKinds?.includes(5))
          ? 'CLOSED'
          : 'EOSE'
    })
    await expect(findMetadata('note', shareFilter('note', note.id)!)).resolves.toBeUndefined()
  })

  it.each(['e', 'a'])(
    'hides deleted profiles and omits their name from note cards (%s)',
    async (tag) => {
      const target = tag === 'e' ? profile.id : `0:${profile.pubkey}:`
      serveEvents([note, profile, signedEvent(kinds.EventDeletion, '', [[tag, target]])])
      await expect(
        findMetadata('profile', shareFilter('profile', profile.pubkey)!)
      ).resolves.toBeUndefined()
      await expect(findMetadata('note', shareFilter('note', note.id)!)).resolves.toMatchObject({
        title: 'Note on Jumble',
        description: 'Hello & welcome!'
      })
    }
  )

  it('resolves articles by address and respects a deletion for that revision', async () => {
    const article = signedEvent(
      kinds.LongFormArticle,
      'Body',
      [
        ['d', 'post'],
        ['title', 'Story']
      ],
      5
    )
    const pointer = nip19.naddrEncode({
      identifier: 'post',
      kind: article.kind,
      pubkey: article.pubkey
    })
    const filter = shareFilter('note', pointer)!
    const address = `${article.kind}:${article.pubkey}:post`
    serveEvents([article, signedEvent(kinds.EventDeletion, '', [['a', address]], 4)])
    await expect(findMetadata('note', filter)).resolves.toMatchObject({ title: 'Story' })
    serveEvents([article, signedEvent(kinds.EventDeletion, '', [['a', address]], 5)])
    await expect(findMetadata('note', filter)).resolves.toBeUndefined()
  })

  it('uses the generic card when relays do not finish before the deadline', async () => {
    vi.useFakeTimers()
    serveEvents([note], { end: () => undefined })
    const preview = findMetadata('note', shareFilter('note', note.id)!)
    await vi.advanceTimersByTimeAsync(2500)
    await expect(preview).resolves.toBeUndefined()
  })

  it.each([
    ['jumble.social', 'Mozilla/5.0', note.id],
    ['example.org', 'Discordbot', note.id],
    ['jumble.social', 'Slackbot-LinkExpanding', 'invalid']
  ])('passes through %s with %s and id %s without a relay lookup', async (host, agent, id) => {
    const fetch = serveEvents([note])
    const page = new Response('Site card', { headers: { 'content-type': 'text/html' } })
    const result = await sharePreview('note')({
      request: new Request(`https://${host}/notes/${id}`, { headers: { 'user-agent': agent } }),
      params: { id },
      next: async () => page
    })
    expect(result).toBe(page)
    expect(fetch).not.toHaveBeenCalled()
  })
})
