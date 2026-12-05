// @vitest-environment jsdom

import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NotificationUserPreferenceContext } from '@/providers/NotificationUserPreferenceProvider'
import type { Event } from 'nostr-tools'
import NotificationList from './index'

const mocks = vi.hoisted(() => {
  const dataListeners = new Set<() => void>()
  const loadingListeners = new Set<(loading: boolean) => void>()
  return {
    eligible: vi.fn(async (_event: Event) => true),
    direct: vi.fn<(_event: Event) => Promise<boolean | undefined>>(),
    events: [] as Event[],
    minTrustScore: 0,
    isUserTrusted: vi.fn((_pubkey: string) => false),
    fetchUserPercentile: vi.fn<(_pubkey: string) => Promise<number | null>>(),
    dataListeners,
    restart: vi.fn(() => {
      loadingListeners.forEach((listener) => listener(true))
      loadingListeners.forEach((listener) => listener(false))
      dataListeners.forEach((listener) => listener())
    }),
    loadingListeners
  }
})

vi.mock('@/hooks/useNotificationFilter', () => ({
  useNotificationFilter: () => mocks.eligible,
  useIsDirectNotification: () => mocks.direct
}))
vi.mock('@/lib/notification', () => ({ getNotificationFilterType: () => 'replies' }))
vi.mock('@/lib/device', () => ({ prefersTouchInteraction: () => false }))
vi.mock('@/PageManager', () => ({ usePrimaryPage: () => ({ current: 'notifications' }) }))
vi.mock('@/providers/DeepBrowsingProvider', () => ({ useDeepBrowsing: () => ({}) }))
vi.mock('@/providers/NostrProvider', () => ({ useNostr: () => ({ pubkey: 'account' }) }))
vi.mock('@/providers/NotificationProvider', () => ({
  useNotification: () => ({ getNotificationsSeenAt: () => 0 })
}))
vi.mock('@/providers/UserTrustProvider', () => ({
  useUserTrust: () => ({
    getMinTrustScore: () => mocks.minTrustScore,
    isUserTrusted: mocks.isUserTrusted
  })
}))
vi.mock('@/services/fayan.service', () => ({
  default: { fetchUserPercentile: mocks.fetchUserPercentile }
}))
vi.mock('@/providers/UserPreferencesProvider', () => ({
  useUserPreferences: () => ({
    notificationTabs: [{ id: 'replies', label: 'Replies', filters: ['replies'] }]
  })
}))
vi.mock('@/services/notification.service', () => ({
  default: {
    getEvents: () => mocks.events,
    getInitialLoading: () => false,
    hasMore: () => false,
    onDataChanged: (listener: () => void) => {
      mocks.dataListeners.add(listener)
      return () => mocks.dataListeners.delete(listener)
    },
    onLoadingChanged: (listener: (loading: boolean) => void) => {
      mocks.loadingListeners.add(listener)
      return () => mocks.loadingListeners.delete(listener)
    },
    restart: mocks.restart
  }
}))
vi.mock('@/hooks', () => ({
  useInfiniteScroll: ({ items }: { items: Event[] }) => ({
    visibleItems: items,
    shouldShowLoadingIndicator: false
  })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../Tabs', () => ({ default: ({ options }: { options: ReactNode }) => options }))
vi.mock('../LoadingBar', () => ({ LoadingBar: () => null }))
vi.mock('../PullToRefresh', () => ({
  default: ({ children }: { children: ReactNode }) => children
}))
vi.mock('../NotificationTabsCustomizeDialog', () => ({ default: () => null }))
vi.mock('../TrustScoreFilter', () => ({ default: () => null }))
vi.mock('../RefreshButton', () => ({
  RefreshButton: ({ onClick }: { onClick: () => void }) =>
    createElement('button', { onClick }, 'Refresh')
}))
vi.mock('./NotificationItem', () => ({
  NotificationItem: ({ notification }: { notification: Event }) =>
    createElement('span', { 'data-notification-id': notification.id })
}))
vi.mock('./NotificationItem/Notification', () => ({ NotificationSkeleton: () => null }))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  root = createRoot(container)
  for (const mock of [mocks.eligible, mocks.direct, mocks.restart, mocks.fetchUserPercentile]) {
    mock.mockClear()
  }
  mocks.minTrustScore = 0
  const event = { kind: 1, pubkey: 'someone', sig: '', tags: [], content: '', created_at: 2 }
  mocks.events = [
    { ...event, id: 'slow', created_at: 2 },
    { ...event, id: 'quick', created_at: 1 }
  ]
  // jsdom does not implement scrolling.
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function render(hideIndirect: boolean) {
  await act(async () =>
    root.render(
      createElement(
        NotificationUserPreferenceContext.Provider,
        { value: { hideIndirect, updateHideIndirect: vi.fn() } },
        createElement(NotificationList)
      )
    )
  )
}

function visibleIds() {
  return Array.from(container.querySelectorAll('[data-notification-id]'), (element) =>
    element.getAttribute('data-notification-id')
  )
}

it('shows confirmed rows in order while another target loads and toggles from cached results', async () => {
  let resolveSlow!: (direct: boolean) => void
  const slow = new Promise<boolean>((resolve) => {
    resolveSlow = resolve
  })
  mocks.direct.mockImplementation((event) => (event.id === 'slow' ? slow : Promise.resolve(true)))

  await render(true)
  expect(visibleIds()).toEqual(['quick'])

  await render(false)
  expect(visibleIds()).toEqual(['slow', 'quick'])
  await render(true)
  expect(visibleIds()).toEqual(['quick'])
  expect(mocks.direct).toHaveBeenCalledTimes(2)
  expect(mocks.eligible).toHaveBeenCalledTimes(2)
  expect(mocks.restart).not.toHaveBeenCalled()

  await act(async () => resolveSlow(true))
  expect(visibleIds()).toEqual(['slow', 'quick'])
})

it('checks an unavailable target again on explicit refresh', async () => {
  vi.useFakeTimers()
  mocks.direct.mockImplementation(async (event) => event.id === 'quick')
  mocks.direct.mockImplementationOnce(async () => undefined)
  await render(true)
  expect(visibleIds()).toEqual(['quick'])

  mocks.direct.mockResolvedValue(true)
  await act(async () => {
    container.querySelector('button')!.click()
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(mocks.restart).toHaveBeenCalledOnce()
  expect(mocks.direct.mock.calls.map(([event]) => event.id)).toEqual(['slow', 'quick', 'slow'])
  expect(visibleIds()).toEqual(['slow', 'quick'])
})

it('keeps confirmed rows beyond the first batch when a new notification is still being checked', async () => {
  const example = mocks.events[0]
  const existing = Array.from({ length: 31 }, (_, index) => ({
    ...example,
    id: `row-${index}`,
    created_at: 31 - index
  }))
  const existingIds = existing.map(({ id }) => id)
  mocks.events = existing
  mocks.direct.mockResolvedValue(true)
  await render(true)
  expect(visibleIds()).toEqual(existingIds)

  let resolveSlow!: (direct: boolean) => void
  mocks.direct.mockImplementationOnce(
    () => new Promise<boolean>((resolve) => (resolveSlow = resolve))
  )
  const incoming = { ...example, id: 'incoming', created_at: 32 }
  await act(async () => {
    mocks.events = [incoming, ...existing]
    mocks.dataListeners.forEach((listener) => listener())
  })
  expect(visibleIds()).toEqual(existingIds)

  await act(async () => resolveSlow(true))
  expect(visibleIds()).toEqual([incoming.id, ...existingIds])
})

it('changes the trust score gate without restarting the list or rechecking notification targets', async () => {
  mocks.events = mocks.events.map((event) => ({ ...event, pubkey: event.id }))
  mocks.direct.mockResolvedValue(true)
  let resolveScore!: (score: number) => void
  const pendingScore = new Promise<number>((resolve) => {
    resolveScore = resolve
  })
  mocks.fetchUserPercentile.mockImplementation((author) =>
    author === 'slow' ? pendingScore : Promise.resolve(90)
  )

  await render(true)
  expect(visibleIds()).toEqual(['slow', 'quick'])
  expect(mocks.fetchUserPercentile).not.toHaveBeenCalled()

  mocks.minTrustScore = 80
  await render(true)
  expect(visibleIds()).toEqual(['slow', 'quick'])
  expect(mocks.fetchUserPercentile).toHaveBeenCalledTimes(2)
  await act(async () => resolveScore(65))
  expect(visibleIds()).toEqual(['quick'])

  mocks.minTrustScore = 60
  await render(true)
  expect(visibleIds()).toEqual(['slow', 'quick'])
  mocks.minTrustScore = 85
  await render(true)
  expect(visibleIds()).toEqual(['quick'])
  expect(mocks.fetchUserPercentile).toHaveBeenCalledTimes(2)
  expect(mocks.eligible).toHaveBeenCalledTimes(2)
  expect(mocks.direct).toHaveBeenCalledTimes(2)
  expect(mocks.restart).not.toHaveBeenCalled()
})

it('applies a completed group of scores without waiting for another group', async () => {
  const example = mocks.events[0]
  const authors = Array.from({ length: 50 }, (_, index) => ({
    ...example,
    pubkey: `author-${index}`,
    id: `row-${index}`,
    created_at: 51 - index
  }))
  const slow = { ...example, pubkey: 'slow', id: 'slow', created_at: 1 }
  let resolveSlow!: (score: number) => void
  const pending = new Promise<number>((resolve) => (resolveSlow = resolve))
  mocks.events = [...authors, slow]
  mocks.direct.mockResolvedValue(true)
  mocks.fetchUserPercentile.mockImplementation((author) =>
    author === slow.pubkey ? pending : Promise.resolve(10)
  )
  await render(true)
  expect(visibleIds()).toHaveLength(51)

  mocks.minTrustScore = 80
  await render(true)
  expect(visibleIds()).toEqual([slow.id])

  mocks.minTrustScore = 5
  await render(true)
  expect(visibleIds()).toHaveLength(51)
  expect(mocks.fetchUserPercentile).toHaveBeenCalledTimes(51)
  expect(mocks.eligible).toHaveBeenCalledTimes(51)
  expect(mocks.direct).toHaveBeenCalledTimes(51)
  expect(mocks.restart).not.toHaveBeenCalled()

  await act(async () => resolveSlow(0))
  expect(visibleIds()).toEqual(authors.map(({ id }) => id))
})
