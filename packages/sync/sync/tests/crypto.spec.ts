import { describe, expect, it } from 'vitest'
import {
  assertSnapshotAdvance,
  createRecoveryEnvelope,
  canonicalJson,
  decryptSyncObject,
  encryptSyncObject,
  generateDeviceKeys,
  generateRecoveryKey,
  generateVaultKey,
  sha256,
  signSnapshotMetadata,
  snapshotMetadataHash,
  unlockRecoveryEnvelope,
  unwrapVaultKeyForDevice,
  vaultContentId,
  verifySnapshotMetadata,
  wrapVaultKeyForDevice,
} from '../src/crypto.ts'
import type { SyncSnapshotMetadata } from '../src/types.ts'

describe('sync cryptography', () => {
  it('round-trips an authenticated object and uses a fresh nonce every time', () => {
    const key = generateVaultKey()
    const plaintext = Buffer.from('private plugin and credential data')
    const first = encryptSyncObject(key, 'snapshot-1', plaintext, 'metadata')
    const second = encryptSyncObject(key, 'snapshot-1', plaintext, 'metadata')
    expect(first.nonce).not.toBe(second.nonce)
    expect(first.ciphertext).not.toBe(second.ciphertext)
    expect(Buffer.from(decryptSyncObject(key, 'snapshot-1', first, 'metadata')).toString()).toBe(plaintext.toString())
  })

  it('rejects tampered ciphertext and associated data', () => {
    const key = generateVaultKey()
    const encrypted = encryptSyncObject(key, 'snapshot-1', Buffer.from('secret'), 'metadata')
    const ciphertext = Buffer.from(encrypted.ciphertext, 'base64url')
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 1
    expect(() =>
      decryptSyncObject(key, 'snapshot-1', { ...encrypted, ciphertext: ciphertext.toString('base64url') }, 'metadata'),
    ).toThrow()
    expect(() => decryptSyncObject(key, 'snapshot-1', encrypted, 'different')).toThrow()
  })

  it('rejects malformed keys and ciphertext formats before decryption', () => {
    const key = generateVaultKey()
    const encrypted = encryptSyncObject(key, 'snapshot-1', Buffer.from('secret'), 'metadata')
    expect(() => encryptSyncObject(new Uint8Array(31), 'snapshot-1', Buffer.from('secret'), 'metadata')).toThrow(
      'sync vault key must be 32 bytes',
    )
    expect(() => decryptSyncObject(key, 'snapshot-1', { ...encrypted, version: 2 } as never, 'metadata')).toThrow(
      'unsupported sync ciphertext format',
    )
    expect(() => decryptSyncObject(key, 'snapshot-1', { ...encrypted, nonce: 'AA' }, 'metadata')).toThrow(
      'invalid sync ciphertext nonce',
    )
  })

  it('wraps a vault key independently for a device', () => {
    const vaultKey = generateVaultKey()
    const device = generateDeviceKeys()
    const envelope = wrapVaultKeyForDevice(vaultKey, device.encryptionPublicKey)
    expect(unwrapVaultKeyForDevice(envelope, device.encryptionPrivateKey)).toEqual(vaultKey)
  })

  it('recovers a vault only with the one-time recovery key', () => {
    const vaultKey = generateVaultKey()
    const recoveryKey = generateRecoveryKey()
    const recovery = createRecoveryEnvelope(vaultKey, recoveryKey)
    expect(unlockRecoveryEnvelope(recovery, recoveryKey)).toEqual(vaultKey)
    expect(() => unlockRecoveryEnvelope(recovery, generateRecoveryKey())).toThrow('invalid recovery key')
    expect(JSON.stringify(recovery)).not.toContain(recoveryKey)
  })

  it('rejects malformed recovery material and a decrypted non-vault key', () => {
    const vaultKey = generateVaultKey()
    expect(() => createRecoveryEnvelope(vaultKey, 'short')).toThrow('sync recovery key must encode 32 bytes')

    const recoveryKey = generateRecoveryKey()
    const recovery = createRecoveryEnvelope(vaultKey, recoveryKey)
    const truncated = encryptSyncObject(
      Buffer.from(recoveryKey, 'base64url'),
      'recovery-vault-envelope',
      Buffer.alloc(31),
      'dsh-sync-recovery-v1',
    )
    expect(() => unlockRecoveryEnvelope({ ...recovery, envelope: truncated }, recoveryKey)).toThrow(
      'sync vault key must be 32 bytes',
    )
  })

  it('canonicalizes JSON deterministically and rejects unsupported values', () => {
    expect(canonicalJson({ z: [true, null, 'x'], a: 1 })).toBe('{"a":1,"z":[true,null,"x"]}')
    expect(() => canonicalJson(Number.NaN)).toThrow('non-finite')
    expect(() => canonicalJson({ missing: undefined })).toThrow('undefined at missing')
    expect(() => canonicalJson(Symbol('no'))).toThrow('rejects symbol')
  })

  it('signs metadata and rejects a foreign signing key', () => {
    const device = generateDeviceKeys()
    const foreign = generateDeviceKeys()
    const metadata: SyncSnapshotMetadata = {
      vaultId: 'v',
      revision: 1,
      generation: 1,
      parentHash: null,
      ciphertextHash: sha256(Buffer.from('ciphertext')),
      authorDeviceId: 'd',
      createdAt: new Date(0).toISOString(),
    }
    const signature = signSnapshotMetadata(metadata, device.signingPrivateKey)
    expect(verifySnapshotMetadata(metadata, signature, device.signingPublicKey)).toBe(true)
    expect(verifySnapshotMetadata(metadata, signature, foreign.signingPublicKey)).toBe(false)
  })

  it('requires a contiguous parent chain and rejects rollback', () => {
    const first: SyncSnapshotMetadata = {
      vaultId: 'v',
      revision: 1,
      generation: 1,
      parentHash: null,
      ciphertextHash: 'one',
      authorDeviceId: 'd',
      createdAt: new Date(0).toISOString(),
    }
    const second: SyncSnapshotMetadata = {
      ...first,
      revision: 2,
      generation: 2,
      parentHash: snapshotMetadataHash(first),
      ciphertextHash: 'two',
    }
    expect(() => {
      assertSnapshotAdvance(undefined, first)
    }).not.toThrow()
    expect(() => {
      assertSnapshotAdvance(first, second)
    }).not.toThrow()
    expect(() => {
      assertSnapshotAdvance(second, first)
    }).toThrow(/rollback|skipped/)
    expect(() => {
      assertSnapshotAdvance(first, { ...second, parentHash: 'wrong' })
    }).toThrow(/parent/)
    expect(() => {
      assertSnapshotAdvance(undefined, { ...first, revision: 2 })
    }).toThrow(/invalid first/)
    expect(() => {
      assertSnapshotAdvance(first, { ...second, vaultId: 'foreign' })
    }).toThrow(/unexpected vault/)
  })

  it('derives stable hashes and vault-specific opaque content ids', () => {
    const bytes = Buffer.from('private bundle')
    const digest = sha256(bytes)
    const key = generateVaultKey()
    expect(sha256(bytes)).toBe(digest)
    expect(vaultContentId(key, digest)).toBe(vaultContentId(key, digest))
    expect(vaultContentId(generateVaultKey(), digest)).not.toBe(vaultContentId(key, digest))
    expect(() => vaultContentId(new Uint8Array(0), digest)).toThrow('sync vault key must be 32 bytes')
  })
})
