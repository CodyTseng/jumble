import { openExternalUrl } from '@/lib/native-system'
import { Nip46Pool } from '@/lib/nip46-pool'
import { getNostrConnectClientMetadata } from '@/lib/nostr-connect'
import client from '@/services/client.service'
import { SignerApprovalCancelledError } from '@/lib/signer-approval'
import { ISigner, TDraftEvent } from '@/types'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { generateSecretKey } from 'nostr-tools'
import { BunkerSigner as NBunkerSigner, parseBunkerInput } from 'nostr-tools/nip46'
import { signWithNip46Approval } from './nip-46-signing'

// How long to wait for the initial NIP-46 connection before giving up, so a
// silent (unreachable relay / signer) connection does not hang forever.
const CONNECT_TIMEOUT_MS = 10_000

export class BunkerSigner implements ISigner {
  signer: NBunkerSigner | null = null
  private pool?: Nip46Pool
  private signing = new AbortController()
  private clientSecretKey: Uint8Array
  private pubkey: string | null = null

  constructor(clientSecretKey?: string) {
    this.clientSecretKey = clientSecretKey ? hexToBytes(clientSecretKey) : generateSecretKey()
  }

  async login(
    bunker: string,
    isInitialConnection = true,
    connectTimeout = CONNECT_TIMEOUT_MS,
    userPubkey?: string
  ): Promise<string> {
    const bunkerPointer = await parseBunkerInput(bunker)
    if (!bunkerPointer) {
      throw new Error('Invalid bunker')
    }

    await this.close()
    this.pool = new Nip46Pool(client.relayPool, {
      urls: bunkerPointer.relays,
      acquire: (urls) => client.acquireSignerRelayUrls(urls)
    })
    try {
      this.signer = NBunkerSigner.fromBunker(this.clientSecretKey, bunkerPointer, {
        pool: this.pool,
        onauth: (url) => {
          openExternalUrl(url)
        }
      })
      if (isInitialConnection) {
        await Promise.race([
          this.signer.connect(getNostrConnectClientMetadata()),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Bunker connect timeout')), connectTimeout)
          )
        ])
        return await this.getPublicKey()
      }
      // The URL identifies the remote signer, not necessarily the user's key.
      // A restored account already knows its user key and needs no network query.
      if (userPubkey) {
        this.pubkey = userPubkey
        return userPubkey
      }
      return await this.getPublicKey()
    } catch (error) {
      await this.close()
      throw error
    }
  }

  restore(bunker: string, userPubkey: string) {
    return this.login(bunker, false, CONNECT_TIMEOUT_MS, userPubkey)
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

  async getPublicKey(timeout = 10_000) {
    if (!this.signer) {
      throw new Error('Not logged in')
    }
    if (!this.pubkey) {
      this.pubkey = await Promise.race([
        this.signer.getPublicKey(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Bunker getPublicKey timeout')), timeout)
        )
      ])
    }
    return this.pubkey
  }

  async signEvent(draftEvent: TDraftEvent, signal?: AbortSignal) {
    if (!this.signer || !this.pool) {
      throw new Error('Not logged in')
    }
    return signWithNip46Approval(
      this.clientSecretKey,
      this.signer.bp,
      this.pool,
      draftEvent,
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
