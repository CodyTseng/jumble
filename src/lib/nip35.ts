import type { Event } from 'nostr-tools'

export function getTorrentTitle({ tags }: Event) {
  return (
    tags.find(([name]) => name === 'title')?.[1]?.trim() ||
    tags.find(([name, path]) => name === 'file' && path?.trim())?.[1]
  )
}

export function getTorrentMetadata(event: Event) {
  const title = getTorrentTitle(event)
  const hash = event.tags.find(([name]) => name === 'x')?.[1]?.trim()
  const files = event.tags
    .filter(([name, path]) => name === 'file' && path?.trim())
    .map(([, path, size]) => ({
      path,
      size: /^\d+$/.test(size) && Number.isSafeInteger(Number(size)) ? Number(size) : undefined
    }))
  const total = files.reduce((sum, file) => sum + (file.size ?? NaN), 0)

  // A v1 info hash is 20 bytes, written as hex or base32.
  let magnet: string | undefined
  if (hash && /^(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(hash)) {
    const params = new URLSearchParams()
    if (title) params.set('dn', title)
    for (const [name, url] of event.tags) {
      if (name === 'tracker' && /^(?:https?|udp|wss?):\/\//i.test(url)) {
        params.append('tr', url)
      }
    }
    magnet = `magnet:?xt=urn:btih:${hash}`
    const query = params.toString().replaceAll('+', '%20')
    if (query) magnet += `&${query}`
  }
  return {
    title,
    files,
    total: files.length && Number.isSafeInteger(total) ? total : undefined,
    magnet
  }
}
