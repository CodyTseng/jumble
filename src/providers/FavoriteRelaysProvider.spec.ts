// @vitest-environment jsdom
import { ExtendedKind } from '@/constants'
import client from '@/services/client.service'
import indexedDb from '@/services/indexed-db.service'
import { type Event, kinds } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { FavoriteRelaysProvider, useFavoriteRelays } from './FavoriteRelaysProvider'
import { useNostr } from './NostrProvider'

vi.mock('./NostrProvider', () => ({ useNostr: vi.fn() }))
vi.mock('@/services/client.service', () => ({
  default: { fetchEvents: vi.fn(), getEventHint: vi.fn() }
}))
vi.mock('@/services/indexed-db.service', () => ({
  default: { getReplaceableEvent: vi.fn(async () => undefined), putReplaceableEvent: vi.fn() }
}))
vi.mock('@/services/local-storage.service', () => ({
  default: { getDefaultRelayUrls: () => ['wss://default.example/'] }
}))
vi.mock('@/services/relay-observation.service', () => ({ default: { setProtectedUrls: vi.fn() } }))
vi.mock('@/services/media-upload.service', () => ({ default: {} }))
vi.mock('@/services/custom-emoji.service', () => ({ default: {} }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const pubkey = 'a'.repeat(64)
const write = 'wss://write.example/'
const publish = vi.fn()
const tag = (id: string) => ['a', [kinds.Relaysets, pubkey, id].join(':'), write]
function favorites(...ids: string[]): Event {
  return {
    pubkey,
    id: ids.join(),
    kind: ExtendedKind.FAVORITE_RELAYS,
    created_at: 1,
    tags: ids.map(tag),
    content: 'encrypted',
    sig: ''
  }
}
function group(id: string, name = id): Event {
  return {
    pubkey,
    id,
    kind: kinds.Relaysets,
    created_at: 1,
    tags: [
      ['d', id],
      ['title', name]
    ],
    content: '',
    sig: ''
  }
}

let root: ReturnType<typeof createRoot>
let state: ReturnType<typeof useFavoriteRelays>
function Probe() {
  state = useFavoriteRelays()
  return null
}
function render(event: Event | null, ready: boolean, urls: string[] = []) {
  vi.mocked(useNostr, { partial: true }).mockReturnValue({
    pubkey: event ? pubkey : null,
    favoriteRelaysEvent: event,
    isAccountDataReady: ready,
    relayList: { write: urls, read: [], originalRelays: [] },
    publish,
    updateFavoriteRelaysEvent: vi.fn()
  })
  return act(async () =>
    root.render(createElement(FavoriteRelaysProvider, { children: createElement(Probe) }))
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  root = createRoot(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
})

it('retries with the mailbox and preserves unresolved references when editing favorites', async () => {
  let finish!: (events: Event[]) => void
  vi.mocked(client.fetchEvents).mockImplementation(async (urls) =>
    urls.includes(write)
      ? new Promise<Event[]>((resolve) => {
          finish = resolve
        })
      : []
  )
  const event = favorites('one', 'missing')
  await render(event, false)
  await state.addFavoriteRelays([write])
  expect(publish).not.toHaveBeenCalled()
  await render(event, true, [write])
  expect(state.isLoadingRelaySets).toBe(true)
  await state.deleteRelaySet('one')
  expect(publish).not.toHaveBeenCalled()
  await state.addFavoriteRelays([write])
  expect(publish).toHaveBeenCalledWith(
    expect.objectContaining({
      tags: [['relay', write], tag('one'), tag('missing')],
      content: 'encrypted'
    })
  )
  await act(async () => finish([group('one')]))
  expect(state.isLoadingRelaySets).toBe(false)
  expect(state.relaySets.map((set) => set.id)).toEqual(['one'])
  await state.deleteRelaySet('one')
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ tags: [tag('missing')] }))
})

it('ignores old requests after the selection changes or the user logs out', async () => {
  let finish!: (events: Event[]) => void
  const delayed = () =>
    new Promise<Event[]>((resolve) => {
      finish = resolve
    })
  vi.mocked(client.fetchEvents)
    .mockImplementationOnce(delayed)
    .mockResolvedValueOnce([group('two')])
    .mockImplementationOnce(delayed)
  await render(favorites('one'), false)
  await render(favorites('two'), true)
  await act(async () => finish([group('one')]))
  expect(state.relaySets.map((set) => set.id)).toEqual(['two'])
  await render(favorites('three'), true)
  await render(null, false)
  await act(async () => finish([group('three')]))
  expect(state.relaySets).toEqual([])
  expect(indexedDb.putReplaceableEvent).toHaveBeenCalledExactlyOnceWith(group('two'))
})

it('uses the same timestamp and ID ordering for cached and remote groups', async () => {
  vi.mocked(indexedDb.getReplaceableEvent).mockResolvedValueOnce({
    ...group('one', 'cached'),
    id: 'b'
  })
  vi.mocked(client.fetchEvents).mockResolvedValueOnce([
    { ...group('one', 'preferred'), id: 'a' },
    { ...group('one', 'discarded'), id: 'c' }
  ])
  await render(favorites('one'), true)
  expect(state.relaySets[0].name).toBe('preferred')
})
