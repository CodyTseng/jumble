import { kinds, nip19, sortEvents, type Event, type Filter } from 'nostr-tools'
import { withPublicRelays } from './public-events'

// Public post types with a standalone preview. Other note kinds keep the site card.
const PREVIEW_KINDS = [
  kinds.ShortTextNote,
  kinds.Photo,
  kinds.NormalVideo,
  kinds.ShortVideo,
  kinds.LongFormArticle
]
const HEX_ID = /^[0-9a-f]{64}$/i
const IMAGE_EXTENSION = /\.(?:avif|gif|jpe?g|png|webp)$/i

export type PreviewRoute = 'note' | 'profile'

export function shareFilter(route: PreviewRoute, id: string): Filter | undefined {
  if (id.length > 1500) return
  if (HEX_ID.test(id)) {
    return route === 'profile'
      ? profileFilter(id.toLowerCase())
      : { kinds: PREVIEW_KINDS, ids: [id.toLowerCase()], limit: 1 }
  }
  try {
    const { type, data } = nip19.decode(id)
    if (route === 'profile') {
      if (type === 'npub' && HEX_ID.test(data)) return profileFilter(data)
      if (type === 'nprofile' && HEX_ID.test(data.pubkey)) return profileFilter(data.pubkey)
      return
    }
    if (type === 'note' && HEX_ID.test(data)) {
      return { kinds: PREVIEW_KINDS, ids: [data], limit: 1 }
    }
    if (type === 'nevent' && HEX_ID.test(data.id)) {
      return { kinds: PREVIEW_KINDS, ids: [data.id], limit: 1 }
    }
    if (type === 'naddr' && data.kind === kinds.LongFormArticle && HEX_ID.test(data.pubkey)) {
      return { kinds: [data.kind], authors: [data.pubkey], '#d': [data.identifier], limit: 1 }
    }
  } catch {
    // Invalid share identifiers keep the static card.
  }
}

function profileFilter(pubkey: string): Filter {
  return { kinds: [kinds.Metadata], authors: [pubkey], limit: 1 }
}

function isHidden(event: Event) {
  return event.tags.some(
    ([name, value]) =>
      name === 'content-warning' ||
      name === '-' ||
      (name === 't' && value?.toLowerCase() === 'nsfw') ||
      (name === 'expiration' && Number(value) <= Date.now() / 1000)
  )
}

function deletionFilters(event: Event): Filter[] {
  const base = { kinds: [kinds.EventDeletion], authors: [event.pubkey], limit: 1 }
  const filters: Filter[] = [{ ...base, '#e': [event.id] }]
  const addressable = kinds.isAddressableKind(event.kind)
  if (addressable || kinds.isReplaceableKind(event.kind)) {
    const identifier = addressable ? (event.tags.find(([name]) => name === 'd')?.[1] ?? '') : ''
    filters.push({
      ...base,
      since: event.created_at,
      '#a': [`${event.kind}:${event.pubkey}:${identifier}`]
    })
  }
  return filters
}

function text(value: unknown, limit: number) {
  if (typeof value !== 'string') return undefined
  const normalized = value.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  if (!normalized) return undefined
  const characters = Array.from(normalized)
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : normalized
}

function imageUrl(value: unknown, requireExtension = false) {
  if (typeof value !== 'string' || value.length > 2048) return undefined
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      /\.[a-z]{2,}$/i.test(url.hostname) &&
      !/\.(?:local|localhost|internal|test|invalid|onion)$/i.test(url.hostname) &&
      (!requireExtension || IMAGE_EXTENSION.test(url.pathname))
    ) {
      return url.href
    }
  } catch {
    // Ignore invalid image URLs.
  }
}

function profileMetadata(event?: Event) {
  if (!event || isHidden(event)) return undefined
  try {
    const profile = JSON.parse(event.content)
    const title = text(profile.display_name, 80) ?? text(profile.name, 80)
    const description = text(profile.about, 240)
    const image = imageUrl(profile.picture)
    if (title || description || image)
      return { title: title ?? 'Nostr profile', description, image }
  } catch {
    // Invalid profile metadata is optional for notes and falls back for profile URLs.
  }
}

export function findMetadata(route: PreviewRoute, filter: Filter) {
  return withPublicRelays(async (readEvents) => {
    const primary = await readEvents([filter])
    const [event] = sortEvents(primary ?? [])
    if (!event || isHidden(event)) return

    const filters = deletionFilters(event)
    if (route === 'note') filters.push(profileFilter(event.pubkey))
    const related = await readEvents(filters)
    if (!related || related.some(({ kind }) => kind === kinds.EventDeletion)) return
    if (route === 'profile') {
      const profile = profileMetadata(event)
      if (profile) return { ...profile, title: profile.title ?? 'Nostr profile' }
      return
    }

    const [author] = sortEvents(related)
    const authorName = profileMetadata(author)?.title
    const authorDeletions = authorName ? await readEvents(deletionFilters(author)) : undefined
    return noteMetadata(event, authorDeletions?.length === 0 ? authorName : undefined)
  })
}

function noteMetadata(event: Event, authorName?: string) {
  const article = event.kind === kinds.LongFormArticle
  const title = article ? text(event.tags.find(([name]) => name === 'title')?.[1], 100) : undefined
  const summary = article
    ? text(event.tags.find(([name]) => name === 'summary')?.[1], 240)
    : undefined
  const urls = event.content.match(/https:\/\/[^\s<>"`]+/gu) ?? []
  const imageInText = urls.find((url) => imageUrl(url, true))
  const imageFromTags = event.tags
    .filter(([name]) => name === 'imeta')
    .map((tag) => tag.find((entry) => entry.startsWith('url '))?.slice(4))
    .find((url) => imageUrl(url, true))
  const image =
    (article ? imageUrl(event.tags.find(([name]) => name === 'image')?.[1]) : undefined) ??
    imageUrl(imageFromTags ?? imageInText, true)
  const content = imageInText ? event.content.replace(imageInText, '') : event.content
  const description = summary ?? text(content, 240)
  if (!title && !description && !image) return
  return {
    title: title ?? (authorName ? `${authorName} on Jumble` : 'Note on Jumble'),
    description,
    image
  }
}
