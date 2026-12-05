import { ExtendedKind } from '@/constants'
import { kinds, nip19, type NostrEvent } from 'nostr-tools'
import { describe, expect, it, vi } from 'vitest'
import { getNotificationFilterType, notificationFilter } from './notification'

vi.mock('@/services/client.service', () => ({ default: {} }))

const currentPubkey = '1'.repeat(64)

function createEvent({
  kind = kinds.Reaction,
  tags = [],
  content = '+'
}: {
  kind?: number
  tags?: string[][]
  content?: string
} = {}): NostrEvent {
  return {
    id: '2'.repeat(64),
    pubkey: '3'.repeat(64),
    created_at: 1,
    kind,
    tags,
    content,
    sig: '4'.repeat(128)
  }
}

function filter(
  event: NostrEvent,
  pubkey: string | null = currentPubkey,
  mutedNoteKeys?: ReadonlySet<string>
) {
  return notificationFilter(event, {
    pubkey,
    mutePubkeySet: new Set(),
    mutedNoteKeys,
    meetsMinTrustScore: async () => true,
    validateZapReceipt: async () => true
  })
}

describe('notificationFilter', () => {
  it('keeps NIP-22 replies to the root author unless indirect notifications are hidden', async () => {
    const tags = [
      ['P', currentPubkey],
      ['p', '4'.repeat(64)]
    ]
    const indirect = createEvent({ kind: ExtendedKind.COMMENT, tags, content: 'Reply' })
    const direct = createEvent({
      kind: ExtendedKind.COMMENT,
      tags: [...tags, ['p', currentPubkey]]
    })
    const mention = {
      ...indirect,
      id: '7'.repeat(64),
      content: `nostr:${nip19.npubEncode(currentPubkey)}`
    }
    const options = {
      pubkey: currentPubkey,
      mutePubkeySet: new Set<string>(),
      meetsMinTrustScore: async () => true,
      validateZapReceipt: async () => true
    }

    await expect(notificationFilter(indirect, options)).resolves.toBe(true)
    await expect(notificationFilter(indirect, { ...options, hideIndirect: true })).resolves.toBe(
      false
    )
    await expect(notificationFilter(direct, { ...options, hideIndirect: true })).resolves.toBe(true)
    await expect(notificationFilter(mention, { ...options, hideIndirect: true })).resolves.toBe(
      true
    )
  })

  describe('hiding indirect notifications', () => {
    const targetId = 'a'.repeat(64)
    const owner = {
      ...createEvent({ kind: kinds.ShortTextNote }),
      id: targetId,
      pubkey: currentPubkey
    }
    const options = {
      pubkey: currentPubkey,
      mutePubkeySet: new Set<string>(),
      hideIndirect: true,
      meetsMinTrustScore: async () => true,
      validateZapReceipt: async () => true
    }

    it.each([kinds.ShortTextNote, kinds.Reaction])(
      'checks the referenced author for kind %i when the target must be fetched',
      async (kind) => {
        const event = createEvent({
          kind,
          tags: [
            ['e', targetId, '', 'reply'],
            ['p', currentPubkey]
          ]
        })
        const fetchTarget = vi.fn<(_: string) => Promise<NostrEvent | undefined>>()
        fetchTarget.mockResolvedValueOnce(owner)
        fetchTarget.mockResolvedValueOnce({ ...owner, pubkey: 'b'.repeat(64) })
        fetchTarget.mockResolvedValueOnce(undefined)
        await expect(notificationFilter(event, { ...options, fetchTarget })).resolves.toBe(true)
        await expect(notificationFilter(event, { ...options, fetchTarget })).resolves.toBe(false)
        await expect(notificationFilter(event, { ...options, fetchTarget })).resolves.toBe(false)
        expect(fetchTarget.mock.calls.map(([id]) => nip19.decode(id))).toEqual(
          Array.from({ length: 3 }, () =>
            expect.objectContaining({
              type: 'nevent',
              data: expect.objectContaining({ id: targetId })
            })
          )
        )

        fetchTarget.mockClear()
        await expect(
          notificationFilter(event, { ...options, hideIndirect: false, fetchTarget })
        ).resolves.toBe(true)
        expect(fetchTarget).not.toHaveBeenCalled()
      }
    )

    it('uses a known parent author and a voice reply author without a target lookup', async () => {
      const fetchTarget = vi.fn()
      const reply = createEvent({
        kind: kinds.ShortTextNote,
        tags: [['e', targetId, '', 'reply', currentPubkey]]
      })
      const voiceReply = createEvent({
        kind: ExtendedKind.VOICE_COMMENT,
        tags: [['p', currentPubkey]]
      })
      const otherVoiceReply = { ...voiceReply, tags: [['p', owner.id]] }
      await expect(notificationFilter(reply, { ...options, fetchTarget })).resolves.toBe(true)
      await expect(notificationFilter(voiceReply, { ...options, fetchTarget })).resolves.toBe(true)
      await expect(notificationFilter(otherVoiceReply, { ...options, fetchTarget })).resolves.toBe(
        false
      )
      expect(fetchTarget).not.toHaveBeenCalled()
    })

    it('checks the author of the event embedded in a repost', async () => {
      const repost = createEvent({ kind: kinds.Repost, content: JSON.stringify(owner) })
      const otherRepost = {
        ...repost,
        content: JSON.stringify({ ...owner, pubkey: 'b'.repeat(64) })
      }
      await expect(notificationFilter(repost, options)).resolves.toBe(true)
      await expect(notificationFilter(otherRepost, options)).resolves.toBe(false)
    })
  })

  it('keeps a reaction without a k tag as a kind 1 reaction', async () => {
    const event = createEvent({ tags: [['p', currentPubkey]] })

    await expect(filter(event)).resolves.toBe(true)
  })

  it.each([ExtendedKind.PICTURE, kinds.CommunityDefinition, ExtendedKind.GROUP_METADATA])(
    'keeps a reaction to supported kind %i',
    async (targetKind) => {
      const event = createEvent({
        tags: [
          ['p', currentPubkey],
          ['k', targetKind.toString()]
        ]
      })

      await expect(filter(event)).resolves.toBe(true)
    }
  )

  it('filters a reaction to an unsupported event kind', async () => {
    const event = createEvent({
      tags: [
        ['p', currentPubkey],
        ['k', kinds.Metadata.toString()]
      ]
    })

    await expect(filter(event)).resolves.toBe(false)
  })

  it('filters an unsupported reaction before the current account is available', async () => {
    const event = createEvent({ tags: [['k', kinds.Metadata.toString()]] })

    await expect(filter(event, null)).resolves.toBe(false)
  })

  it('filters a reaction with a malformed target kind', async () => {
    const event = createEvent({
      tags: [
        ['p', currentPubkey],
        ['k', 'not-a-kind']
      ]
    })

    await expect(filter(event)).resolves.toBe(false)
  })

  it('does not apply the target-kind check to other notification types', async () => {
    const event = createEvent({
      kind: kinds.Repost,
      tags: [
        ['p', currentPubkey],
        ['k', kinds.Metadata.toString()]
      ]
    })

    await expect(filter(event)).resolves.toBe(true)
  })

  it('filters an invalid zap receipt', async () => {
    const event = createEvent({ kind: kinds.Zap })

    await expect(
      notificationFilter(event, {
        pubkey: currentPubkey,
        mutePubkeySet: new Set(),
        meetsMinTrustScore: async () => true,
        validateZapReceipt: async () => false
      })
    ).resolves.toBe(false)
  })
})

describe('muting notifications for one note', () => {
  const mutedId = '5'.repeat(64)
  const otherId = '6'.repeat(64)
  const coordinate = `30023:${currentPubkey}:article`
  const mutedNoteKeys = new Set([mutedId, coordinate])

  it.each([
    [
      kinds.Reaction,
      [
        ['e', otherId],
        ['e', mutedId],
        ['p', currentPubkey]
      ]
    ],
    [kinds.Repost, [['e', mutedId]]],
    [
      kinds.GenericRepost,
      [
        ['e', otherId],
        ['a', coordinate]
      ]
    ],
    [kinds.Zap, [['a', coordinate]]],
    [kinds.Highlights, [['a', coordinate, '', 'source']]],
    [
      kinds.Highlights,
      [
        ['e', otherId],
        ['q', mutedId],
        ['p', currentPubkey]
      ]
    ],
    [ExtendedKind.POLL_RESPONSE, [['e', mutedId]]],
    [kinds.ShortTextNote, [['e', mutedId, '', 'root']]],
    [
      kinds.ShortTextNote,
      [
        ['e', otherId, '', 'root'],
        ['e', mutedId, '', 'reply']
      ]
    ],
    [
      ExtendedKind.COMMENT,
      [
        ['E', otherId],
        ['e', mutedId],
        ['k', '1']
      ]
    ],
    [
      ExtendedKind.VOICE_COMMENT,
      [
        ['A', coordinate],
        ['a', coordinate],
        ['k', '30023']
      ]
    ],
    [
      kinds.Reaction,
      [
        ['e', mutedId],
        ['e', otherId],
        ['p', currentPubkey]
      ]
    ],
    [
      kinds.ShortTextNote,
      [
        ['e', mutedId, '', 'root'],
        ['e', otherId, '', 'reply']
      ]
    ],
    [
      ExtendedKind.COMMENT,
      [
        ['E', mutedId],
        ['e', otherId],
        ['k', '1']
      ]
    ],
    [
      ExtendedKind.COMMENT,
      [
        ['A', coordinate],
        ['e', otherId],
        ['k', '1']
      ]
    ],
    [kinds.ShortTextNote, [['q', coordinate]]],
    [kinds.ShortTextNote, [['a', coordinate, '', 'mention']]]
  ] satisfies [number, string[][]][])(
    'filters kind %i when any reference tag matches the muted note',
    async (kind, tags) => {
      await expect(filter(createEvent({ kind, tags }), currentPubkey, mutedNoteKeys)).resolves.toBe(
        false
      )
    }
  )

  it('keeps a note with an inline reference but no matching reference tag', async () => {
    const quote = createEvent({
      kind: kinds.ShortTextNote,
      content: `nostr:${nip19.noteEncode(mutedId)}`
    })

    await expect(filter(quote, currentPubkey, mutedNoteKeys)).resolves.toBe(true)
  })

  it('matches an article reaction across revisions by coordinate', async () => {
    const tags = [
      ['e', otherId],
      ['p', currentPubkey],
      ['k', String(kinds.LongFormArticle)]
    ]

    await expect(
      filter(createEvent({ tags: [...tags, ['a', coordinate]] }), currentPubkey, mutedNoteKeys)
    ).resolves.toBe(false)
    await expect(filter(createEvent({ tags }), currentPubkey, mutedNoteKeys)).resolves.toBe(true)
  })

  it('filters a notification for the muted note itself', async () => {
    const mention = { ...createEvent({ kind: kinds.ShortTextNote }), id: mutedId }

    await expect(filter(mention, currentPubkey, mutedNoteKeys)).resolves.toBe(false)
    await expect(filter(mention, currentPubkey, new Set())).resolves.toBe(true)
  })

  it.each([
    [kinds.Zap, [['p', currentPubkey]]],
    [
      kinds.Highlights,
      [
        ['e', otherId],
        ['p', currentPubkey]
      ]
    ],
    [
      kinds.ShortTextNote,
      [
        ['p', currentPubkey],
        ['x', mutedId]
      ]
    ]
  ] satisfies [number, string[][]][])(
    'keeps kind %i when it targets a different note or the account',
    async (kind, tags) => {
      await expect(filter(createEvent({ kind, tags }), currentPubkey, mutedNoteKeys)).resolves.toBe(
        true
      )
    }
  )
})

describe('getNotificationFilterType', () => {
  it.each([
    [kinds.Reaction, 'likes'],
    [ExtendedKind.POLL_RESPONSE, 'pollResponses'],
    [kinds.Repost, 'reposts'],
    [kinds.GenericRepost, 'reposts'],
    [kinds.Zap, 'zaps'],
    [kinds.Highlights, 'highlights']
  ] as const)('classifies kind %i as %s', (kind, expected) => {
    expect(getNotificationFilterType(createEvent({ kind }), currentPubkey)).toBe(expected)
  })

  it('classifies replies separately from quotes', () => {
    const reply = createEvent({
      kind: kinds.ShortTextNote,
      tags: [['e', '5'.repeat(64), '', 'reply']]
    })
    const quote = createEvent({ kind: kinds.ShortTextNote, tags: [['p', currentPubkey]] })

    expect(getNotificationFilterType(reply, currentPubkey)).toBe('replies')
    expect(getNotificationFilterType(quote, currentPubkey)).toBe('quotes')
  })

  it('classifies explicit mentions separately from quotes', () => {
    const mention = {
      ...createEvent({ kind: kinds.ShortTextNote, tags: [['p', currentPubkey]] }),
      id: '6'.repeat(64),
      content: `nostr:${nip19.npubEncode(currentPubkey)}`
    }

    expect(getNotificationFilterType(mention, currentPubkey)).toBe('mentions')
  })
})
