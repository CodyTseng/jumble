// @vitest-environment jsdom
import { act, createElement, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import ImageGallery from './index'

const { acquire } = vi.hoisted(() => ({ acquire: vi.fn() }))
vi.mock('@/services/blossom-uri-resolver.service', () => ({ acquireBlossomUri: acquire }))
vi.mock('@/services/blossom.service', () => ({ default: {} }))
vi.mock('@/providers/ContentPolicyProvider', () => ({
  useContentPolicy: () => ({ autoLoadMedia: true })
}))
vi.mock('@/providers/UserPreferencesProvider', () => ({
  useUserPreferences: () => ({ allowInsecureConnection: false })
}))
vi.mock('@/hooks/useImageSave', () => ({ useImageSave: () => () => {} }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock('../Image', () => ({ default: () => null }))
vi.mock('./ImageStrip', () => ({
  default: ({ onPhotoClick }: { onPhotoClick: (event: MouseEvent, index: number) => void }) =>
    createElement(
      'button',
      { onClick: (event: MouseEvent) => onPhotoClick(event, 0) },
      'Open first'
    )
}))
vi.mock('../Lightbox', () => ({
  default: ({ slides, index }: { slides: { src: string }[]; index: number }) =>
    createElement('output', null, slides[index].src)
}))

it('opens a verified gallery image while another slide is still downloading', async () => {
  const photos = ['a', 'b'].map((char) => ({
    url: `blossom:${char.repeat(64)}.png?xs=cdn.example.org`
  }))
  const release = vi.fn()
  acquire.mockImplementation((src: string) => ({
    result: src === photos[0].url ? Promise.resolve('blob:verified') : new Promise(() => {}),
    release
  }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(ImageGallery, { images: photos })))
    act(() => host.querySelector('button')?.click())
    expect(document.querySelector('output')?.textContent).toBe('blob:verified')
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
  expect(release).toHaveBeenCalledTimes(2)
})
