// @vitest-environment jsdom
import { ExtendedKind } from '@/constants'
import indexedDb from '@/services/indexed-db.service'
import type { Event } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useNostr } from './NostrProvider'
import { PinnedUsersProvider, usePinnedUsers } from './PinnedUsersProvider'

vi.mock('./NostrProvider', () => ({ useNostr: vi.fn() }))
vi.mock('@/services/indexed-db.service', () => ({
  default: {
    getDecryptedContent: vi.fn(async () => null),
    putDecryptedContent: vi.fn(async () => {})
  }
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

it('shows private pins only for the current event and ignores delayed decryption after switching accounts', async () => {
  const alice = 'a'.repeat(64)
  const bob = 'b'.repeat(64)
  const newerPin = 'c'.repeat(64)
  const otherPin = 'd'.repeat(64)
  const pinEvent = (pubkey: string, created_at: number): Event => ({
    pubkey,
    kind: ExtendedKind.PINNED_USERS,
    created_at,
    id: String(created_at),
    tags: [],
    content: String(created_at),
    sig: ''
  })
  const pending = new Map<string, (value: string) => void>()
  const nip44Decrypt = vi.fn(
    (_: string, ciphertext: string) =>
      new Promise<string>((resolve) => pending.set(ciphertext, resolve))
  )
  const mount = document.createElement('div')
  const root = createRoot(mount)
  const Pins = () => [...usePinnedUsers().pinnedPubkeySet].join(',')
  const render = (pubkey: string, pinnedUsersEvent: Event) => {
    vi.mocked(useNostr, { partial: true }).mockReturnValue({
      pubkey,
      pinnedUsersEvent,
      nip44Decrypt
    })
    return act(async () =>
      root.render(createElement(PinnedUsersProvider, { children: createElement(Pins) }))
    )
  }
  const finish = (id: string, pinned: string) =>
    act(async () => pending.get(id)!(JSON.stringify([['p', pinned]])))

  try {
    await render(alice, pinEvent(alice, 1))
    await render(alice, pinEvent(alice, 2))
    await finish('2', newerPin)
    await finish('1', otherPin)
    expect(mount.textContent).toBe(newerPin)

    await render(alice, pinEvent(alice, 3))
    await render(bob, pinEvent(alice, 3))
    expect(mount.textContent).toBe('')
    await render(bob, pinEvent(bob, 4))
    await finish('4', otherPin)
    await finish('3', newerPin)
    expect(mount.textContent).toBe(otherPin)
    expect(indexedDb.putDecryptedContent).toHaveBeenCalledWith(
      '4',
      JSON.stringify([['p', otherPin]])
    )
  } finally {
    await act(async () => root.unmount())
  }
})

it('keeps ciphertext and leaves the cache empty when removing a public pin during decryption', async () => {
  const pubkey = 'a'.repeat(64)
  const pinned = 'c'.repeat(64)
  const event: Event = {
    pubkey,
    kind: ExtendedKind.PINNED_USERS,
    created_at: 1,
    id: '1',
    tags: [['p', pinned]],
    content: 'ciphertext',
    sig: ''
  }
  const published = { ...event, id: '2', tags: [] }
  const publish = vi.fn().mockResolvedValue(published)
  const updatePinnedUsersEvent = vi.fn()
  vi.mocked(useNostr, { partial: true }).mockReturnValue({
    pubkey,
    isAccountDataReady: true,
    pinnedUsersEvent: event,
    nip44Decrypt: () => new Promise(() => {}),
    publish,
    updatePinnedUsersEvent
  })

  let unpinUser!: ReturnType<typeof usePinnedUsers>['unpinUser']
  const Pins = () => {
    unpinUser = usePinnedUsers().unpinUser
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () =>
      root.render(createElement(PinnedUsersProvider, { children: createElement(Pins) }))
    )
    await act(async () => unpinUser(pinned))
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ content: event.content, tags: [] })
    )
    expect(updatePinnedUsersEvent).toHaveBeenCalledWith(published, undefined)
  } finally {
    await act(async () => root.unmount())
  }
})

it('shows early private pins but only migrates the final list after startup', async () => {
  const pubkey = 'a'.repeat(64)
  const early = 'b'.repeat(64)
  const latest = 'c'.repeat(64)
  const pub = vi.fn().mockResolvedValue({ id: 'migrated' })
  const encrypt = vi.fn().mockResolvedValue('migrated content')
  const decrypt = vi.fn(async (_: string, content: string) =>
    JSON.stringify([['p', content.split('?')[0]]])
  )
  const root = createRoot(document.createElement('div'))
  let pins!: ReturnType<typeof usePinnedUsers>
  function Pins() {
    pins = usePinnedUsers()
    return null
  }
  const render = (
    pinnedUsersEvent: Event,
    isAccountDataReady: boolean,
    isAccountDataComplete = isAccountDataReady
  ) => {
    vi.mocked(useNostr, { partial: true }).mockReturnValue({
      pubkey,
      isAccountDataReady,
      isAccountDataComplete,
      pinnedUsersEvent,
      nip04Decrypt: decrypt,
      nip44Encrypt: encrypt,
      publish: pub,
      updatePinnedUsersEvent: vi.fn()
    })
    return act(async () =>
      root.render(createElement(PinnedUsersProvider, { children: createElement(Pins) }))
    )
  }
  const first = {
    pubkey,
    id: '1',
    kind: ExtendedKind.PINNED_USERS,
    created_at: 1,
    tags: [],
    content: early + '?iv=1',
    sig: ''
  }
  const last = { ...first, id: '2', created_at: 2, content: latest + '?iv=2' }
  try {
    await render(first, false)
    expect(pins.isPinned(early)).toBe(true)
    await pins.togglePin(early)
    await render(last, false)
    await render(last, true, false)
    expect(encrypt).not.toHaveBeenCalled()
    expect(pub).not.toHaveBeenCalled()
    await render(last, true)
    expect(decrypt).toHaveBeenCalledTimes(2)
    expect(encrypt).toHaveBeenCalledExactlyOnceWith(pubkey, JSON.stringify([['p', latest]]))
    expect(pub).toHaveBeenCalledTimes(1)
    expect(pins.canEditPins).toBe(true)
  } finally {
    await act(async () => root.unmount())
  }
})
