// @vitest-environment jsdom

import { ALLOWED_FILTER_KINDS, SUPPORTED_KINDS } from '@/constants'
import { copyText } from '@/lib/native-system'
import { getTorrentMetadata } from '@/lib/nip35'
import { finalizeEvent, generateSecretKey, kinds } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import Torrent from './Torrent'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count: number }) =>
      key.replace('{{count}}', String(options?.count))
  })
}))
vi.mock('@/lib/native-system', () => ({ copyText: vi.fn() }))
vi.mock('@/lib/link', () => ({}))
vi.mock('@/PageManager', () => ({}))
vi.mock('@/components/Embedded', () => ({}))
vi.mock('@/components/Emoji', () => ({}))
vi.mock('@/components/ExternalLink', () => ({
  default: ({ children }: { children: React.ReactNode }) => createElement('a', null, children)
}))
vi.mock('@/components/XEmbeddedPost', () => ({}))
vi.mock('@/components/YoutubeEmbeddedPlayer', () => ({}))
vi.mock('@/providers/ContentPolicyProvider', () => ({
  useContentPolicy: () => ({ autoLoadMedia: true })
}))
vi.mock('@/hooks/useImageSave', () => ({ useImageSave: vi.fn() }))
vi.mock('@/components/Lightbox', () => ({}))
vi.mock('@/components/Image', () => ({
  default: (props: React.ComponentProps<typeof import('@/components/Image').default>) =>
    createElement('img', {
      src: props.image.url,
      className: props.classNames?.wrapper,
      'data-upscale': props.upscaleSmall,
      'data-clickable': !!props.onClick
    })
}))

function torrent(tags: string[][], content = 'A <b>sample</b>') {
  return finalizeEvent({ kind: kinds.Torrent, created_at: 1, content, tags }, generateSecretKey())
}

const hash = 'ab'.repeat(20)

describe('NIP-35 torrents', () => {
  it('supports rendering without changing default subscriptions', () => {
    expect(SUPPORTED_KINDS).toContain(2003)
    expect(ALLOWED_FILTER_KINDS).not.toContain(2003)
  })

  it('keeps names and tracker parameters inside the magnet link', () => {
    const trackers = ['udp://example.org:80', 'https://example.org/announce?a=1&b=2']
    const event = torrent([
      ['x', hash],
      ['title', 'A & B + C'],
      ...trackers.map((url) => ['tracker', url])
    ])
    const { magnet } = getTorrentMetadata(event)
    const params = new URL(magnet!).searchParams
    expect(params.get('xt')).toBe(`urn:btih:${hash}`)
    expect(params.get('dn')).toBe('A & B + C')
    expect(params.getAll('tr')).toEqual(trackers)
  })

  it('shows a compact summary and reserves file paths for the detail page', () => {
    const event = torrent([
      ['title', 'Archive'],
      ['x', hash],
      ['file', 'foo/a.txt', '1024'],
      ['file', 'foo/b.txt', '512']
    ])
    const summary = renderToStaticMarkup(createElement(Torrent, { event, showFull: false }))
    expect(summary).toMatch(/<h3[^>]*font-bold[^>]*>Archive<\/h3>/)
    expect(summary.indexOf('Archive')).toBeLessThan(summary.indexOf('BitTorrent'))
    expect(summary).toContain('1.5 KiB')
    expect(summary).toContain('2 files')
    expect(summary).toContain('Copy magnet link')
    expect(summary).toContain('A &lt;b&gt;sample&lt;/b&gt;')
    expect(summary).not.toContain('foo/a.txt')
    const detail = renderToStaticMarkup(createElement(Torrent, { event, showFull: true }))
    expect(detail.match(/Copy magnet link/g)).toHaveLength(1)
    expect(detail).toContain('2 files')
    expect(detail).toContain('foo/a.txt')
    expect(detail).toContain('foo/b.txt')
    expect(detail).toContain('512 B')
  })

  it('omits the file count for a single file', () => {
    const event = torrent([['file', 'single.txt', '1024']])
    const html = renderToStaticMarkup(createElement(Torrent, { event, showFull: false }))
    expect(html).toContain('1 KiB')
    expect(html).not.toContain('1 files')
  })

  it('renders reference images, emphasis and dividers in Markdown descriptions', () => {
    const event = torrent(
      [],
      [
        '![][0]',
        '**Notes**',
        '- - -',
        '**[![badge][1]][2]**',
        '[0]: https://example.org/cover.jpg',
        '[1]: https://example.org/badge.png',
        '[2]: https://example.org/'
      ].join('\n\n')
    )
    const html = renderToStaticMarkup(createElement(Torrent, { event, showFull: true }))
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const cover = doc.querySelector('img[src$="cover.jpg"]')
    const badge = doc.querySelector('strong a img[src$="badge.png"]')
    expect(cover?.classList.contains('cursor-zoom-in')).toBe(true)
    expect(cover?.getAttribute('data-clickable')).toBe('true')
    expect(badge?.classList.contains('cursor-zoom-in')).toBe(false)
    expect(badge?.getAttribute('data-clickable')).toBe('false')
    expect(html).not.toContain('data-upscale="true"')
    expect(html).toContain('<p><strong>Notes</strong></p>')
    expect(html).toContain('<hr')
    expect(html).not.toContain('[0]')
  })

  it.each(['#files', '/help', 'mailto:info@example.org'])(
    'keeps image preview available when the link cannot be opened (%s)',
    (href) => {
      const event = torrent([], `[![badge](https://example.org/badge.png)](${href})`)
      const html = renderToStaticMarkup(createElement(Torrent, { event, showFull: false }))
      expect(html).toContain('cursor-zoom-in')
      expect(html).toContain('data-clickable="true"')
    }
  )

  it('temporarily replaces the copy icon with a check only after a successful copy', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.useFakeTimers()
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      const event = torrent([['x', hash]])
      await act(async () => root.render(createElement(Torrent, { event, showFull: true })))
      const button = container.querySelector('button')!
      expect(button.querySelector('.lucide-copy')).toBeTruthy()
      vi.mocked(copyText).mockResolvedValueOnce()
      await act(async () => button.click())
      expect(copyText).toHaveBeenCalledWith(`magnet:?xt=urn:btih:${hash}`)
      expect(button.querySelector('.lucide-check')).toBeTruthy()
      await act(async () => {
        vi.advanceTimersByTime(2000)
      })
      expect(button.querySelector('.lucide-copy')).toBeTruthy()
      vi.mocked(copyText).mockRejectedValueOnce(new Error('denied'))
      await act(async () => button.click())
      expect(button.querySelector('.lucide-check')).toBeNull()
      expect(button.textContent).toContain('Something went wrong')
    } finally {
      await act(async () => root.unmount())
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('falls back to a filename and omits invalid links and incomplete totals', () => {
    const event = torrent([
      ['x', hash + '&dn=test'],
      ['file', 'a.txt', '42'],
      ['file', 'b.txt']
    ])
    const summary = renderToStaticMarkup(createElement(Torrent, { event, showFull: false }))
    expect(summary).toContain('a.txt')
    expect(summary).not.toContain('Copy magnet link')
    expect(summary).toContain('2 files')
    expect(summary).not.toContain('42 B')
  })
})
