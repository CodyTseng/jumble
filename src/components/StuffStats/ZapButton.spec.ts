// @vitest-environment jsdom

import { getEventKey, getNoteBech32Id } from '@/lib/event'
import stuffStats from '@/services/stuff-stats.service'
import { kinds } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import ZapList from '../ZapList'
import TopZaps from './TopZaps'
import ZapButton from './ZapButton'

const preferences = vi.hoisted(() => ({
  quickZap: true,
  defaultZapSats: 521,
  defaultZapComment: ''
}))
vi.mock('@/providers/ZapProvider', () => ({ useZap: () => preferences }))
vi.mock('@/providers/NostrProvider', () => ({
  useNostr: () => ({ pubkey: 'b'.repeat(64), checkLogin: (cb: () => void) => cb() })
}))
vi.mock('@/providers/ScreenSizeProvider', () => ({
  useScreenSize: () => ({ isSmallScreen: false })
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } })
}))
vi.mock('@/services/client.service', () => ({
  default: { fetchProfile: async () => ({ lud16: 'author@example.com' }), getEventHints: () => [] }
}))
vi.mock('@/services/lightning.service', () => ({
  default: { zap: async () => ({ invoice: 'invoice' }), validateZapReceipt: async () => true }
}))
vi.mock('@/services/local-storage.service', () => ({ default: {} }))
vi.mock('@/lib/lightning-invoice', () => ({ getAmountFromInvoice: () => 521 }))
vi.mock('@/lib/draft-event', () => ({}))
vi.mock('../UserAvatar', () => ({ default: () => null, SimpleUserAvatar: () => null }))
vi.mock('../Username', () => ({ default: () => null }))
vi.mock('../Content', () => ({ default: () => null }))
vi.mock('../ContentPreview', () => ({ default: () => null }))
vi.mock('../Nip05', () => ({ default: () => null }))
vi.mock('../FormattedTimestamp', () => ({ FormattedTimestamp: () => null }))
vi.mock('../NavigableCard', () => ({ default: 'div' }))
vi.mock('../ZapDetailDialog', () => ({ default: () => null }))

it.each([true, false])(
  'keeps a local zap visible after republishing (quick zap: %s)',
  async (quickZap) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    preferences.quickZap = quickZap
    const article = {
      id: '1'.repeat(64),
      kind: kinds.LongFormArticle,
      pubkey: 'a'.repeat(64),
      tags: [['d', quickZap ? 'quick' : 'dialog']],
      content: '',
      created_at: 1,
      sig: '0'.repeat(128)
    }
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(createElement(ZapButton, { stuff: article })))
      const button = container.querySelector('button')!
      await act(async () => {
        button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
      if (!quickZap) {
        const submit = Array.from(document.querySelectorAll('button')).find(
          (el) => el.textContent?.trim() === 'Zap n sats'
        )!
        await act(async () => submit.click())
      }
      expect(button.textContent).toContain('521')

      const revision = { ...article, id: '2'.repeat(64), created_at: 2 }
      for (const view of [
        createElement(ZapButton, { stuff: revision }),
        createElement(TopZaps, { stuff: revision }),
        createElement(ZapList, { event: revision })
      ]) {
        await act(async () => root.render(view))
        expect(container.textContent).toContain('521')
      }

      const key = getEventKey(article)
      const receipt = {
        ...article,
        id: '3'.repeat(64),
        kind: kinds.Zap,
        created_at: 42,
        tags: [
          ['p', article.pubkey],
          ['P', 'b'.repeat(64)],
          ['bolt11', 'invoice'],
          ['a', key],
          ['e', article.id]
        ]
      }
      expect(container.querySelector('[to]')?.getAttribute('to')).toMatch(/^\/users\//)
      await act(async () => {
        stuffStats.updateStuffStatsByEvents([receipt, receipt])
      })
      expect(container.querySelector('[to]')?.getAttribute('to')).toBe(
        `/notes/${getNoteBech32Id(receipt)}`
      )
      expect(stuffStats.getStuffStats(key)?.zaps).toMatchObject([{ amount: 521, created_at: 42 }])
    } finally {
      await act(async () => root.unmount())
      container.remove()
    }
  }
)
