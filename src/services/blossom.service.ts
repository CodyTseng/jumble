import { hasBlossomScheme, parseBlossomUri } from '@/lib/blossom-uri'
import { BoundedMap } from '@/lib/bounded-map'
import { getSafeExternalUrl, isInsecureUrl } from '@/lib/url'
import blossomCache from '@/services/blossom-cache.service'
import client from '@/services/client.service'
import { getHashFromURL } from 'blossom-client-sdk'

const URI_RETRY_DELAY_MS = 60_000

type BlossomMetadata = NonNullable<ReturnType<typeof parseBlossomUri>>
type BlossomSource = { pubkey?: string; allowInsecure?: boolean; failedUrl?: string }

function* urlsFromServers(servers: string[], path: string, allowInsecure: boolean) {
  for (const server of servers) {
    const origins = /^[a-z][a-z\d+.-]*:\/\//i.test(server)
      ? [server]
      : [`https://${server}`, `http://${server}`]
    for (const origin of origins) {
      const safeUrl = getSafeExternalUrl(origin)
      if (!safeUrl || (!allowInsecure && isInsecureUrl(safeUrl))) continue
      const url = new URL(safeUrl)
      if (!url.username && !url.password) yield new URL(path, url.origin).href
    }
  }
}

async function* discoverUrls(
  { hash, extension, servers, authors }: BlossomMetadata,
  pubkey: string | undefined,
  allowInsecure: boolean
) {
  const path = `/${hash}.${extension}`
  yield* urlsFromServers(servers, path, allowInsecure)
  for (const author of new Set(pubkey ? [...authors, pubkey] : authors)) {
    const serverList = await client.fetchBlossomServerList(author).catch(() => [])
    yield* urlsFromServers(serverList, path, allowInsecure)
  }
}

async function* discoverWithCache(
  metadata: BlossomMetadata,
  pubkey: string | undefined,
  allowInsecure: boolean
) {
  let first = true
  const cacheAuthor = pubkey ?? metadata.authors[0]
  for await (const url of discoverUrls(metadata, pubkey, allowInsecure)) {
    if (first && cacheAuthor) {
      const cached = blossomCache.rewriteUrl(url, cacheAuthor)
      if (cached && (allowInsecure || !isInsecureUrl(cached))) yield cached
    }
    first = false
    yield url
  }
}

type UriSelection = {
  candidates: AsyncGenerator<string>
  nextBySource: Map<string | undefined, Promise<string | null>>
  tried: Set<string>
  validUrl?: string
  exhaustedAt?: number
}

class BlossomService {
  static instance: BlossomService
  private cacheMap = new BoundedMap<
    string,
    {
      pubkey?: string
      resolve: (url: string) => void
      promise: Promise<string>
      tried: Set<string>
      url: string
      validUrl?: string
    }
  >({ maxSize: 2_000 })

  private uriMetadata = new BoundedMap<string, BlossomMetadata>({ maxSize: 2_000 })
  private uriSelections = new BoundedMap<string, UriSelection>({ maxSize: 2_000 })

  getUriMetadata(uri: string) {
    const cached = this.uriMetadata.get(uri)
    if (cached) return cached
    const metadata = parseBlossomUri(uri)
    if (metadata) this.uriMetadata.set(uri, metadata)
    return metadata
  }

  private async selectUriUrl(
    uri: string,
    { pubkey, allowInsecure = false, failedUrl }: BlossomSource
  ) {
    const key = this.uriKey(uri, pubkey, allowInsecure)
    let selection = this.uriSelections.get(key)
    if (
      !failedUrl &&
      selection?.exhaustedAt !== undefined &&
      Date.now() - selection.exhaustedAt >= URI_RETRY_DELAY_MS
    ) {
      selection = undefined
    }
    if (!selection) {
      const metadata = this.getUriMetadata(uri)
      if (!metadata) return null
      selection = {
        candidates: discoverWithCache(metadata, pubkey, allowInsecure),
        nextBySource: new Map(),
        tried: new Set()
      }
      this.uriSelections.set(key, selection)
    }
    if (selection.validUrl && selection.validUrl !== failedUrl) return selection.validUrl
    selection.validUrl = undefined

    // A thumbnail and its lightbox can report the same failure independently.
    // Share the retry so both consumers advance to the same candidate.
    const pending = selection.nextBySource.get(failedUrl)
    if (pending) return pending
    const next = this.nextUriCandidate(selection)
    selection.nextBySource.set(failedUrl, next)
    return next
  }

  private async nextUriCandidate(selection: UriSelection) {
    while (true) {
      const { value: url, done } = await selection.candidates.next()
      if (done) {
        selection.exhaustedAt = Date.now()
        return null
      }
      if (selection.tried.has(url)) continue
      selection.tried.add(url)
      return url
    }
  }

  private uriKey(uri: string, pubkey?: string, allowInsecure = false) {
    return JSON.stringify([uri, pubkey, allowInsecure])
  }

  constructor() {
    if (!BlossomService.instance) {
      BlossomService.instance = this
    }
    return BlossomService.instance
  }

  peekValidUrl(url: string, pubkey?: string, allowInsecure = false): string | undefined {
    if (hasBlossomScheme(url)) {
      return this.uriSelections.get(this.uriKey(url, pubkey, allowInsecure))?.validUrl
    }
    if (!pubkey) return url
    const cache = this.cacheMap.get(url)
    if (cache?.validUrl) {
      return cache.validUrl
    }
    const localUrl = blossomCache.rewriteUrl(url, pubkey)
    return localUrl ?? url
  }

  async getValidUrl(
    url: string,
    pubkey?: string,
    allowInsecure = false
  ): Promise<string | undefined> {
    if (hasBlossomScheme(url)) {
      return (await this.selectUriUrl(url, { pubkey, allowInsecure })) ?? undefined
    }
    if (!pubkey) return url
    const cache = this.cacheMap.get(url)
    if (cache) {
      return cache.validUrl ?? cache.url
    }

    let resolveFunc: (url: string) => void
    const promise = new Promise<string>((resolve) => {
      resolveFunc = resolve
    })
    const tried = new Set<string>()

    const localUrl = blossomCache.rewriteUrl(url, pubkey)
    if (localUrl) {
      this.cacheMap.set(url, { pubkey, resolve: resolveFunc!, promise, tried, url: localUrl })
      const cacheHostname = blossomCache.hostname
      if (cacheHostname) {
        tried.add(cacheHostname)
      }
      return localUrl
    }

    this.cacheMap.set(url, { pubkey, resolve: resolveFunc!, promise, tried, url })
    try {
      const u = new URL(url)
      tried.add(u.hostname)
    } catch {
      // ignore
    }
    return url
  }

  async tryNextUrl(originalUrl: string, source: BlossomSource = {}): Promise<string | null> {
    if (hasBlossomScheme(originalUrl)) return this.selectUriUrl(originalUrl, source)
    const entry = this.cacheMap.get(originalUrl)
    if (!entry) {
      return null
    }

    if (entry.validUrl) {
      return entry.validUrl
    }

    const { pubkey, tried, resolve } = entry
    let oldImageUrl: URL | undefined
    let hash: string | null = null
    try {
      oldImageUrl = new URL(originalUrl)
      hash = getHashFromURL(oldImageUrl)
    } catch (error) {
      console.error('Invalid image URL:', error)
    }

    if (oldImageUrl && !tried.has(oldImageUrl.hostname)) {
      tried.add(oldImageUrl.hostname)
      return originalUrl
    }

    if (!pubkey || !hash || !oldImageUrl) {
      resolve(originalUrl)
      return null
    }

    const ext = oldImageUrl.pathname.match(/\.\w+$/i)

    const blossomServerList = await client.fetchBlossomServerList(pubkey)
    const urls = blossomServerList
      .map((server) => {
        try {
          return new URL(server)
        } catch (error) {
          console.error('Invalid Blossom server URL:', server, error)
          return undefined
        }
      })
      .filter((url) => !!url && !tried.has(url.hostname))
    const nextUrl = urls[0]
    if (!nextUrl) {
      resolve(originalUrl)
      return null
    }

    tried.add(nextUrl.hostname)
    nextUrl.pathname = '/' + hash + ext
    return nextUrl.toString()
  }

  markAsSuccess(originalUrl: string, successUrl: string, source: BlossomSource = {}) {
    if (hasBlossomScheme(originalUrl)) {
      const selection = this.uriSelections.get(
        this.uriKey(originalUrl, source.pubkey, source.allowInsecure)
      )
      if (selection) selection.validUrl = successUrl
      return
    }
    const entry = this.cacheMap.get(originalUrl)
    if (!entry) {
      this.cacheMap.set(originalUrl, {
        resolve: () => {},
        promise: Promise.resolve(successUrl),
        tried: new Set<string>(),
        url: successUrl,
        validUrl: successUrl
      })
      return
    }

    entry.resolve(successUrl)
    entry.validUrl = successUrl
  }
}

const instance = new BlossomService()
export default instance
