import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acquireBlossomUri } from './blossom-uri-resolver.service'
import client from './client.service'

vi.mock('./client.service', () => ({
  default: { fetchBlossomServerList: vi.fn() }
}))

const data = 'verified media payload'
const hash = createHash('sha256').update(data).digest('hex')
const path = `/${hash}.mp4`
const ref = `blossom:${hash}.mp4`
const author = 'a'.repeat(64)
const fallbackAuthor = 'b'.repeat(64)
const mockFetch = vi.fn<typeof fetch>()
const fetchServerList = vi.mocked(client.fetchBlossomServerList)
const media = (body = data) => new Response(body, { headers: { 'Content-Type': 'video/mp4' } })

beforeEach(() => {
  mockFetch.mockReset()
  fetchServerList.mockReset()
  fetchServerList.mockResolvedValue([])
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Blossom URI resolution', () => {
  it('uses the verified response bytes and shares a download while a view needs it', async () => {
    mockFetch.mockResolvedValueOnce(media('orified media payload')).mockResolvedValueOnce(media())
    const create = vi.spyOn(URL, 'createObjectURL')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const uri = `${ref}?xs=example.com&xs=https%3A%2F%2Fcdn.example.net%2Fpath&sz=${data.length}`
    const gallery = acquireBlossomUri(uri, author, false)
    const inline = acquireBlossomUri(uri, author, false)

    try {
      const url = await gallery.result
      expect(await inline.result).toBe(url)
      expect(url).toMatch(/^blob:/)
      const blob = create.mock.calls[0][0]
      if (!(blob instanceof Blob)) throw new Error('Expected verified bytes in a Blob')
      expect(blob.type).toBe('video/mp4')
      expect(await blob.text()).toBe(data)
      expect(create).toHaveBeenCalledTimes(1)
      expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
        `https://example.com${path}`,
        `https://cdn.example.net${path}`
      ])
      expect(mockFetch.mock.calls[0][1]).toMatchObject({
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      })
      expect(fetchServerList).not.toHaveBeenCalled()
    } finally {
      gallery.release()
      expect(revoke).not.toHaveBeenCalled()
      inline.release()
    }

    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('uses URI authors in order and falls back to the note author without retrying duplicate servers', async () => {
    const first = 'c'.repeat(64)
    fetchServerList
      .mockResolvedValueOnce(['https://missing.example'])
      .mockRejectedValueOnce(new Error('Relay unavailable'))
      .mockResolvedValueOnce(['https://author.example'])
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(media())
    const download = acquireBlossomUri(
      `${ref}?xs=missing.example&as=${author}&as=${first}&as=${author}`,
      fallbackAuthor,
      false
    )
    try {
      expect(await download.result).toMatch(/^blob:/)
      expect(fetchServerList.mock.calls).toEqual([[author], [first], [fallbackAuthor]])
      expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
        `https://missing.example${path}`,
        `https://author.example${path}`
      ])
    } finally {
      download.release()
    }
  })

  it('rejects a wrong size even when the hash matches and the length header is absent', async () => {
    const create = vi.spyOn(URL, 'createObjectURL')
    mockFetch.mockResolvedValueOnce(media())
    const download = acquireBlossomUri(
      `${ref}?xs=example.com&sz=${data.length + 1}`,
      undefined,
      false
    )
    try {
      expect(await download.result).toBeUndefined()
      expect(create).not.toHaveBeenCalled()
    } finally {
      download.release()
    }
  })

  it('skips unsupported schemes, credentials and disallowed HTTP', async () => {
    const download = acquireBlossomUri(
      `${ref}?xs=ftp://example.com&xs=https://name:password@example.com&xs=http://example.com`,
      undefined,
      false
    )
    try {
      expect(await download.result).toBeUndefined()
      expect(mockFetch).not.toHaveBeenCalled()
    } finally {
      download.release()
    }
  })

  it('tries HTTP after HTTPS if the preference permits it', async () => {
    const uri = `${ref}?xs=example.com`
    mockFetch
      .mockRejectedValueOnce(new TypeError('HTTPS unavailable'))
      .mockResolvedValueOnce(media())
    const download = acquireBlossomUri(uri, undefined, true)
    try {
      expect(await download.result).toMatch(/^blob:/)
      expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
        `https://example.com${path}`,
        `http://example.com${path}`
      ])
    } finally {
      download.release()
    }
  })

  it('cancels an abandoned download before handing its result to a player', async () => {
    let complete: (response: Response) => void
    mockFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    const create = vi.spyOn(URL, 'createObjectURL')
    const download = acquireBlossomUri(`${ref}?xs=example.com`, undefined, false)
    download.release()
    expect(mockFetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    complete!(media())
    expect(await download.result).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
  })

  it('skips downloads above the size limit', async () => {
    const download = acquireBlossomUri(`${ref}?xs=example.com&sz=104857601`, undefined, false)
    try {
      expect(await download.result).toBeUndefined()
      expect(mockFetch).not.toHaveBeenCalled()
    } finally {
      download.release()
    }
  })
})
