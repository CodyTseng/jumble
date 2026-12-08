// @vitest-environment jsdom

import type { TPostTargetItem } from '@/types'
import { act, createElement, useState } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PostRelaySelector from './PostRelaySelector'

const relay = 'wss://one.example/'
const otherRelay = 'wss://two.example/'
const options = vi.hoisted(() => ({
  small: false,
  favorites: [] as string[],
  sets: [] as { id: string; name: string; relayUrls: string[] }[]
}))

vi.mock('@/providers/CurrentRelaysProvider', () => ({
  useCurrentRelays: () => ({ relayUrls: [] })
}))
vi.mock('@/providers/FavoriteRelaysProvider', () => ({
  useFavoriteRelays: () => ({ relaySets: options.sets, favoriteRelays: options.favorites })
}))
vi.mock('@/providers/ScreenSizeProvider', () => ({
  useScreenSize: () => ({ isSmallScreen: options.small })
}))
vi.mock('@/lib/event', () => ({ isProtectedEvent: () => false }))
vi.mock('@/services/client.service', () => ({ default: {} }))
vi.mock('../RelayIcon', () => ({ default: () => null }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { count: number }) => key.replace('{{count}}', String(values?.count))
  })
}))
vi.mock('@/components/ui/modal', () => ({
  Modal: ({ children, open }: { children: React.ReactNode; open: boolean }) => open && children,
  ModalContent: ({ children }: { children: React.ReactNode }) =>
    createElement('div', { 'data-relay-drawer': true }, children)
}))

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  options.favorites = []
  options.sets = []
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function Selector({
  openFrom,
  initialItems
}: {
  openFrom?: string[]
  initialItems?: TPostTargetItem[]
}) {
  const [isProtected, setIsProtected] = useState(false)
  const [relays, setRelays] = useState<string[]>([])
  return createElement(
    'div',
    null,
    createElement(PostRelaySelector, {
      openFrom,
      initialItems,
      onProtectedSuggestionChange: (suggested: boolean) => {
        if (suggested) setIsProtected(true)
      },
      setAdditionalRelayUrls: setRelays
    }),
    createElement('output', { 'data-protected': isProtected }, JSON.stringify(relays))
  )
}

const trigger = () => container.querySelector<HTMLButtonElement>('button[title="Post to"]')

async function openMenu() {
  const button = trigger()!
  await act(() => {
    if (options.small) button.click()
    else button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}

async function toggle(label: string) {
  const selector = options.small ? '[data-relay-drawer] .clickable' : '[role="menuitemcheckbox"]'
  const item = [...document.querySelectorAll<HTMLElement>(selector)].find(
    (el) => el.textContent === label
  )
  expect(item, label).toBeDefined()
  await act(() => item!.click())
}

describe.each([false, true])('post relay selector (small screen: %s)', (small) => {
  beforeEach(() => {
    options.small = small
  })

  it.each([false, true])(
    'shows a static summary when only optimal relays are available (empty set: %s)',
    async (emptySet) => {
      if (emptySet) options.sets = [{ id: 'empty', name: 'Empty', relayUrls: [] }]
      await act(() => root.render(createElement(Selector)))
      expect(container.querySelector('[title="Post to"]')?.textContent).toBe('Optimal relays')
      expect(trigger()).toBeNull()
      expect(container.querySelector('output')?.value).toBe('[]')
    }
  )

  it('lets users uncheck optimal relays after selecting a relay', async () => {
    options.favorites = [relay]
    options.sets = [{ id: 'empty', name: 'Empty', relayUrls: [] }]
    await act(() => root.render(createElement(Selector)))
    await openMenu()
    expect(document.body.textContent).not.toContain('Empty')
    await toggle('one.example')
    expect(trigger()?.textContent).toBe('Optimal relays and 1 other relays')
    expect(container.querySelector('output')?.dataset.protected).toBe('false')

    await toggle('Optimal relays')
    expect(trigger()?.textContent).toBe('one.example')
    expect(container.querySelector('output')?.dataset.protected).toBe('true')
    expect(container.querySelector('output')?.value).toBe(JSON.stringify([relay]))

    await toggle('Optimal relays')
    expect(trigger()?.textContent).toBe('Optimal relays and 1 other relays')
  })

  it('keeps the dropdown for a non-empty relay set without individual relays', async () => {
    options.sets = [{ id: 'two', name: 'Two', relayUrls: [relay, otherRelay] }]
    await act(() => root.render(createElement(Selector)))
    await openMenu()
    await toggle('Two (2)')
    await toggle('Optimal relays')
    expect(trigger()?.textContent).toBe('2 relays')
    expect(container.querySelector('output')?.value).toBe(JSON.stringify([relay, otherRelay]))
  })

  it.each<{ item: TPostTargetItem; label: string }>([
    { item: { type: 'relay', url: relay }, label: 'one.example' },
    { item: { type: 'relaySet', id: 'removed', urls: [relay, otherRelay] }, label: '2 relays' }
  ])(
    'lets reopened drafts remove a saved target that is no longer available',
    async ({ item, label }) => {
      await act(() => root.render(createElement(Selector, { initialItems: [item] })))
      expect(trigger()?.textContent).toBe(label)
      await openMenu()
      await toggle(label)
      expect(trigger()?.textContent).toBe('No relays selected')
      await toggle('Optimal relays')
      expect(container.querySelector('[title="Post to"]')?.textContent).toBe('Optimal relays')
      expect(trigger()).toBeNull()
      expect(container.querySelector('output')?.value).toBe('[]')
    }
  )

  it('keeps the composer entry relay available and suggests protection', async () => {
    await act(() => root.render(createElement(Selector, { openFrom: [relay] })))
    expect(container.querySelector('output')?.dataset.protected).toBe('true')
    expect(trigger()?.textContent).toBe('one.example')
    await openMenu()
    await toggle('one.example')
    expect(trigger()?.textContent).toBe('No relays selected')
    await toggle('one.example')
    expect(container.querySelector('output')?.value).toBe(JSON.stringify([relay]))
  })
})
