import { afterEach, describe, expect, it, vi } from 'vitest'
import { getNostrConnectClientMetadata } from './nostr-connect'

const platform = vi.hoisted(() => ({ desktop: false, native: false }))
vi.mock('./platform', () => ({
  isElectron: () => platform.desktop,
  isNative: () => platform.native
}))

afterEach(() => {
  platform.desktop = false
  platform.native = false
  vi.unstubAllGlobals()
})

describe('getNostrConnectClientMetadata', () => {
  it('identifies the Electron client with its desktop project URL', () => {
    platform.desktop = true
    vi.stubGlobal('document', {
      location: { host: 'renderer', origin: 'app://renderer' }
    })

    expect(getNostrConnectClientMetadata()).toEqual({
      name: 'Jumble(Desktop)',
      url: 'https://jumble.social',
      image: 'https://jumble.social/pwa-192x192.png'
    })
  })

  it('uses the public Jumble icon for the Android WebView', () => {
    platform.native = true
    vi.stubGlobal('document', {
      location: { host: 'localhost', origin: 'https://localhost' }
    })

    expect(getNostrConnectClientMetadata()).toEqual({
      name: 'Jumble',
      url: 'https://jumble.social',
      image: 'https://jumble.social/pwa-192x192.png'
    })
  })

  it('keeps the current site metadata in web mode', () => {
    vi.stubGlobal('document', {
      location: { host: 'beta.jumble.social', origin: 'https://beta.jumble.social' }
    })

    expect(getNostrConnectClientMetadata()).toEqual({
      name: 'beta.jumble.social',
      url: 'https://beta.jumble.social',
      image: 'https://beta.jumble.social/pwa-192x192.png'
    })
  })
})
