import { randomBytes, randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  createRecoveryEnvelope,
  generateDeviceKeys,
  generateRecoveryKey,
  generateVaultKey,
  sha256,
  signSnapshotMetadata,
  snapshotMetadataHash,
  wrapVaultKeyForDevice,
} from '@deepseek-ai/dsh-sync'
import type { SyncSnapshotMetadata } from '@deepseek-ai/dsh-sync'
import { describe, expect, it } from 'vitest'
import { SupabaseSyncBackend } from '../src/backend.ts'
import type { Database } from '../src/database.types.ts'

const projectRef = process.env.DSH_SUPABASE_STAGING_PROJECT_REF
const publishableKey = process.env.DSH_SUPABASE_STAGING_PUBLISHABLE_KEY
const secretKey = process.env.DSH_SUPABASE_STAGING_SECRET_KEY
const enabled = projectRef !== undefined && publishableKey !== undefined && secretKey !== undefined

class MemoryAuthStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): Promise<string | null> {
    return Promise.resolve(this.values.get(key) ?? null)
  }

  setItem(key: string, value: string): Promise<void> {
    this.values.set(key, value)
    return Promise.resolve()
  }

  removeItem(key: string): Promise<void> {
    this.values.delete(key)
    return Promise.resolve()
  }
}

interface TestAccount {
  readonly id: string
  readonly client: SupabaseClient<Database>
  readonly backend: SupabaseSyncBackend
}

describe.skipIf(!enabled)('sync-supabase cloud staging', () => {
  it('enforces account isolation and round-trips an encrypted snapshot', async () => {
    if (projectRef === undefined || publishableKey === undefined || secretKey === undefined) {
      throw new Error('Supabase staging e2e ran without its required environment')
    }
    if (!/^[a-z0-9]{20}$/.test(projectRef)) throw new Error('invalid Supabase staging project ref')
    const url = `https://${projectRef}.supabase.co`
    const admin = createClient<Database>(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    const acquiredUserIds: string[] = []

    const account = async (label: string): Promise<TestAccount> => {
      const email = `dsh-sync-${label}-${randomUUID()}@example.test`
      const password = `${randomBytes(24).toString('base64url')}aA1!`
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
      if (created.error !== null) throw new Error(`Supabase staging user creation failed: ${created.error.message}`)
      acquiredUserIds.push(created.data.user.id)
      const storage = new MemoryAuthStorage()
      const client = createClient<Database>(url, publishableKey, {
        auth: { storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
      })
      const signedIn = await client.auth.signInWithPassword({ email, password })
      if (signedIn.error !== null) throw new Error(`Supabase staging sign-in failed: ${signedIn.error.message}`)
      return { id: created.data.user.id, client, backend: new SupabaseSyncBackend(url, publishableKey, storage) }
    }

    try {
      const owner = await account('owner')
      const outsider = await account('outsider')
      await expect(owner.backend.currentUser()).resolves.toMatchObject({ id: owner.id })
      await expect(owner.backend.enrollmentState()).resolves.toEqual({ hasVault: false })

      const vaultKey = generateVaultKey()
      const recoveryKey = generateRecoveryKey()
      const keys = generateDeviceKeys()
      const initialized = await owner.backend.initializeVault({
        name: 'Cloud staging device',
        platform: 'e2e',
        encryptionPublicKey: keys.encryptionPublicKey,
        signingPublicKey: keys.signingPublicKey,
        deviceEnvelope: wrapVaultKeyForDevice(vaultKey, keys.encryptionPublicKey),
        recovery: createRecoveryEnvelope(vaultKey, recoveryKey),
      })
      await expect(owner.backend.head()).resolves.toMatchObject({
        id: initialized.vaultId, userId: owner.id, revision: 0, generation: 0,
      })
      await expect(owner.backend.devices()).resolves.toEqual([
        expect.objectContaining({ id: initialized.deviceId, user_id: owner.id, status: 'active' }),
      ])

      await expect(outsider.backend.enrollmentState()).resolves.toEqual({ hasVault: false })
      const crossAccountVaults = await outsider.client.from('sync_vaults').select('id')
      expect(crossAccountVaults.error).toBeNull()
      expect(crossAccountVaults.data).toEqual([])

      const ciphertext = randomBytes(96)
      const snapshotId = randomUUID()
      const blobPath = `${owner.id}/${initialized.vaultId}/${snapshotId}`
      const metadata: SyncSnapshotMetadata = {
        vaultId: initialized.vaultId,
        revision: 1,
        generation: 1,
        parentHash: null,
        ciphertextHash: sha256(ciphertext),
        authorDeviceId: initialized.deviceId,
        createdAt: new Date().toISOString(),
      }
      await owner.backend.upload(blobPath, ciphertext)
      await owner.backend.commit({
        expectedRevision: 0,
        snapshotId,
        metadata,
        metadataHash: snapshotMetadataHash(metadata),
        signature: signSnapshotMetadata(metadata, keys.signingPrivateKey),
        blobPath,
      })
      await expect(owner.backend.download(blobPath)).resolves.toEqual(ciphertext)
      await expect(owner.backend.snapshotsAfter(0)).resolves.toEqual([
        expect.objectContaining({ id: snapshotId, metadata, blobPath, signingPublicKey: keys.signingPublicKey }),
      ])
      await expect(outsider.backend.download(blobPath)).rejects.toThrow()

      await owner.backend.deleteCloudData()
      await expect(owner.backend.enrollmentState()).resolves.toEqual({ hasVault: false })
    } finally {
      const cleanupErrors: string[] = []
      for (const userId of acquiredUserIds.reverse()) {
        const deleted = await admin.auth.admin.deleteUser(userId)
        if (deleted.error !== null) cleanupErrors.push(deleted.error.message)
      }
      if (cleanupErrors.length > 0) throw new Error(`Supabase staging cleanup failed: ${cleanupErrors.join('; ')}`)
    }
  })
})
