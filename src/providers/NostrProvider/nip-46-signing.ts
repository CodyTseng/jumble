import { openExternalUrl } from '@/lib/native-system'
import type { Nip46Pool } from '@/lib/nip46-pool'
import { withSignerApproval } from '@/lib/signer-approval'
import type { TDraftEvent } from '@/types'
import { BunkerSigner, type BunkerPointer } from 'nostr-tools/nip46'

export async function signWithNip46Approval(
  clientKey: Uint8Array,
  pointer: BunkerPointer,
  pool: Nip46Pool,
  draft: TDraftEvent,
  ...signals: AbortSignal[]
) {
  // nostr-tools can close a session but cannot abort an individual RPC.
  // Use a separate response subscription over the same managed relay connections
  // so cancelling a signature releases its listener without affecting other RPCs.
  // NIP-46 responses are ephemeral, so a lost response channel can't catch up.
  let requestSigner: BunkerSigner | undefined
  try {
    return await withSignerApproval(
      (signal) => {
        requestSigner = BunkerSigner.fromBunker(clientKey, pointer, {
          pool: pool.forSigning(),
          timeout: 0,
          authTimeout: 0,
          onauth: (url) => {
            if (!signal.aborted) openExternalUrl(url)
          }
        })
        return requestSigner.signEvent(draft)
      },
      ...signals
    )
  } finally {
    await requestSigner?.close()
  }
}
