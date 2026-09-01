/** Cryptographic primitives for the sync protocol. Secret-bearing results stay Host-local. */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from 'node:crypto'
import type { EncryptedSyncObject, SyncSnapshotMetadata } from './types.ts'

const VAULT_KEY_BYTES = 32
const NONCE_BYTES = 12
const SALT_BYTES = 32

/** Device key material. Private fields must be stored only in an OS credential vault. */
export interface DeviceKeyMaterial {
  readonly encryptionPublicKey: string
  readonly encryptionPrivateKey: string
  readonly signingPublicKey: string
  readonly signingPrivateKey: string
}

/** Vault-key envelope encrypted for one device's X25519 public key. */
export interface DeviceVaultEnvelope extends EncryptedSyncObject {
  readonly ephemeralPublicKey: string
}

/** Recovery-key envelope plus a one-way verifier safe for Supabase. */
export interface RecoveryVaultEnvelope {
  readonly envelope: EncryptedSyncObject
  readonly verifier: string
}

function encode(value: Uint8Array): string {
  return Buffer.from(value).toString('base64url')
}

function decode(value: string): Buffer {
  return Buffer.from(value, 'base64url')
}

function deriveKey(secret: Uint8Array, salt: Uint8Array, info: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, salt, Buffer.from(info, 'utf8'), VAULT_KEY_BYTES))
}

function assertVaultKey(key: Uint8Array): void {
  if (key.byteLength !== VAULT_KEY_BYTES) throw new TypeError('sync vault key must be 32 bytes')
}

/** Generate a random AES-256 vault key.
 * @returns 32 secret bytes.
 */
export function generateVaultKey(): Uint8Array {
  return randomBytes(VAULT_KEY_BYTES)
}

/** Generate a random 256-bit recovery key for one-time display.
 * @returns base64url recovery text.
 */
export function generateRecoveryKey(): string {
  return encode(randomBytes(VAULT_KEY_BYTES))
}

/** Generate independent X25519 encryption and Ed25519 signing keypairs.
 * @returns encoded public and private device keys.
 */
export function generateDeviceKeys(): DeviceKeyMaterial {
  const encryption = generateKeyPairSync('x25519')
  const signing = generateKeyPairSync('ed25519')
  return {
    encryptionPublicKey: encode(encryption.publicKey.export({ type: 'spki', format: 'der' })),
    encryptionPrivateKey: encode(encryption.privateKey.export({ type: 'pkcs8', format: 'der' })),
    signingPublicKey: encode(signing.publicKey.export({ type: 'spki', format: 'der' })),
    signingPrivateKey: encode(signing.privateKey.export({ type: 'pkcs8', format: 'der' })),
  }
}

/**
 * Encrypt bytes with a per-object HKDF key, fresh salt, and fresh GCM nonce.
 * @param vaultKey - 32-byte vault secret.
 * @param objectId - domain-separated object identity.
 * @param plaintext - bytes to protect.
 * @param associatedData - authenticated metadata that remains plaintext.
 * @returns self-describing authenticated ciphertext.
 */
export function encryptSyncObject(
  vaultKey: Uint8Array,
  objectId: string,
  plaintext: Uint8Array,
  associatedData: string,
): EncryptedSyncObject {
  assertVaultKey(vaultKey)
  const salt = randomBytes(SALT_BYTES)
  const nonce = randomBytes(NONCE_BYTES)
  const key = deriveKey(vaultKey, salt, `dsh-sync:${objectId}:v1`)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(associatedData, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return {
    version: 1,
    algorithm: 'AES-256-GCM/HKDF-SHA-256',
    salt: encode(salt),
    nonce: encode(nonce),
    ciphertext: encode(ciphertext),
    authTag: encode(cipher.getAuthTag()),
  }
}

/**
 * Authenticate and decrypt one sync object. Tampering throws before plaintext is returned.
 * @param vaultKey - 32-byte vault secret.
 * @param objectId - domain-separated object identity used at encryption.
 * @param encrypted - authenticated ciphertext fields.
 * @param associatedData - authenticated metadata used at encryption.
 * @returns authenticated plaintext bytes.
 */
export function decryptSyncObject(
  vaultKey: Uint8Array,
  objectId: string,
  encrypted: EncryptedSyncObject,
  associatedData: string,
): Uint8Array {
  assertVaultKey(vaultKey)
  const format = encrypted as { version?: unknown; algorithm?: unknown }
  if (format.version !== 1 || format.algorithm !== 'AES-256-GCM/HKDF-SHA-256') {
    throw new Error('unsupported sync ciphertext format')
  }
  const nonce = decode(encrypted.nonce)
  if (nonce.byteLength !== NONCE_BYTES) throw new Error('invalid sync ciphertext nonce')
  const key = deriveKey(vaultKey, decode(encrypted.salt), `dsh-sync:${objectId}:v1`)
  const decipher = createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAAD(Buffer.from(associatedData, 'utf8'))
  decipher.setAuthTag(decode(encrypted.authTag))
  return Buffer.concat([decipher.update(decode(encrypted.ciphertext)), decipher.final()])
}

/**
 * Wrap the vault key to a device using an ephemeral X25519 sender key.
 * @param vaultKey - vault secret to wrap.
 * @param devicePublicKey - recipient X25519 public key.
 * @returns device-specific encrypted envelope.
 */
export function wrapVaultKeyForDevice(vaultKey: Uint8Array, devicePublicKey: string): DeviceVaultEnvelope {
  assertVaultKey(vaultKey)
  const ephemeral = generateKeyPairSync('x25519')
  const recipient = createPublicKey({ key: decode(devicePublicKey), type: 'spki', format: 'der' })
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient })
  const ephemeralPublicKey = encode(ephemeral.publicKey.export({ type: 'spki', format: 'der' }))
  return {
    ...encryptSyncObject(shared, 'device-vault-envelope', vaultKey, ephemeralPublicKey),
    ephemeralPublicKey,
  }
}

/**
 * Unwrap a device envelope with the matching X25519 private key.
 * @param envelope - device-specific encrypted envelope.
 * @param devicePrivateKey - recipient X25519 private key.
 * @returns unwrapped vault key.
 */
export function unwrapVaultKeyForDevice(envelope: DeviceVaultEnvelope, devicePrivateKey: string): Uint8Array {
  const privateKey = createPrivateKey({ key: decode(devicePrivateKey), type: 'pkcs8', format: 'der' })
  const publicKey = createPublicKey({ key: decode(envelope.ephemeralPublicKey), type: 'spki', format: 'der' })
  const shared = diffieHellman({ privateKey, publicKey })
  const key = decryptSyncObject(shared, 'device-vault-envelope', envelope, envelope.ephemeralPublicKey)
  assertVaultKey(key)
  return key
}

/**
 * Create a recovery envelope. The high-entropy recovery key itself is never stored.
 * @param vaultKey - vault secret to protect.
 * @param recoveryKey - one-time displayed recovery text.
 * @returns encrypted envelope and one-way verifier.
 */
export function createRecoveryEnvelope(vaultKey: Uint8Array, recoveryKey: string): RecoveryVaultEnvelope {
  assertVaultKey(vaultKey)
  const decoded = decode(recoveryKey)
  if (decoded.byteLength !== VAULT_KEY_BYTES) throw new TypeError('sync recovery key must encode 32 bytes')
  return {
    envelope: encryptSyncObject(decoded, 'recovery-vault-envelope', vaultKey, 'dsh-sync-recovery-v1'),
    verifier: createHash('sha256').update('dsh-sync-recovery-verifier-v1').update(recoveryKey, 'utf8').digest('base64'),
  }
}

/**
 * Verify a recovery key in constant time and decrypt its vault envelope.
 * @param recovery - stored encrypted recovery material.
 * @param recoveryKey - user-supplied recovery text.
 * @returns recovered vault key.
 */
export function unlockRecoveryEnvelope(recovery: RecoveryVaultEnvelope, recoveryKey: string): Uint8Array {
  const decoded = decode(recoveryKey)
  const actual = createHash('sha256').update('dsh-sync-recovery-verifier-v1').update(recoveryKey, 'utf8').digest()
  const expected = Buffer.from(recovery.verifier, 'base64')
  if (actual.byteLength !== expected.byteLength || !timingSafeEqual(actual, expected)) {
    throw new Error('invalid recovery key')
  }
  const key = decryptSyncObject(decoded, 'recovery-vault-envelope', recovery.envelope, 'dsh-sync-recovery-v1')
  assertVaultKey(key)
  return key
}

/**
 * Deterministically serialize JSON-shaped metadata for signatures and hashes.
 * @param value - JSON-shaped value without undefined or non-finite numbers.
 * @returns canonical JSON text.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonical JSON rejects non-finite numbers')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => {
        if (record[key] === undefined) throw new TypeError(`canonical JSON rejects undefined at ${key}`)
        return `${JSON.stringify(key)}:${canonicalJson(record[key])}`
      })
      .join(',')}}`
  }
  throw new TypeError(`canonical JSON rejects ${typeof value}`)
}

/** Hash canonical metadata for parent chaining.
 * @param metadata - signed snapshot metadata.
 * @returns base64url SHA-256 digest.
 */
export function snapshotMetadataHash(metadata: SyncSnapshotMetadata): string {
  return createHash('sha256').update(canonicalJson(metadata)).digest('base64url')
}

/**
 * Sign canonical snapshot metadata with a device Ed25519 key.
 * @param metadata - snapshot metadata to authenticate.
 * @param signingPrivateKey - device Ed25519 private key.
 * @returns base64url signature.
 */
export function signSnapshotMetadata(metadata: SyncSnapshotMetadata, signingPrivateKey: string): string {
  const key = { key: decode(signingPrivateKey), type: 'pkcs8' as const, format: 'der' as const }
  return sign(null, Buffer.from(canonicalJson(metadata), 'utf8'), key).toString('base64url')
}

/**
 * Verify canonical snapshot metadata against its registered device public key.
 * @param metadata - claimed snapshot metadata.
 * @param signature - base64url Ed25519 signature.
 * @param signingPublicKey - registered device public key.
 * @returns whether the signature is valid.
 */
export function verifySnapshotMetadata(
  metadata: SyncSnapshotMetadata,
  signature: string,
  signingPublicKey: string,
): boolean {
  const key = { key: decode(signingPublicKey), type: 'spki' as const, format: 'der' as const }
  return verify(null, Buffer.from(canonicalJson(metadata), 'utf8'), key, decode(signature))
}

/**
 * Reject rollback, skipped generations, and a snapshot not chained to the accepted parent.
 * @param accepted - last locally accepted metadata, or none for revision one.
 * @param candidate - next remote metadata.
 */
export function assertSnapshotAdvance(
  accepted: SyncSnapshotMetadata | undefined,
  candidate: SyncSnapshotMetadata,
): void {
  if (accepted === undefined) {
    if (candidate.revision !== 1 || candidate.generation !== 1 || candidate.parentHash !== null) {
      throw new Error('invalid first sync snapshot')
    }
    return
  }
  if (candidate.vaultId !== accepted.vaultId) throw new Error('sync snapshot belongs to an unexpected vault')
  if (candidate.revision !== accepted.revision + 1 || candidate.generation !== accepted.generation + 1) {
    throw new Error('sync snapshot rollback or skipped generation detected')
  }
  if (candidate.parentHash !== snapshotMetadataHash(accepted)) {
    throw new Error('sync snapshot parent does not match the locally accepted head')
  }
}

/** SHA-256 content address used for private bundles and ciphertext integrity metadata.
 * @param value - bytes to hash.
 * @returns base64url digest.
 */
export function sha256(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('base64url')
}

/**
 * Derive an opaque, vault-specific content id without exposing a plaintext hash.
 * @param vaultKey - vault secret used as the HMAC key.
 * @param plaintextHash - local private-bundle content digest.
 * @returns opaque base64url object id.
 */
export function vaultContentId(vaultKey: Uint8Array, plaintextHash: string): string {
  assertVaultKey(vaultKey)
  return createHmac('sha256', vaultKey).update('dsh-sync-content-id-v1').update(plaintextHash).digest('base64url')
}
