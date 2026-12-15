import { Event, kinds } from 'nostr-tools'
import { getEventKey } from './event-core'
import { generateBech32IdFromETag } from './tag'
import { getAmountFromInvoice } from './lightning-invoice'

export function getZapInfoFromEvent(receiptEvent: Event, target?: Event) {
  if (receiptEvent.kind !== kinds.Zap) return null

  let senderPubkey: string | undefined
  let recipientPubkey: string | undefined
  let originalEventId: string | undefined
  let targetKey: string | undefined
  let eventId: string | undefined
  let invoice: string | undefined
  let amount: number | undefined
  let comment: string | undefined
  let description: string | undefined
  let preimage: string | undefined
  try {
    receiptEvent.tags.forEach((tag) => {
      const [tagName, tagValue] = tag
      switch (tagName) {
        case 'P':
          senderPubkey = tagValue
          break
        case 'p':
          recipientPubkey = tagValue
          break
        case 'e':
          originalEventId = tagValue
          eventId = generateBech32IdFromETag(tag)
          break
        case 'a':
          targetKey ??= tagValue
          break
        case 'bolt11':
          invoice = tagValue
          break
        case 'description':
          description = tagValue
          break
        case 'preimage':
          preimage = tagValue
          break
      }
    })
    if (!recipientPubkey || !invoice) return null
    // Without an a tag, only the exact version referenced by e can supply a coordinate.
    if (!targetKey && originalEventId) {
      targetKey = target?.id === originalEventId ? getEventKey(target) : originalEventId
    }
    amount = invoice ? getAmountFromInvoice(invoice) : 0
    if (description) {
      try {
        const zapRequest = JSON.parse(description)
        comment = zapRequest.content
        if (!senderPubkey) {
          senderPubkey = zapRequest.pubkey
        }
      } catch {
        // ignore
      }
    }

    return {
      senderPubkey,
      recipientPubkey,
      eventId,
      originalEventId,
      targetKey,
      invoice,
      amount,
      comment,
      preimage
    }
  } catch {
    return null
  }
}
