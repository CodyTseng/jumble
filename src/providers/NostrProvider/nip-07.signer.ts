import { SignerApprovalCancelledError, withSignerApproval } from '@/lib/signer-approval'
import { ISigner, TDraftEvent, TNip07 } from '@/types'

export class Nip07Signer implements ISigner {
  private signer: TNip07 | undefined
  private signing = new AbortController()
  private pubkey: string | null = null

  async init() {
    const checkInterval = 100
    const maxAttempts = 50

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (window.nostr) {
        this.signer = window.nostr
        return
      }
      await new Promise((resolve) => setTimeout(resolve, checkInterval))
    }

    throw new Error(
      'You need to install a nostr signer extension to login. Such as alby, nostr-keyx or nos2x.'
    )
  }

  async getPublicKey(timeout = 10_000) {
    if (!this.signer) {
      throw new Error('Should call init() first')
    }
    if (!this.pubkey) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        this.pubkey = await Promise.race([
          this.signer.getPublicKey(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('NIP-07 getPublicKey timeout')), timeout)
          })
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    return this.pubkey
  }

  close() {
    this.signing.abort(new SignerApprovalCancelledError())
    this.signer = undefined
    this.pubkey = null
  }

  async signEvent(draftEvent: TDraftEvent, signal?: AbortSignal) {
    const signer = this.signer
    if (!signer) {
      throw new Error('Should call init() first')
    }
    return withSignerApproval(
      () => signer.signEvent(draftEvent),
      this.signing.signal,
      ...(signal ? [signal] : [])
    )
  }

  async nip04Encrypt(pubkey: string, plainText: string) {
    if (!this.signer) {
      throw new Error('Should call init() first')
    }
    if (!this.signer.nip04?.encrypt) {
      throw new Error('The extension you are using does not support nip04 encryption')
    }
    return await this.signer.nip04.encrypt(pubkey, plainText)
  }

  async nip04Decrypt(pubkey: string, cipherText: string) {
    if (!this.signer) {
      throw new Error('Should call init() first')
    }
    if (!this.signer.nip04?.decrypt) {
      throw new Error('The extension you are using does not support nip04 decryption')
    }
    return await this.signer.nip04.decrypt(pubkey, cipherText)
  }

  async nip44Encrypt(pubkey: string, plainText: string) {
    if (!this.signer) {
      throw new Error('Should call init() first')
    }
    if (!this.signer.nip44?.encrypt) {
      throw new Error('The extension you are using does not support nip44 encryption')
    }
    return await this.signer.nip44.encrypt(pubkey, plainText)
  }

  async nip44Decrypt(pubkey: string, cipherText: string) {
    if (!this.signer) {
      throw new Error('Should call init() first')
    }
    if (!this.signer.nip44?.decrypt) {
      throw new Error('The extension you are using does not support nip44 decryption')
    }
    return await this.signer.nip44.decrypt(pubkey, cipherText)
  }
}
