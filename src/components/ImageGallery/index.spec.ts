// @vitest-environment jsdom
import { act, createElement, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import ImageGallery from './index'

const { getValidUrl } = vi.hoisted(() => ({ getValidUrl: vi.fn() }))
vi.mock('@/services/blossom.service', () => ({
  default: { getValidUrl, markAsSuccess: vi.fn() }
}))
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

it('opens a loaded gallery image while another slide is still downloading', async () => {
  const photos = ['a', 'b'].map((char) => ({
    url: `blossom:${char.repeat(64)}.png?xs=cdn.example.org`
  }))
  const firstUrl = 'https://cdn.example.org/first.png'
  getValidUrl.mockImplementation((src: string) =>
    Promise.resolve(src === photos[0].url ? firstUrl : 'https://cdn.example.org/second.png')
  )
  class DeferredImage {
    onload?: () => void
    set src(url: string) {
      if (url === firstUrl) this.onload?.()
    }
  }
  vi.stubGlobal('Image', DeferredImage)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(ImageGallery, { images: photos })))
    act(() => host.querySelector('button')?.click())
    expect(document.querySelector('output')?.textContent).toBe(firstUrl)
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
