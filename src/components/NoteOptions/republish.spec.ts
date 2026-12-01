// @vitest-environment jsdom

import type { Event } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import NoteOptions from './index'

const state = vi.hoisted(() => ({
  smallScreen: false,
  pubkey: undefined as string | undefined,
  determineTargetRelays: vi.fn(),
  publishEvent: vi.fn()
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { error: string }) =>
      options ? key.replace('{{error}}', options.error) : key
  })
}))
vi.mock('@/PageManager', () => ({ useSecondaryPage: () => ({ push: vi.fn() }) }))
vi.mock('@/providers/ScreenSizeProvider', () => ({
  useScreenSize: () => ({ isSmallScreen: state.smallScreen })
}))
vi.mock('@/providers/NostrProvider', () => ({ useNostr: () => ({ pubkey: state.pubkey }) }))
vi.mock('@/providers/CurrentRelaysProvider', () => ({
  useCurrentRelays: () => ({ relayUrls: [] })
}))
vi.mock('@/providers/FavoriteRelaysProvider', () => ({
  useFavoriteRelays: () => ({ favoriteRelays: [], relaySets: [] })
}))
vi.mock('@/providers/MuteListProvider', () => ({
  useMuteList: () => ({ mutePubkeySet: new Set() })
}))
vi.mock('@/providers/PinListProvider', () => ({
  usePinList: () => ({ pinnedEventHexIdSet: new Set() })
}))
vi.mock('@/providers/BookmarksProvider', () => ({ useBookmarks: () => ({}) }))
vi.mock('@/services/client.service', () => ({ default: state }))
vi.mock('@/services/indexed-db.service', () => ({ default: {} }))
vi.mock('./RawEventDialog', () => ({ default: () => null }))
vi.mock('./ReportDialog', () => ({ default: () => null }))

const note: Event = {
  id: '1'.repeat(64),
  pubkey: '2'.repeat(64),
  sig: '3'.repeat(128),
  kind: 1,
  created_at: 0,
  content: '',
  tags: []
}
const anotherPubkey = '4'.repeat(64)

describe.each([false, true])('republish menu (%s small screen)', (smallScreen) => {
  it.each([
    { account: anotherPubkey, protectedEvent: false, available: true },
    { account: anotherPubkey, protectedEvent: true, available: false },
    { account: note.pubkey, protectedEvent: true, available: true },
    { account: undefined, protectedEvent: false, available: true },
    { account: undefined, protectedEvent: true, available: false },
    { account: anotherPubkey, protectedEvent: false, available: true, noRelays: true },
    {
      account: anotherPubkey,
      protectedEvent: false,
      available: true,
      relayError: 'wss://optimal.example: blocked by relay policy'
    }
  ])('offers optimal relays according to account and protection (%#)', async (testCase) => {
    const { account, protectedEvent, available, noRelays, relayError } = testCase
    const event = { ...note, tags: protectedEvent ? [['-']] : [] }
    const relays = noRelays ? [] : ['wss://optimal.example']
    state.smallScreen = smallScreen
    state.pubkey = account
    state.determineTargetRelays.mockReset().mockResolvedValue(relays)
    state.publishEvent.mockReset().mockResolvedValue(undefined)
    if (relayError) {
      state.publishEvent.mockRejectedValueOnce(new AggregateError([new Error(relayError)]))
    }
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const findItem = (label: string) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          smallScreen ? '[role="dialog"] button' : '[role="menuitem"]'
        )
      ].find((item) => item.textContent?.trim() === label)
    const keyDown = (element: HTMLElement, key: string) => {
      element.focus()
      element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    }

    try {
      await act(() => root.render(createElement(NoteOptions, { event })))
      const trigger = container.querySelector('button')!
      await act(() => {
        if (smallScreen) trigger.click()
        else keyDown(trigger, 'Enter')
      })
      expect(findItem('Copy event ID')).toBeDefined()
      const republish = findItem('Republish to ...')
      if (!available) {
        expect(republish).toBeUndefined()
        expect(state.publishEvent).not.toHaveBeenCalled()
        return
      }

      expect(republish).toBeDefined()
      await act(() => {
        if (smallScreen) republish!.click()
        else keyDown(republish!, 'ArrowRight')
      })
      const optimal = findItem('Optimal relays')
      expect(optimal).toBeDefined()
      await act(() => optimal!.click())
      expect(state.determineTargetRelays).toHaveBeenCalledExactlyOnceWith(event)
      if (noRelays) {
        expect(state.publishEvent).not.toHaveBeenCalled()
        expect(toast.getToasts()).toHaveLength(0)
        return
      }
      expect(state.publishEvent).toHaveBeenCalledExactlyOnceWith(relays, event)
      if (relayError) {
        expect(toast.getToasts()).toContainEqual(
          expect.objectContaining({
            type: 'error',
            title: `Failed to republish to optimal relays: ${relayError}`
          })
        )
      }
    } finally {
      for (const item of toast.getToasts()) toast.dismiss(item.id)
      await act(() => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })
})
