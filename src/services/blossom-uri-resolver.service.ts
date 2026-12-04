import { parseBlossomUri } from '@/lib/blossom-uri'
import { getSafeExternalUrl, isInsecureUrl } from '@/lib/url'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import client from './client.service'

const MAX_BLOB_BYTES = 100 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30_000
type BlossomReference = NonNullable<ReturnType<typeof parseBlossomUri>>

function candidateUrls(server: string, path: string, allowInsecure: boolean) {
  const origins = /^[a-z][a-z\d+.-]*:\/\//i.test(server)
    ? [server]
    : [`https://${server}`, `http://${server}`]

  return origins.flatMap((origin) => {
    const safeUrl = getSafeExternalUrl(origin)
    if (!safeUrl || (!allowInsecure && isInsecureUrl(safeUrl))) return []
    const url = new URL(safeUrl)
    if (url.username || url.password) return []
    return [new URL(path, url.origin).href]
  })
}

async function downloadVerifiedBlob(
  url: string,
  { hash, size }: BlossomReference,
  allowInsecure: boolean,
  signal: AbortSignal
): Promise<Blob | undefined> {
  // Aborting the request also cancels unread response data on rejected candidates.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, controller.signal])
    })
    if (!response.ok || !response.body || (!allowInsecure && isInsecureUrl(response.url))) {
      return
    }

    const length = Number(response.headers.get('Content-Length'))
    const encoding = response.headers.get('Content-Encoding')
    // Cross-origin responses may hide Content-Encoding while exposing the compressed length.
    const unencoded = encoding === 'identity' || (!encoding && response.type !== 'cors')
    if (length > MAX_BLOB_BYTES || (length && size && unencoded && length !== size)) {
      return
    }

    const rawType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
    const type =
      rawType && /^(image|audio|video)\//.test(rawType) ? rawType : 'application/octet-stream'
    const reader = response.body.getReader()
    const digest = sha256.create()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let received = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.length
        if (received > (size ?? MAX_BLOB_BYTES)) return
        digest.update(value)
        chunks.push(value)
      }
      if ((size && received !== size) || bytesToHex(digest.digest()) !== hash) return
      return new Blob(chunks, { type })
    } finally {
      reader.releaseLock()
    }
  } catch {
    // A failed or inaccessible candidate leaves the remaining hints available.
    return
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

async function resolveBlob(
  src: string,
  pubkey: string | undefined,
  allowInsecure: boolean,
  signal: AbortSignal
) {
  const reference = parseBlossomUri(src)
  if (!reference || (reference.size && reference.size > MAX_BLOB_BYTES)) return

  const { hash, extension, servers, authors } = reference
  const tried = new Set<string>()
  const tryServers = async (hints: string[]) => {
    for (const hint of hints) {
      for (const url of candidateUrls(hint, `/${hash}.${extension}`, allowInsecure)) {
        if (signal.aborted) return
        if (tried.has(url)) continue
        tried.add(url)
        const blob = await downloadVerifiedBlob(url, reference, allowInsecure, signal)
        if (blob) return blob
      }
    }
  }

  const hintedBlob = await tryServers(servers)
  if (hintedBlob) return hintedBlob

  for (const author of new Set(pubkey ? [...authors, pubkey] : authors)) {
    if (signal.aborted) return
    const authorServers = await client.fetchBlossomServerList(author).catch(() => [])
    const blob = await tryServers(authorServers)
    if (blob) return blob
  }
}

type ActiveDownload = {
  users: number
  url?: string
  controller: AbortController
  result: Promise<string | undefined>
}

const downloads = new Map<string, ActiveDownload>()

// Media elements must play the verified bytes, even if the remote URL changes
// later. Share the object URL for as long as any view needs it.
export function acquireBlossomUri(src: string, pubkey: string | undefined, allowInsecure: boolean) {
  const key = JSON.stringify([src, pubkey, allowInsecure])
  let download = downloads.get(key)
  if (!download) {
    const controller = new AbortController()
    const entry: ActiveDownload = {
      users: 0,
      controller,
      result: resolveBlob(src, pubkey, allowInsecure, controller.signal)
        .then((blob) => {
          if (blob && !controller.signal.aborted) entry.url = URL.createObjectURL(blob)
          return entry.url
        })
        .catch(() => undefined)
    }
    downloads.set(key, entry)
    download = entry
  }

  const entry = download
  entry.users++
  return {
    result: entry.result,
    release() {
      entry.users--
      if (entry.users > 0) return
      downloads.delete(key)
      entry.controller.abort()
      if (entry.url) URL.revokeObjectURL(entry.url)
    }
  }
}
