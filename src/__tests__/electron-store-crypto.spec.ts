import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PasswordCrypto } from '../../electron/main/password-crypto'
import { MigratingStoreCrypto, SafeStorageCrypto } from '../../electron/main/store-crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const safeStorage = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn<() => Promise<boolean>>(),
  encryptStringAsync: vi.fn<(plaintext: string) => Promise<Buffer>>(),
  decryptStringAsync:
    vi.fn<(data: Buffer) => Promise<{ result: string; shouldReEncrypt: boolean }>>()
}))

vi.mock('electron', () => ({ safeStorage }))

beforeEach(() => {
  vi.resetAllMocks()
  safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(true)
  safeStorage.encryptStringAsync.mockResolvedValue(Buffer.from('v11-ciphertext'))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('uses async safeStorage and reads legacy ciphertext through a password-backed store', async () => {
  const keychain = await SafeStorageCrypto.create()
  expect(keychain).not.toBeNull()
  if (!keychain) throw new Error('Expected available system encryption')
  await expect(keychain.encrypt('new state')).resolves.toEqual(Buffer.from('v11-ciphertext'))

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jumble-store-crypto-'))
  try {
    const password = new PasswordCrypto(dir)
    await password.setup('test password')
    const store = new MigratingStoreCrypto(password, keychain)
    const legacyCiphertext = Buffer.from('v11-legacy-ciphertext')
    safeStorage.decryptStringAsync.mockResolvedValue({ result: 'old state', shouldReEncrypt: true })
    await expect(store.decrypt(legacyCiphertext)).resolves.toBe('old state')
    expect(safeStorage.decryptStringAsync).toHaveBeenCalledWith(legacyCiphertext)
    expect(store.decrypt(store.encrypt('password state'))).toBe('password state')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

it('rejects the Linux hardcoded-key fallback even when the async API reports ready', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }))
  safeStorage.encryptStringAsync.mockResolvedValue(Buffer.from('v10-ciphertext'))
  await expect(SafeStorageCrypto.create()).resolves.toBeNull()
})

it('rejects an unencrypted response from the availability probe', async () => {
  safeStorage.encryptStringAsync.mockImplementation(async (text) => Buffer.from(text))
  await expect(SafeStorageCrypto.create()).resolves.toBeNull()
})
