import { minePow } from '@/lib/event'
import type { PublishAttempt } from '@/lib/publish-attempt'
import client from '@/services/client.service'
import indexedDb from '@/services/indexed-db.service'
import { ISigner } from '@/types'
import type { VerifiedEvent } from 'nostr-tools'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import postDraftService, { TSendInput } from './post-draft.service'

vi.mock('@/lib/draft-event', () => ({ deleteDraftEventCache: vi.fn() }))
vi.mock('@/lib/event', () => ({ minePow: vi.fn() }))
vi.mock('@/services/client.service', () => ({
  default: { determineTargetRelays: vi.fn(), publishEvent: vi.fn() }
}))
vi.mock('@/services/indexed-db.service', () => ({
  default: { putPostDraft: vi.fn(), deletePostDraft: vi.fn() }
}))
vi.mock('@/services/thread.service', () => ({
  default: { addRepliesToThread: vi.fn() }
}))

const signed = {
  id: 'event-id',
  pubkey: 'a'.repeat(64),
  sig: 'signature',
  kind: 1,
  created_at: 1,
  content: 'Hello',
  tags: []
} as unknown as VerifiedEvent

function input(id: string, minPow: number): TSendInput {
  return {
    id,
    pubkey: signed.pubkey,
    createdAt: 1,
    draftEvent: { kind: 1, created_at: 1, content: 'Hello', tags: [] },
    minPow,
    signer: { signEvent: vi.fn().mockResolvedValue(signed) } as unknown as ISigner
  }
}

function send(draft: TSendInput) {
  let attempt!: PublishAttempt
  const onStart = (event: Event) => {
    attempt = (event as CustomEvent).detail.attempt
  }
  postDraftService.addEventListener('publish-start', onStart, { once: true })
  const result = postDraftService.send(draft.id, async () => draft)
  return { result, attempt }
}

describe('post PoW progress', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(client.determineTargetRelays).mockResolvedValue(['wss://relay.example'])
    vi.mocked(client.publishEvent).mockResolvedValue(undefined)
  })

  it('shows the difficulty while mining and clears it before signing and publishing', async () => {
    const first = input('mining', 20)
    let finishMining!: (event: Awaited<ReturnType<typeof minePow>>) => void
    vi.mocked(minePow).mockReturnValue(
      new Promise((resolve) => {
        finishMining = resolve
      })
    )
    const { result, attempt } = send(first)
    await vi.waitFor(() => expect(attempt.difficulty).toBe(20))
    expect(first.signer.signEvent).not.toHaveBeenCalled()
    expect(client.publishEvent).not.toHaveBeenCalled()

    // A separate post must not inherit this post's mining status.
    const other = send(input('without-pow', 0))
    await other.result
    expect(attempt.difficulty).toBe(20)
    expect(other.attempt.difficulty).toBeUndefined()

    vi.mocked(first.signer.signEvent).mockImplementation(async () => {
      expect(attempt.difficulty).toBeUndefined()
      return signed
    })
    finishMining(signed)
    await result
    expect(first.signer.signEvent).toHaveBeenCalledWith(signed, expect.any(AbortSignal))
    expect(client.publishEvent).toHaveBeenCalledTimes(2)
  })

  it('clears mining status and rejects the toast promise when mining fails', async () => {
    const draft = input('failed-mining', 24)
    vi.mocked(minePow).mockRejectedValue(new Error('Mining failed'))
    let toastPromise: Promise<unknown> | undefined
    const onStart = (event: Event) => {
      toastPromise = (event as CustomEvent).detail.promise
      void toastPromise?.catch(() => {})
    }
    postDraftService.addEventListener('publish-start', onStart)
    try {
      const { result, attempt } = send(draft)
      await result
      await expect(toastPromise).rejects.toThrow('Mining failed')
      expect(attempt.difficulty).toBeUndefined()
      expect(draft.signer.signEvent).not.toHaveBeenCalled()
      expect(client.publishEvent).not.toHaveBeenCalled()
    } finally {
      postDraftService.removeEventListener('publish-start', onStart)
    }
  })
})

describe('parallel post signing and relay lookup', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(client.determineTargetRelays).mockResolvedValue(['wss://relay.example'])
    vi.mocked(client.publishEvent).mockResolvedValue(undefined)
  })

  it('requests signing while relay lookup is pending and waits for relays before publishing', async () => {
    const draft = input('slow-relays', 0)
    let finishLookup!: (relays: string[]) => void
    vi.mocked(client.determineTargetRelays).mockReturnValue(
      new Promise((resolve) => {
        finishLookup = resolve
      })
    )

    const { result } = send(draft)
    await vi.waitFor(() =>
      expect(draft.signer.signEvent).toHaveBeenCalledWith(draft.draftEvent, expect.any(AbortSignal))
    )
    await Promise.resolve()
    expect(indexedDb.putPostDraft).not.toHaveBeenCalled()
    expect(client.publishEvent).not.toHaveBeenCalled()

    finishLookup(['wss://target.example'])
    await result
    expect(indexedDb.putPostDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'pending',
        signedEvent: signed,
        targetRelays: ['wss://target.example']
      })
    )
    expect(client.publishEvent).toHaveBeenCalledWith(['wss://target.example'], signed)
  })

  it('looks up relays while signing is pending and waits for the signature before publishing', async () => {
    const draft = input('slow-signing', 0)
    let finishSigning!: (event: VerifiedEvent) => void
    vi.mocked(draft.signer.signEvent).mockReturnValue(
      new Promise((resolve) => {
        finishSigning = resolve
      })
    )

    const { result } = send(draft)
    await vi.waitFor(() =>
      expect(client.determineTargetRelays).toHaveBeenCalledWith(
        { ...draft.draftEvent, pubkey: draft.pubkey },
        draft.publishOptions
      )
    )
    await Promise.resolve()
    expect(client.publishEvent).not.toHaveBeenCalled()

    finishSigning(signed)
    await result
    expect(client.publishEvent).toHaveBeenCalledWith(['wss://relay.example'], signed)
  })

  it('restores an editable draft when cancelled while a signer is still responding', async () => {
    const draft = input('cancel-from-toast', 0)
    await postDraftService.saveDraft({ id: draft.id, pubkey: draft.pubkey } as Parameters<
      typeof postDraftService.saveDraft
    >[0])
    let finishSigning!: (event: VerifiedEvent) => void
    vi.mocked(draft.signer.signEvent).mockReturnValue(
      new Promise((resolve) => {
        finishSigning = resolve
      })
    )
    const { result, attempt } = send(draft)
    await vi.waitFor(() => expect(draft.signer.signEvent).toHaveBeenCalledOnce())

    expect(postDraftService.list(draft.pubkey, 'draft')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: draft.id })])
    )
    expect(postDraftService.isSending(draft.id)).toBe(true)
    expect(attempt.cancel()).toBe(true)
    expect(postDraftService.isSending(draft.id)).toBe(false)

    finishSigning(signed)
    await result
    expect(postDraftService.get(draft.id)?.status).toBe('draft')
    expect(client.publishEvent).not.toHaveBeenCalled()
  })

  it('keeps sending once the signed event has entered the outbox', async () => {
    const draft = input('already-committed', 0)
    const composingAccount = 'b'.repeat(64)
    await postDraftService.saveDraft({ id: draft.id, pubkey: composingAccount } as Parameters<
      typeof postDraftService.saveDraft
    >[0])
    let finishPublishing!: () => void
    vi.mocked(client.publishEvent).mockReturnValue(
      new Promise((resolve) => {
        finishPublishing = resolve
      })
    )
    const { result, attempt } = send(draft)

    await vi.waitFor(() => expect(client.publishEvent).toHaveBeenCalledOnce())
    expect(attempt.cancel()).toBe(false)
    expect(postDraftService.isSending(draft.id)).toBe(true)
    expect(postDraftService.list(composingAccount, 'pending')).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: draft.id })])
    )
    expect(postDraftService.list(draft.pubkey, 'pending')).toHaveLength(0)

    finishPublishing()
    await result
    expect(postDraftService.get(draft.id)).toBeUndefined()
  })

  it('does not publish after signing is cancelled, even if relay lookup fails later', async () => {
    const draft = input('cancelled-signing', 0)
    let failLookup!: (error: Error) => void
    vi.mocked(client.determineTargetRelays).mockReturnValue(
      new Promise((_, reject) => {
        failLookup = reject
      })
    )
    vi.mocked(draft.signer.signEvent).mockRejectedValue(new Error('Signing cancelled'))
    let toastPromise: Promise<unknown> | undefined
    const onStart = (event: Event) => {
      toastPromise = (event as CustomEvent).detail.promise
      void toastPromise?.catch(() => {})
    }
    postDraftService.addEventListener('publish-start', onStart)
    try {
      await send(draft).result
      await expect(toastPromise).rejects.toThrow('Signing cancelled')
      failLookup(new Error('Relay lookup failed'))
      await Promise.resolve()
      expect(indexedDb.putPostDraft).not.toHaveBeenCalled()
      expect(client.publishEvent).not.toHaveBeenCalled()
    } finally {
      postDraftService.removeEventListener('publish-start', onStart)
    }
  })
})

it('keeps an editable draft when the signer returns an event without tags', async () => {
  vi.resetAllMocks()
  vi.mocked(client.determineTargetRelays).mockResolvedValue(['wss://relay.example'])
  const draft = input('invalid-signer-result', 0)
  await postDraftService.saveDraft({ id: draft.id, pubkey: draft.pubkey } as Parameters<
    typeof postDraftService.saveDraft
  >[0])
  vi.mocked(indexedDb.putPostDraft).mockClear()
  const incomplete = { ...signed, tags: undefined }
  vi.mocked(draft.signer.signEvent).mockResolvedValue(incomplete as unknown as VerifiedEvent)
  let result: Promise<unknown> | undefined
  const onStart = (event: Event) => {
    result = (event as CustomEvent).detail.promise
    void result?.catch(() => {})
  }
  postDraftService.addEventListener('publish-start', onStart)
  try {
    await send(draft).result
    await expect(result).rejects.toThrow('Signer returned an invalid event')
    expect(postDraftService.get(draft.id)?.status).toBe('draft')
    expect(indexedDb.putPostDraft).not.toHaveBeenCalled()
    expect(client.publishEvent).not.toHaveBeenCalled()
  } finally {
    postDraftService.removeEventListener('publish-start', onStart)
  }
})
