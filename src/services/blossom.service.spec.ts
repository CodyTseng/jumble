import { afterEach, expect, it, vi } from 'vitest'
import blossomCache from './blossom-cache.service'
import blossomService from './blossom.service'
import client from './client.service'

vi.mock('./client.service', () => ({ default: { fetchBlossomServerList: vi.fn() } }))
vi.mock('./blossom-cache.service', () => ({
  default: { hostname: undefined, rewriteUrl: vi.fn() }
}))

const hash = 'a'.repeat(64)
const path = `/${hash}.mp4`
const uploader = 'b'.repeat(64)
const noteAuthor = 'c'.repeat(64)

afterEach(() => {
  vi.mocked(client.fetchBlossomServerList).mockReset()
  vi.mocked(blossomCache.rewriteUrl).mockReset()
  vi.unstubAllGlobals()
})

it('retains source metadata and hands off an ordinary URL without fetching media', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const uri = `blossom:${hash}.mp4?xs=cdn.example.org&as=${uploader}&sz=200000000`
  const metadata = blossomService.getUriMetadata(uri)
  expect(metadata).toEqual({
    hash,
    extension: 'mp4',
    servers: ['cdn.example.org'],
    authors: [uploader],
    size: 200000000
  })
  expect(blossomService.getUriMetadata(uri)).toBe(metadata)
  expect(await blossomService.getValidUrl(uri, noteAuthor)).toBe(`https://cdn.example.org${path}`)
  expect(fetch).not.toHaveBeenCalled()
  expect(client.fetchBlossomServerList).not.toHaveBeenCalled()
})

it('tries remaining xs hints before looking up author lists and shares concurrent retries', async () => {
  const uri = `blossom:${hash}.mp4?xs=first.example.org&xs=second.example.org&as=${uploader}`
  const lists = vi.mocked(client.fetchBlossomServerList)
  lists
    .mockResolvedValueOnce(['https://second.example.org'])
    .mockResolvedValueOnce(['https://author.example.org'])
  const first = await blossomService.getValidUrl(uri, noteAuthor)
  const retry = () => blossomService.tryNextUrl(uri, { pubkey: noteAuthor, failedUrl: first })
  const second = `https://second.example.org${path}`
  expect(await Promise.all([retry(), retry()])).toEqual([second, second])
  expect(lists).not.toHaveBeenCalled()
  const authorUrl = await blossomService.tryNextUrl(uri, { pubkey: noteAuthor, failedUrl: second })
  expect(authorUrl).toBe(`https://author.example.org${path}`)
  expect(lists.mock.calls).toEqual([[uploader], [noteAuthor]])
  blossomService.markAsSuccess(uri, authorUrl!, { pubkey: noteAuthor })
  expect(blossomService.peekValidUrl(uri, noteAuthor)).toBe(authorUrl)
})

it('can discover an uploader directly and applies the HTTP preference per view', async () => {
  const uri = `blossom:${hash}.mp4?as=${uploader}&xs=http://plain.example.org`
  vi.mocked(client.fetchBlossomServerList).mockResolvedValue([
    'ftp://invalid.example.org',
    'https://safe.example.org/path'
  ])
  expect(await blossomService.getValidUrl(uri)).toBe(`https://safe.example.org${path}`)
  expect(await blossomService.getValidUrl(uri, undefined, true)).toBe(
    `http://plain.example.org${path}`
  )
})

it('uses the configured Blossom cache before falling back to the original HTTP URL', async () => {
  const uri = `blossom:${hash}.mp4?xs=origin.example.org`
  const original = `https://origin.example.org${path}`
  const cached = `https://cache.example.org${path}?xs=https%3A%2F%2Forigin.example.org`
  vi.mocked(blossomCache.rewriteUrl).mockReturnValue(cached)
  expect(await blossomService.getValidUrl(uri, noteAuthor)).toBe(cached)
  expect(blossomCache.rewriteUrl).toHaveBeenCalledWith(original, noteAuthor)
  expect(await blossomService.tryNextUrl(uri, { pubkey: noteAuthor, failedUrl: cached })).toBe(
    original
  )
})

it('checks the configured cache for an author-only URI before contacting the author server', async () => {
  const uri = `blossom:${hash}.mp4?as=${uploader}&sz=123`
  const original = `https://uploader.example.org${path}`
  const cached = `https://cache.example.org${path}?xs=https%3A%2F%2Fuploader.example.org`
  vi.mocked(client.fetchBlossomServerList).mockResolvedValue(['https://uploader.example.org'])
  vi.mocked(blossomCache.rewriteUrl).mockReturnValue(cached)
  expect(await blossomService.getValidUrl(uri)).toBe(cached)
  expect(blossomCache.rewriteUrl).toHaveBeenCalledWith(original, uploader)
  expect(await blossomService.tryNextUrl(uri, { failedUrl: cached })).toBe(original)
})
