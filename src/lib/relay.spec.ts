import { describe, expect, it, vi } from 'vitest'

vi.mock('@/services/local-storage.service', () => ({
  default: { getDefaultRelayUrls: () => ['wss://default.example/', 'wss://fallback.example/'] }
}))

import { getInteractionRelayUrls, mergeRelayUrls } from './relay'

describe('mergeRelayUrls', () => {
  it('preserves group priority, removes duplicates, and applies the limit', () => {
    expect(
      mergeRelayUrls(
        5,
        ['wss://author-1.example/', 'wss://shared.example/'],
        ['https://Shared.example', 'wss://default-1.example/', 'wss://default-2.example/'],
        ['wss://seen-1.example/', 'wss://seen-2.example/']
      )
    ).toEqual([
      'wss://author-1.example/',
      'wss://shared.example/',
      'wss://default-1.example/',
      'wss://default-2.example/',
      'wss://seen-1.example/'
    ])
  })

  it('can merge all relay groups without applying a limit', () => {
    expect(
      mergeRelayUrls(
        ['wss://base-1.example/', 'wss://shared.example/'],
        ['wss://shared.example/', 'wss://seen-1.example/', 'wss://seen-2.example/']
      )
    ).toEqual([
      'wss://base-1.example/',
      'wss://shared.example/',
      'wss://seen-1.example/',
      'wss://seen-2.example/'
    ])
  })
})

describe('getInteractionRelayUrls', () => {
  const authorRelays = Array.from({ length: 6 }, (_, index) => `wss://author${index}.example/`)

  it('reserves seen-on slots for distinct relays and fills the rest from defaults', () => {
    expect(
      getInteractionRelayUrls({
        authorReadRelays: authorRelays,
        seenOnRelays: ['wss://AUTHOR0.example', 'ftp://example.com/', '', 'wss://seen.example/'],
        isProtected: false
      })
    ).toEqual([
      ...authorRelays.slice(0, 5),
      'wss://seen.example/',
      'wss://default.example/',
      'wss://fallback.example/'
    ])
  })

  it('keeps an explicit root hint beyond the ordinary interaction cap', () => {
    const seenOnRelays = Array.from({ length: 5 }, (_, index) => `wss://seen${index}.example/`)
    expect(
      getInteractionRelayUrls({
        authorReadRelays: authorRelays,
        seenOnRelays,
        isProtected: false,
        rootRelayUrls: ['wss://root.example/']
      })
    ).toEqual([...authorRelays.slice(0, 5), ...seenOnRelays.slice(0, 3), 'wss://root.example/'])
  })

  it('keeps the existing protected relay selection without adding fallback targets', () => {
    const seenOnRelays = Array.from({ length: 5 }, (_, index) => `wss://seen${index}.example/`)
    expect(
      getInteractionRelayUrls({
        authorReadRelays: [...authorRelays.slice(0, 4), 'wss://author0.example', authorRelays[4]],
        seenOnRelays,
        isProtected: true,
        rootRelayUrls: ['wss://root.example/']
      })
    ).toEqual([...authorRelays.slice(0, 4), ...seenOnRelays, 'wss://root.example/'])
  })
})
