import { safeStorage } from 'electron'
import type { PasswordCrypto } from './password-crypto.js'

/**
 * Encryption layer backing the on-disk stores (secrets.enc,
 * renderer-state.enc). Two implementations exist: the OS keychain via
 * Electron's safeStorage (preferred), and a password-derived key
 * (PasswordCrypto) for environments without a desktop keyring.
 */
export interface StoreCrypto {
  /** True when encrypt/decrypt are usable right now. */
  isReady(): boolean
  encrypt(plaintext: string): Buffer | Promise<Buffer>
  decrypt(data: Buffer): string | Promise<string>
}

export class SafeStorageCrypto implements StoreCrypto {
  private constructor() {}

  static async create(): Promise<SafeStorageCrypto | null> {
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return null

      // Electron 45 reports readiness once the encryptor is initialized.
      // Probe with public text to verify that it can actually encrypt.
      const probe = Buffer.from('jumble-safe-storage-probe')
      const encrypted = await safeStorage.encryptStringAsync(probe.toString())
      if (encrypted.length === 0 || encrypted.equals(probe)) return null
      // Chromium uses a hardcoded key for its Linux v10 fallback.
      if (process.platform === 'linux' && encrypted.subarray(0, 3).toString() === 'v10') {
        return null
      }
      return new SafeStorageCrypto()
    } catch {
      return null
    }
  }

  isReady(): boolean {
    return true
  }

  encrypt(plaintext: string): Promise<Buffer> {
    return safeStorage.encryptStringAsync(plaintext)
  }

  async decrypt(data: Buffer): Promise<string> {
    const { result } = await safeStorage.decryptStringAsync(data)
    return result
  }
}

/**
 * Active backend is the password store, but existing files may still be
 * safeStorage-encrypted (e.g. the keychain became available again after the
 * password backend was chosen). Reads accept both formats; writes always use
 * the password backend, so files converge to it on the next save.
 */
export class MigratingStoreCrypto implements StoreCrypto {
  constructor(
    private readonly active: PasswordCrypto,
    private readonly legacy: StoreCrypto
  ) {}

  isReady(): boolean {
    return this.active.isReady()
  }

  encrypt(plaintext: string): Buffer {
    return this.active.encrypt(plaintext)
  }

  decrypt(data: Buffer): string | Promise<string> {
    if (this.active.isEncryptedBuffer(data)) {
      return this.active.decrypt(data)
    }
    return this.legacy.decrypt(data)
  }
}
