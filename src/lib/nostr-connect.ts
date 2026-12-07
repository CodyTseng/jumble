import type { ClientMetadata } from 'nostr-tools/nip46'
import { isElectron, isNative } from './platform'

const JUMBLE_URL = 'https://jumble.social'
const ICON_PATH = '/pwa-192x192.png'

export function getNostrConnectClientMetadata(): ClientMetadata {
  const desktop = isElectron()
  if (desktop || isNative()) {
    // Remote signers cannot resolve the packaged renderer's origin.
    return {
      name: desktop ? 'Jumble(Desktop)' : 'Jumble',
      url: JUMBLE_URL,
      image: JUMBLE_URL + ICON_PATH
    }
  }

  const { host, origin } = document.location
  return { name: host, url: origin, image: origin + ICON_PATH }
}
