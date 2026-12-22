import { openExternalUrl } from '@/lib/native-system'
import { Nip46Pool } from '@/lib/nip46-pool'
import client from '@/services/client.service'
import {
  SIGNER_TIMEOUT_MS,
  SignerApprovalCancelledError,
  withSignerApproval
} from '@/lib/signer-approval'
import { ISigner, TDraftEvent } from '@/types'
import { bytesToHex } from '@noble/hashes/utils.js'
import { BunkerSigner as NBunkerSigner, toBunkerURL } from 'nostr-tools/nip46'

export class NostrConnectionSigner implements ISigner {
  signer: NBunkerSigner | null = null
  private pool?: Nip46Pool
  private signing = new AbortController()
  private clientSecretKey: Uint8Array
  private pubkey: string | null = null
  private connectionString: string
  private bunkerString: string | null = null

  constructor(clientSecretKey: Uint8Array, connectionString: string) {
    this.clientSecretKey = clientSecretKey
    this.connectionString = connectionString
  }

  async login() {
    if (this.pubkey) {
      return {
        bunkerString: this.bunkerString,
        pubkey: this.pubkey
      }
    }

    await this.close()
    this.pool = new Nip46Pool(client.relayPool, {
      urls: new URL(this.connectionString).searchParams.getAll('relay'),
      acquire: (urls) => client.acquireSignerRelayUrls(urls)
    })
    try {
      this.signer = await NBunkerSigner.fromURI(this.clientSecretKey, this.connectionString, {
        pool: this.pool,
        timeout: SIGNER_TIMEOUT_MS,
        onauth: (url) => {
          openExternalUrl(url)
        }
      })
      this.bunkerString = toBunkerURL(this.signer.bp)
      this.pubkey = await this.getPublicKey()
      return {
        bunkerString: this.bunkerString,
        pubkey: this.pubkey
      }
    } catch (error) {
      await this.close()
      throw error
    }
  }

  async close() {
    this.signing.abort(new SignerApprovalCancelledError())
    this.signing = new AbortController()
    this.pool?.dispose()
    this.pool = undefined
    const signer = this.signer
    this.signer = null
    this.pubkey = null
    await signer?.close()
  }

  async getPublicKey() {
    if (!this.signer) {
      throw new Error('Not logged in')
    }
    if (!this.pubkey) {
      // Keep the pre-existing NIP-46 login deadline independent of signing.
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        this.pubkey = await Promise.race([
          this.signer.getPublicKey(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('Nostr Connect getPublicKey timeout')),
              30_000
            )
          })
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    return this.pubkey
  }

  async signEvent(draftEvent: TDraftEvent, signal?: AbortSignal) {
    const signer = this.signer
    if (!signer) {
      throw new Error('Not logged in')
    }
    return withSignerApproval(
      () => signer.signEvent(draftEvent),
      this.signing.signal,
      ...(signal ? [signal] : [])
    )
  }

  async nip04Encrypt(pubkey: string, plainText: string) {
    if (!this.signer) {
      throw new Error('Not logged in')
    }
    return await this.signer.nip04Encrypt(pubkey, plainText)
  }

  async nip04Decrypt(pubkey: string, cipherText: string) {
    if (!this.signer) {
      throw new Error('Not logged in')
    }
    return await this.signer.nip04Decrypt(pubkey, cipherText)
  }

  async nip44Encrypt(pubkey: string, plainText: string) {
    if (!this.signer) {
      throw new Error('Not logged in')
    }
    return await this.signer.nip44Encrypt(pubkey, plainText)
  }

  async nip44Decrypt(pubkey: string, cipherText: string) {
    if (!this.signer) {
      throw new Error('Not logged in')
    }
    return await this.signer.nip44Decrypt(pubkey, cipherText)
  }

  getClientSecretKey() {
    return bytesToHex(this.clientSecretKey)
  }
}
