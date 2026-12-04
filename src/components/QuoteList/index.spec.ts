// @vitest-environment jsdom

import { TFeedSubRequest } from '@/types'
import { kinds } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import QuoteList from './index'

const { noteList, read } = vi.hoisted(() => ({
  noteList: vi.fn((_props: { subRequests: TFeedSubRequest[] }) => null),
  read: Array.from({ length: 5 }, (_, index) => `wss://author${index}.example/`)
}))
vi.mock('../NoteList', () => ({ default: noteList }))
vi.mock('@/providers/UserTrustProvider', () => ({
  useUserTrust: () => ({ getMinTrustScore: () => 0 })
}))
vi.mock('@/services/client.service', () => ({
  default: {
    fetchRelayList: async () => ({ read }),
    getSeenEventRelayUrls: () => ['wss://seen.example']
  }
}))
vi.mock('@/services/local-storage.service', () => ({
  default: { getDefaultRelayUrls: () => ['wss://default.example/'] }
}))

it('subscribes to quotes and highlights on the seen-on relay', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const root = createRoot(document.createElement('div'))
  const event = {
    id: 'a'.repeat(64),
    pubkey: 'b'.repeat(64),
    created_at: 1,
    kind: kinds.ShortTextNote,
    content: '',
    tags: [],
    sig: '0'.repeat(128)
  }

  try {
    await act(async () => root.render(createElement(QuoteList, { stuff: event })))
    const { subRequests } = noteList.mock.lastCall![0] as {
      subRequests: TFeedSubRequest[]
    }
    const urls = [...read, 'wss://seen.example/', 'wss://default.example/']
    expect(subRequests).toEqual([
      { urls, filter: expect.objectContaining({ '#q': [event.id] }) },
      { urls, filter: expect.objectContaining({ '#e': [event.id], kinds: [kinds.Highlights] }) }
    ])
  } finally {
    await act(async () => root.unmount())
  }
})
