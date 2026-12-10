// @vitest-environment jsdom

import { act, createElement } from 'react'
import relayInfoService from '@/services/relay-info.service'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import RelaysFeed from './RelaysFeed'

const feed = vi.hoisted(() => ({ relayUrls: [] as string[] }))
const renderNormalFeed = vi.hoisted(() =>
  vi.fn((_props: { areAlgoRelays: boolean; subRequests: unknown[] }) => null)
)

vi.mock('@/providers/FeedProvider', () => ({ useFeed: () => feed }))
vi.mock('@/components/NormalFeed', () => ({ default: renderNormalFeed }))
vi.mock('@/services/indexed-db.service', () => ({
  default: {
    getRelayInfo: async () => undefined,
    putRelayInfo: async () => {}
  }
}))

const algoSoftware = 'https://github.com/bitvora/algo-relay'
const pending = new Map<string, (response: Response) => void>()
let root: Root

beforeEach(() => {
  renderNormalFeed.mockClear()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => new Promise<Response>((resolve) => pending.set(url, resolve)))
  )
  root = createRoot(document.createElement('div'))
})

afterEach(async () => {
  await act(async () => root.unmount())
  pending.clear()
  vi.unstubAllGlobals()
})

async function selectRelays(...relayUrls: string[]) {
  feed.relayUrls = relayUrls
  await act(async () => root.render(createElement(RelaysFeed)))
  await vi.waitFor(() => {
    for (const url of relayUrls) {
      expect(pending.has(url.replace('wss:', 'https:'))).toBe(true)
    }
  })
}

async function respond(url: string, software: string) {
  await act(async () => {
    pending.get(url.replace('wss:', 'https:'))!(Response.json({ software }))
  })
}

it('starts the chronological feed with every relay while slow metadata is pending', async () => {
  const fast = 'wss://fast.example/'
  const slow = 'wss://slow.example/'
  await selectRelays(fast, slow)
  expect(renderNormalFeed).not.toHaveBeenCalled()

  await respond(fast, 'ordinary')
  expect(renderNormalFeed.mock.lastCall?.[0]).toMatchObject({
    areAlgoRelays: false,
    subRequests: [{ urls: [fast, slow], filter: {} }]
  })

  const renderCount = renderNormalFeed.mock.calls.length
  await respond(slow, algoSoftware)
  expect(renderNormalFeed).toHaveBeenCalledTimes(renderCount)
})

it('waits for every relay to confirm algorithmic ordering', async () => {
  const fast = 'wss://fast-algo.example/'
  const slow = 'wss://slow-algo.example/'
  await selectRelays(fast, slow)
  await respond(fast, algoSoftware)
  expect(renderNormalFeed).not.toHaveBeenCalled()

  await respond(slow, algoSoftware)
  expect(renderNormalFeed.mock.lastCall?.[0]).toMatchObject({ areAlgoRelays: true })
})

it('uses a cached ordinary relay even when the following relay has cold metadata', async () => {
  const cached = 'wss://cached-ordinary.example/'
  const slow = 'wss://cold-slow.example/'
  const request = relayInfoService.getRelayInfo(cached)
  await vi.waitFor(() => expect(pending.has('https://cached-ordinary.example/')).toBe(true))
  await respond(cached, 'ordinary')
  await request

  await selectRelays(cached, slow)
  expect(renderNormalFeed.mock.lastCall?.[0]).toMatchObject({
    areAlgoRelays: false,
    subRequests: [{ urls: [cached, slow], filter: {} }]
  })
  await respond(slow, algoSoftware)
})

it('ignores metadata from a relay feed that the user left', async () => {
  const previous = 'wss://previous.example/'
  const current = 'wss://current.example/'
  await selectRelays(previous)
  await selectRelays(current)
  await respond(previous, 'ordinary')
  expect(renderNormalFeed).not.toHaveBeenCalled()

  await respond(current, algoSoftware)
  expect(renderNormalFeed.mock.lastCall?.[0]).toMatchObject({
    areAlgoRelays: true,
    subRequests: [{ urls: [current], filter: {} }]
  })
})
