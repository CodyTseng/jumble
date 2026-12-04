import { hasBlossomScheme, parseBlossomUri } from './blossom-uri.ts'

export function isWebsocketUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'ws:' || protocol === 'wss:'
  } catch {
    return false
  }
}

/**
 * Returns a normalized URL only when it is safe to open as a web link.
 *
 * Keep this deliberately narrower than the set of schemes a browser can
 * navigate to. User-controlled Nostr content must never be able to create a
 * `javascript:`/`data:` link; non-web schemes should use dedicated UI where
 * their semantics can be validated separately.
 */
export function getSafeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

export function isInsecureUrl(url: string): boolean {
  // Consider .onion URLs as secure (accessed over Tor, no mixed-content concern)
  if (isOnionUrl(url)) {
    return false
  }

  // NOTE: We intentionally do NOT exempt local network URLs here. Although
  // loopback (localhost/127.0.0.1/::1) is a "potentially trustworthy" origin,
  // other private ranges (192.168.x, 10.x, 172.16-31.x, *.local, fe80::, fc/fd)
  // are NOT, so loading their http:// resources from an https page triggers the
  // browser's mixed-content "not secure" warning. Insecure relays the user
  // actually owns or is browsing are allowed via the pool's trusted-relay
  // allowlist instead (see SmartPool.setTrustedInsecureRelayUrls).

  try {
    const protocol = new URL(url).protocol
    return protocol === 'ws:' || protocol === 'http:'
  } catch {
    return false
  }
}

export function isOnionUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return hostname.endsWith('.onion')
  } catch {
    return false
  }
}

// copy from nostr-tools/utils
export function normalizeUrl(url: string): string {
  try {
    if (url.indexOf('://') === -1) {
      if (
        url.startsWith('localhost:') ||
        url.startsWith('localhost/') ||
        url.startsWith('127.') ||
        url.startsWith('192.168.')
      ) {
        url = 'ws://' + url
      } else {
        url = 'wss://' + url
      }
    }
    const p = new URL(url)
    p.pathname = p.pathname.replace(/\/+/g, '/')
    if (p.pathname.endsWith('/')) p.pathname = p.pathname.slice(0, -1)
    if (p.protocol === 'https:') {
      p.protocol = 'wss:'
    } else if (p.protocol === 'http:') {
      p.protocol = 'ws:'
    }
    if ((p.port === '80' && p.protocol === 'ws:') || (p.port === '443' && p.protocol === 'wss:')) {
      p.port = ''
    }
    p.searchParams.sort()
    p.hash = ''
    return p.toString()
  } catch {
    console.error('Invalid URL:', url)
    return ''
  }
}

export function normalizeHttpUrl(url: string): string {
  try {
    if (url.indexOf('://') === -1) url = 'https://' + url
    const p = new URL(url)
    p.pathname = p.pathname.replace(/\/+/g, '/')
    if (p.pathname.endsWith('/')) p.pathname = p.pathname.slice(0, -1)
    if (p.protocol === 'wss:') {
      p.protocol = 'https:'
    } else if (p.protocol === 'ws:') {
      p.protocol = 'http:'
    }
    if (
      (p.port === '80' && p.protocol === 'http:') ||
      (p.port === '443' && p.protocol === 'https:')
    ) {
      p.port = ''
    }
    p.searchParams.sort()
    p.hash = ''
    return p.toString()
  } catch {
    console.error('Invalid URL:', url)
    return ''
  }
}

export function simplifyUrl(url: string): string {
  return url
    .replace('wss://', '')
    .replace('ws://', '')
    .replace('https://', '')
    .replace('http://', '')
    .replace(/\/$/, '')
}

export function isLocalNetworkUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString)
    const hostname = url.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '')

    // Check if it's localhost or an mDNS .local hostname (e.g. umbrel.local)
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local')
    ) {
      return true
    }

    // Check if it's an IPv4 local network address
    const ipv4Match = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
    if (ipv4Match) {
      const [, a, b] = ipv4Match.map(Number)
      return (
        a === 0 ||
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        a === 127 ||
        (a === 169 && b === 254)
      )
    }

    // IPv4-mapped IPv6 addresses use hexadecimal groups after URL parsing.
    const mappedIpv4 = hostname.match(/^::ffff:([\da-f]+):([\da-f]+)$/)
    if (mappedIpv4) {
      const high = parseInt(mappedIpv4[1], 16)
      const low = parseInt(mappedIpv4[2], 16)
      return isLocalNetworkUrl(`http://${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
    }

    // Check if it's an IPv6 address
    if (hostname.includes(':')) {
      if (hostname === '::1' || hostname === '::') {
        return true // IPv6 loopback address
      }
      if (/^fe[89ab][0-9a-f]:/.test(hostname)) {
        return true // Link-local address
      }
      if (hostname.startsWith('fc') || hostname.startsWith('fd')) {
        return true // Unique local address (ULA)
      }
    }

    return false
  } catch {
    return false // Return false for invalid URLs
  }
}

const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.jxl', '.heic', '.svg']

export function isImage(url: string) {
  return checkFileExtension(url, imageExtensions)
}

export function isMedia(url: string) {
  return checkFileExtension(url, [
    '.mp4',
    '.webm',
    '.ogg',
    '.mov',
    '.mp3',
    '.wav',
    '.flac',
    '.aac',
    '.m4a',
    '.opus',
    '.wma',
    '.3gp'
  ])
}

function checkFileExtension(url: string, extensions: string[]): boolean {
  if (hasBlossomScheme(url)) {
    const reference = parseBlossomUri(url)
    return !!reference && extensions.includes(`.${reference.extension}`)
  }

  try {
    // A base lets us inspect relative paths without a document URL.
    const u = new URL(url.toLowerCase(), 'https://example.invalid')
    if (extensions.some((ext) => u.pathname.endsWith(ext))) {
      return true
    }

    const fileNameParam = u.searchParams.get('filename')?.toLowerCase()
    if (fileNameParam) {
      return extensions.some((ext) => fileNameParam.endsWith(ext))
    }

    return false
  } catch {
    return false
  }
}

export const truncateUrl = (url: string, maxLength: number = 40) => {
  try {
    const urlObj = new URL(url)
    let domain = urlObj.hostname
    let path = urlObj.pathname
    const hasHiddenSuffix = Boolean(urlObj.search || urlObj.hash)

    if (domain.startsWith('www.')) {
      domain = domain.slice(4)
    }

    if (domain.length > maxLength - 3) {
      return domain.slice(0, maxLength - 3) + '...'
    }

    if (!path || path === '/') {
      return domain + (hasHiddenSuffix ? '...' : '')
    }

    if (path.endsWith('/')) {
      path = path.slice(0, -1)
    }

    const u = domain + path

    if (u.length + (hasHiddenSuffix ? 3 : 0) > maxLength) {
      return domain + path.slice(0, maxLength - domain.length - 3) + '...'
    }

    return u + (hasHiddenSuffix ? '...' : '')
  } catch {
    // invalid URL
    let truncated = url
    if (truncated.startsWith('https://')) {
      truncated = truncated.slice(8)
    } else if (truncated.startsWith('http://')) {
      truncated = truncated.slice(7)
    }
    if (truncated.startsWith('www.')) {
      truncated = truncated.slice(4)
    }
    if (truncated.length > maxLength) {
      return truncated.slice(0, maxLength - 3) + '...'
    }
    return truncated
  }
}
