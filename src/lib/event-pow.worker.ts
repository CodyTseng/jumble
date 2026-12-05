import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { UnsignedEvent } from 'nostr-tools'

const utf8Encoder = new TextEncoder()

// Count leading zero bits directly on the sha256 bytes so the mining loop can
// skip bytesToHex on every failed candidate. nostr-tools has the same helper
// internally but does not export it.
function getPowFromBytes(hash: Uint8Array): number {
  let count = 0
  for (let i = 0; i < hash.length; i++) {
    const byte = hash[i]
    if (byte === 0) {
      count += 8
    } else {
      count += Math.clz32(byte) - 24
      break
    }
  }
  return count
}

self.onmessage = ({ data }: MessageEvent<{ unsigned: UnsignedEvent; difficulty: number }>) => {
  const { unsigned, difficulty } = data
  const nonce = ['nonce', '0', String(difficulty)]
  unsigned.tags.push(nonce)
  let count = 0

  // The caller terminates this worker on cancellation, so the loop needs no timers.
  while (true) {
    const now = Math.floor(Date.now() / 1000)
    if (now !== unsigned.created_at) {
      count = 0
      unsigned.created_at = now
    }

    nonce[1] = String(++count)
    const hash = sha256(
      utf8Encoder.encode(
        JSON.stringify([
          0,
          unsigned.pubkey,
          unsigned.created_at,
          unsigned.kind,
          unsigned.tags,
          unsigned.content
        ])
      )
    )

    if (getPowFromBytes(hash) >= difficulty) {
      self.postMessage({ ...unsigned, id: bytesToHex(hash) })
      return
    }
  }
}
