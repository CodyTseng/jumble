// @vitest-environment jsdom
import MailboxSetting from '@/components/MailboxSetting'
import { getProfileFromEvent } from '@/lib/event-metadata'
import ProfileEditorPage from '@/pages/secondary/ProfileEditorPage'
import RizfulPage from '@/pages/secondary/RizfulPage'
import { connectNWC } from '@getalby/bitcoin-connect'
import { ZapProvider } from '@/providers/ZapProvider'
import { useNostr } from '@/providers/NostrProvider'
import { act, createElement, Fragment, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

vi.mock('@/providers/NostrProvider', () => ({ useNostr: vi.fn() }))
vi.mock('@/PageManager', () => ({ useSecondaryPage: () => ({ pop: vi.fn() }) }))
vi.mock('@/layouts/SecondaryPageLayout', () => ({
  default: ({ children, controls }: { children: ReactNode; controls: ReactNode }) => [
    controls,
    children
  ]
}))
vi.mock('@/lib/pubkey', () => ({
  generateImageByPubkey: () => 'avatar.png',
  pubkeyToNpub: () => ''
}))
vi.mock('@/lib/draft-event', () => ({
  createProfileDraftEvent: (content: string) => ({ content })
}))
vi.mock('@/services/client.service', () => ({ default: {} }))
vi.mock('@/services/lightning.service', () => ({ default: {} }))
vi.mock('@/services/local-storage.service', () => ({
  default: { getDefaultZapSats: () => 0, getDefaultZapComment: () => '', getQuickZap: () => false }
}))
vi.mock('@getalby/bitcoin-connect-react', () => ({
  onConnected: () => vi.fn(),
  onDisconnected: () => vi.fn()
}))
vi.mock('@getalby/bitcoin-connect', () => ({
  connectNWC: vi.fn(),
  WebLNProviders: { NostrWebLNProvider: class {} }
}))
vi.mock('@/components/ProfileBanner', () => ({ default: () => null }))
vi.mock('@/components/PostEditor/Uploader', () => ({ default: () => null }))
vi.mock('@/components/MailboxSetting/MailboxRelay', () => ({
  default: ({ mailboxRelay }: { mailboxRelay: { url: string } }) => mailboxRelay.url
}))
vi.mock('@/components/MailboxSetting/RelayCountWarning', () => ({ default: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

function type(mount: HTMLElement, selector: string, value: string) {
  return act(async () => {
    const input = mount.querySelector(selector)!
    const prototype = Object.getPrototypeOf(input)
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('opens the mailbox and profile editors independently, even with no prior events', async () => {
  const mount = document.createElement('div')
  const root = createRoot(mount)
  const pubkey = 'a'.repeat(64)
  const render = (isRelayListReady: boolean, isAccountDataReady: boolean, name?: string) => {
    vi.mocked(useNostr, { partial: true }).mockReturnValue({
      account: { pubkey, signerType: 'nip-07' },
      pubkey,
      isRelayListReady,
      isAccountDataReady,
      profile: { pubkey, npub: '', username: name ?? 'fallback', original_username: name },
      relayList: { read: [], write: [], originalRelays: [] }
    })
    return act(async () =>
      root.render(
        createElement(
          Fragment,
          null,
          createElement(MailboxSetting),
          createElement(ProfileEditorPage, {})
        )
      )
    )
  }
  const username = () => mount.querySelector<HTMLInputElement>('#profile-username-input')
  const mailbox = () => mount.querySelector('input[placeholder="Add a new relay"]')
  try {
    await render(false, false)
    expect(mount.querySelector('input')).toBeNull()
    await render(true, false, 'early')
    expect(mailbox()).not.toBeNull()
    expect(username()).toBeNull()
    await render(true, true, 'latest')
    expect(username()?.value).toBe('latest')
    await render(false, false)
    expect(mount.querySelector('input')).toBeNull()
    await render(true, true)
    expect(username()?.value).toBe('')
    expect(mailbox()).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})

it('keeps edits and incorporates newer untouched profile and mailbox data', async () => {
  const mount = document.createElement('div')
  const root = createRoot(mount)
  const pubkey = 'a'.repeat(64)
  const account = { pubkey, signerType: 'nip-07' as const }
  const render = (name: string) => {
    vi.mocked(useNostr, { partial: true }).mockReturnValue({
      account,
      pubkey,
      isRelayListReady: true,
      isAccountDataReady: true,
      profile: { pubkey, npub: '', username: name, original_username: name, about: name },
      relayList: {
        read: [],
        write: [],
        originalRelays: [{ url: 'wss://' + name + '.example/', scope: 'both' }]
      }
    })
    return act(async () =>
      root.render(
        createElement(
          Fragment,
          null,
          createElement(MailboxSetting),
          createElement(ProfileEditorPage, {})
        )
      )
    )
  }
  try {
    await render('old')
    await type(mount, '#profile-username-input', 'my draft')
    await type(mount, 'input[placeholder="Add a new relay"]', 'wss://mine.example/')
    await act(async () =>
      mount
        .querySelector<HTMLButtonElement>('input[placeholder="Add a new relay"] + button')!
        .click()
    )
    await render('new')
    expect(mount.querySelector<HTMLInputElement>('#profile-username-input')?.value).toBe('my draft')
    expect(mount.querySelector<HTMLTextAreaElement>('#profile-about-textarea')?.value).toBe('new')
    expect(mount.textContent).toContain('wss://mine.example/')
    expect(mount.textContent).toContain('wss://new.example/')
    expect(mount.textContent).not.toContain('wss://old.example/')
  } finally {
    await act(async () => root.unmount())
  }
})

const separateNames = { name: 'handle', display_name: 'Display', displayName: 'Legacy' }
const lateNames = { name: 'new-handle', display_name: 'Latest' }
const syncedNames = (name: string) => ({ name, display_name: name, displayName: name })

it.each([
  { scenario: 'bio only', edits: [], expected: separateNames },
  { scenario: 'NIP-05 fallback', initial: { nip05: 'bob@example.com' }, edits: [], expected: {} },
  { scenario: 'rename', edits: ['New'], expected: syncedNames('New') },
  { scenario: 'clear', edits: [''], expected: syncedNames('') },
  { scenario: 'revert', edits: ['New', 'Display'], expected: separateNames },
  {
    scenario: 'newer profile after reverting',
    edits: ['New', 'Display'],
    late: lateNames,
    expected: lateNames
  },
  {
    scenario: 'newer profile matches the draft',
    edits: ['Latest'],
    late: lateNames,
    expected: lateNames
  }
])(
  'saves profile names correctly ($scenario)',
  async ({ initial = separateNames, edits, late, expected }) => {
    const mount = document.createElement('div')
    const root = createRoot(mount)
    const account = { pubkey: 'a'.repeat(64), signerType: 'nip-07' as const }
    const publish = vi.fn()
    const render = (fields: Record<string, string>) => {
      const profileEvent = {
        pubkey: account.pubkey,
        id: '1',
        sig: '',
        kind: 0,
        created_at: 100,
        tags: [],
        content: JSON.stringify({ ...fields, about: 'before' })
      }
      vi.mocked(useNostr, { partial: true }).mockReturnValue({
        account,
        isAccountDataReady: true,
        profileEvent,
        profile: getProfileFromEvent(profileEvent),
        publish,
        updateProfileEvent: vi.fn()
      })
      return act(async () => root.render(createElement(ProfileEditorPage, {})))
    }
    try {
      await render(initial)
      await type(mount, '#profile-about-textarea', 'after')
      for (const value of edits) await type(mount, '#profile-username-input', value)
      if (late) await render(late)
      await act(async () => mount.querySelector('button')!.click())
      expect(publish).toHaveBeenCalledOnce()
      const content = JSON.parse(publish.mock.calls[0][0].content)
      expect(content.about).toBe('after')
      const { name, display_name, displayName } = content
      expect({ name, display_name, displayName }).toEqual(expected)
    } finally {
      await act(async () => root.unmount())
    }
  }
)

it.each([false, true])(
  'keeps wallet changes after leaving setup only for the same session (switched: %s)',
  async (switched) => {
    const mount = document.createElement('div')
    const root = createRoot(mount)
    const pubkey = 'a'.repeat(64)
    const publish = vi.fn()
    const account = { pubkey, signerType: 'nip-07' as const }
    const render = (ready: boolean, showPage = false) => {
      vi.mocked(useNostr, { partial: true }).mockReturnValue({
        account: ready && switched ? { ...account } : account,
        pubkey,
        isAccountDataComplete: ready,
        publish,
        updateProfileEvent: vi.fn(),
        profileEvent: ready
          ? {
              pubkey,
              id: '1',
              kind: 0,
              created_at: 100,
              tags: [],
              sig: '',
              content: JSON.stringify({ about: 'bio' })
            }
          : null
      })
      return act(async () =>
        root.render(
          createElement(ZapProvider, { children: showPage ? createElement(RizfulPage, {}) : null })
        )
      )
    }
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          nwc_uri: 'mock',
          lightning_address: 'alice@example.com'
        })
      }))
    )
    try {
      await render(false, true)
      const input = mount.querySelector('input')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          'test'
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => mount.querySelector<HTMLButtonElement>('input + button')!.click())
      expect(connectNWC).toHaveBeenCalledWith('mock')
      await render(false)
      expect(publish).not.toHaveBeenCalled()
      await render(true)
      if (switched) {
        expect(publish).not.toHaveBeenCalled()
        return
      }
      expect(JSON.parse(publish.mock.calls[0][0].content)).toMatchObject({
        about: 'bio',
        lud16: 'alice@example.com'
      })
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
      await act(async () => root.unmount())
    }
  }
)
