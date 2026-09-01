/** Narrow Supabase boundary used by the provider and replaceable by tests. */
import { createClient, type RealtimeChannel, type SupabaseClient, type User } from '@supabase/supabase-js'
import type { DeviceVaultEnvelope, RecoveryVaultEnvelope, SyncSnapshotMetadata } from '@deepseek-ai/dsh-sync'
import type { Database, Json } from './database.types.ts'

/** Generated database row for one device. */
export type DeviceRow = Database['public']['Tables']['sync_devices']['Row']
/** Generated database row for one append-only snapshot. */
export type SnapshotRow = Database['public']['Tables']['sync_snapshots']['Row']

/** Redacted enrollment state returned before active-device table access exists. */
export interface EnrollmentState {
  readonly hasVault: boolean
  readonly vaultId?: string
  readonly deviceId?: string
  readonly deviceStatus?: 'pending' | 'active' | 'revoked'
}

/** Current compare-and-swap head of one authorized vault. */
export interface VaultHead {
  readonly id: string
  readonly userId: string
  readonly revision: number
  readonly generation: number
  readonly snapshotId?: string
  readonly metadataHash?: string
}

/** Snapshot row joined with the author public key required for verification. */
export interface RemoteSnapshot {
  readonly id: string
  readonly metadata: SyncSnapshotMetadata
  readonly metadataHash: string
  readonly signature: string
  readonly blobPath: string
  readonly signingPublicKey: string
}

/** Transport operations; no method accepts a vault or device private key. */
export interface SyncBackend {
  currentUser(): Promise<User | undefined>
  beginGitHub(redirectTo: string): Promise<string>
  sendMagicLink(email: string, redirectTo: string): Promise<void>
  exchangeCode(code: string): Promise<void>
  logout(): Promise<void>
  enrollmentState(): Promise<EnrollmentState>
  registerDeviceInstallation(deviceId: string, installationId: string, reauthVerifier: string): Promise<void>
  rebindDevice(installationId: string, reauthToken: string): Promise<{
    deviceId: string
    deviceStatus: 'pending' | 'active' | 'revoked'
  } | undefined>
  initializeVault(input: {
    name: string
    platform: string
    encryptionPublicKey: string
    signingPublicKey: string
    deviceEnvelope: DeviceVaultEnvelope
    recovery: RecoveryVaultEnvelope
  }): Promise<{ vaultId: string; deviceId: string }>
  enrollDevice(input: {
    name: string
    platform: string
    encryptionPublicKey: string
    signingPublicKey: string
  }): Promise<string>
  recoveryEnvelope(recoveryKey: string): Promise<RecoveryVaultEnvelope['envelope']>
  recoverDevice(deviceId: string, recoveryKey: string, envelope: DeviceVaultEnvelope): Promise<void>
  head(): Promise<VaultHead>
  devices(): Promise<readonly DeviceRow[]>
  deviceEnvelope(vaultId: string, deviceId: string): Promise<DeviceVaultEnvelope>
  approveDevice(deviceId: string, envelope: DeviceVaultEnvelope): Promise<void>
  revokeDevice(deviceId: string): Promise<void>
  rotateRecovery(vaultId: string, recovery: RecoveryVaultEnvelope): Promise<void>
  upload(path: string, content: Uint8Array): Promise<void>
  download(path: string): Promise<Uint8Array>
  deleteBlobs(paths: readonly string[]): Promise<void>
  snapshotsAfter(revision: number): Promise<readonly RemoteSnapshot[]>
  commit(input: {
    expectedRevision: number
    snapshotId: string
    metadata: SyncSnapshotMetadata
    metadataHash: string
    signature: string
    blobPath: string
    parentSnapshotId?: string
  }): Promise<SnapshotRow>
  deleteCloudData(): Promise<void>
  subscribeToHead(userId: string, changed: () => void): () => void
}

function fail(error: { message: string } | null, operation: string): void {
  if (error !== null) throw new Error(`Supabase sync ${operation} failed: ${error.message}`)
}

function json(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json
}

/** Production Supabase JS implementation. */
export class SupabaseSyncBackend implements SyncBackend {
  private readonly client: SupabaseClient<Database>

  constructor(
    url: string,
    publishableKey: string,
    authStorage: {
      getItem(key: string): Promise<string | null>
      setItem(key: string, value: string): Promise<void>
      removeItem(key: string): Promise<void>
    },
  ) {
    this.client = createClient<Database>(url, publishableKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storage: authStorage,
      },
    })
  }

  async currentUser(): Promise<User | undefined> {
    const { data, error } = await this.client.auth.getUser()
    if (error !== null) {
      if (error.status === 400 || error.status === 401) return undefined
      fail(error, 'account lookup')
    }
    return data.user ?? undefined
  }

  async beginGitHub(redirectTo: string): Promise<string> {
    const { data, error } = await this.client.auth.signInWithOAuth({
      provider: 'github',
      options: { redirectTo, skipBrowserRedirect: true },
    })
    fail(error, 'GitHub login')
    if (data.url === null) throw new Error('Supabase sync GitHub login returned no authorization URL')
    return data.url
  }

  async sendMagicLink(email: string, redirectTo: string): Promise<void> {
    const { error } = await this.client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
    })
    fail(error, 'magic-link login')
  }

  async exchangeCode(code: string): Promise<void> {
    const { error } = await this.client.auth.exchangeCodeForSession(code)
    fail(error, 'PKCE code exchange')
  }

  async logout(): Promise<void> {
    const { error } = await this.client.auth.signOut({ scope: 'local' })
    fail(error, 'logout')
  }

  async enrollmentState(): Promise<EnrollmentState> {
    const { data, error } = await this.client.rpc('sync_enrollment_state')
    fail(error, 'enrollment lookup')
    const value = data as Record<string, unknown> | null
    return {
      hasVault: value?.hasVault === true,
      ...(typeof value?.vaultId === 'string' ? { vaultId: value.vaultId } : {}),
      ...(typeof value?.deviceId === 'string' ? { deviceId: value.deviceId } : {}),
      ...(value?.deviceStatus === 'pending' || value?.deviceStatus === 'active' || value?.deviceStatus === 'revoked'
        ? { deviceStatus: value.deviceStatus }
        : {}),
    }
  }

  async registerDeviceInstallation(deviceId: string, installationId: string, reauthVerifier: string): Promise<void> {
    const { error } = await this.client.rpc('register_sync_device_installation', {
      p_device_id: deviceId,
      p_installation_id: installationId,
      p_reauth_verifier: reauthVerifier,
    })
    fail(error, 'installation registration')
  }

  async rebindDevice(installationId: string, reauthToken: string): Promise<{
    deviceId: string
    deviceStatus: 'pending' | 'active' | 'revoked'
  } | undefined> {
    const { data, error } = await this.client.rpc('rebind_sync_device', {
      p_installation_id: installationId,
      p_reauth_token: reauthToken,
    })
    fail(error, 'installation reauthentication')
    const row = data?.[0]
    if (row === undefined) return undefined
    return { deviceId: row.device_id, deviceStatus: row.device_status }
  }

  async initializeVault(input: {
    name: string
    platform: string
    encryptionPublicKey: string
    signingPublicKey: string
    deviceEnvelope: DeviceVaultEnvelope
    recovery: RecoveryVaultEnvelope
  }): Promise<{ vaultId: string; deviceId: string }> {
    const { data, error } = await this.client.rpc('initialize_sync_vault', {
      p_device_name: input.name,
      p_platform: input.platform,
      p_encryption_public_key: input.encryptionPublicKey,
      p_signing_public_key: input.signingPublicKey,
      p_device_envelope: json(input.deviceEnvelope),
      p_recovery_verifier: input.recovery.verifier,
      p_recovery_envelope: json(input.recovery.envelope),
    })
    fail(error, 'vault initialization')
    const row = data?.[0]
    if (row === undefined) throw new Error('Supabase sync initialization returned no identifiers')
    return { vaultId: row.vault_id, deviceId: row.device_id }
  }

  async enrollDevice(input: {
    name: string
    platform: string
    encryptionPublicKey: string
    signingPublicKey: string
  }): Promise<string> {
    const { data, error } = await this.client.rpc('enroll_sync_device', {
      p_device_name: input.name,
      p_platform: input.platform,
      p_encryption_public_key: input.encryptionPublicKey,
      p_signing_public_key: input.signingPublicKey,
    })
    fail(error, 'device enrollment')
    if (typeof data !== 'string') throw new Error('Supabase sync enrollment returned no device id')
    return data
  }

  async recoveryEnvelope(recoveryKey: string): Promise<RecoveryVaultEnvelope['envelope']> {
    const { data, error } = await this.client.rpc('get_sync_recovery', { p_recovery_key: recoveryKey })
    fail(error, 'recovery lookup')
    return data as unknown as RecoveryVaultEnvelope['envelope']
  }

  async recoverDevice(deviceId: string, recoveryKey: string, envelope: DeviceVaultEnvelope): Promise<void> {
    const { error } = await this.client.rpc('recover_sync_device', {
      p_device_id: deviceId,
      p_recovery_key: recoveryKey,
      p_envelope: json(envelope),
    })
    fail(error, 'device recovery')
  }

  async head(): Promise<VaultHead> {
    const { data, error } = await this.client.from('sync_vaults').select('*').single()
    fail(error, 'head lookup')
    if (data === null) throw new Error('Supabase sync head lookup returned no row')
    return {
      id: data.id,
      userId: data.user_id,
      revision: data.head_revision,
      generation: data.head_generation,
      ...(data.head_snapshot_id === null ? {} : { snapshotId: data.head_snapshot_id }),
      ...(data.head_metadata_hash === null ? {} : { metadataHash: data.head_metadata_hash }),
    }
  }

  async devices(): Promise<readonly DeviceRow[]> {
    const { data, error } = await this.client.from('sync_devices').select('*').order('created_at')
    fail(error, 'device listing')
    return data ?? []
  }

  async deviceEnvelope(vaultId: string, deviceId: string): Promise<DeviceVaultEnvelope> {
    const { data, error } = await this.client
      .from('sync_device_envelopes')
      .select('envelope')
      .eq('vault_id', vaultId)
      .eq('device_id', deviceId)
      .single()
    fail(error, 'device envelope lookup')
    if (data === null) throw new Error('Supabase sync device envelope lookup returned no row')
    return data.envelope as unknown as DeviceVaultEnvelope
  }

  async approveDevice(deviceId: string, envelope: DeviceVaultEnvelope): Promise<void> {
    const { error } = await this.client.rpc('approve_sync_device', {
      p_device_id: deviceId,
      p_envelope: json(envelope),
    })
    fail(error, 'device approval')
  }
  async revokeDevice(deviceId: string): Promise<void> {
    const { error } = await this.client.rpc('revoke_sync_device', { p_device_id: deviceId })
    fail(error, 'device revocation')
  }
  async rotateRecovery(_vaultId: string, recovery: RecoveryVaultEnvelope): Promise<void> {
    const { error } = await this.client.rpc('rotate_sync_recovery', {
      p_verifier: recovery.verifier,
      p_envelope: json(recovery.envelope),
    })
    fail(error, 'recovery rotation')
  }
  async upload(path: string, content: Uint8Array): Promise<void> {
    const { error } = await this.client.storage
      .from('sync-blobs')
      .upload(path, content, { contentType: 'application/octet-stream', upsert: false })
    fail(error, 'blob upload')
  }
  async download(path: string): Promise<Uint8Array> {
    const { data, error } = await this.client.storage.from('sync-blobs').download(path)
    fail(error, 'blob download')
    if (data === null) throw new Error('Supabase sync blob download returned no data')
    return new Uint8Array(await data.arrayBuffer())
  }
  async deleteBlobs(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return
    const { error } = await this.client.storage.from('sync-blobs').remove([...paths])
    fail(error, 'blob cleanup')
  }

  async snapshotsAfter(revision: number): Promise<readonly RemoteSnapshot[]> {
    const { data, error } = await this.client
      .from('sync_snapshots')
      .select('*, sync_devices!sync_snapshots_author_device_id_fkey(signing_public_key)')
      .gt('revision', revision)
      .order('revision')
    fail(error, 'snapshot listing')
    return (data as unknown as Array<SnapshotRow & { sync_devices: { signing_public_key: string } }>).map(row => ({
      id: row.id,
      metadata: row.signed_metadata as unknown as SyncSnapshotMetadata,
      metadataHash: row.metadata_hash,
      signature: row.signature,
      blobPath: row.blob_path,
      signingPublicKey: row.sync_devices.signing_public_key,
    }))
  }

  async commit(input: {
    expectedRevision: number
    snapshotId: string
    metadata: SyncSnapshotMetadata
    metadataHash: string
    signature: string
    blobPath: string
    parentSnapshotId?: string
  }): Promise<SnapshotRow> {
    const { data, error } = await this.client.rpc('commit_sync_snapshot', {
      p_expected_revision: input.expectedRevision,
      p_snapshot_id: input.snapshotId,
      p_generation: input.metadata.generation,
      p_parent_snapshot_id: input.parentSnapshotId ?? null,
      p_parent_metadata_hash: input.metadata.parentHash,
      p_metadata_hash: input.metadataHash,
      p_ciphertext_hash: input.metadata.ciphertextHash,
      p_author_device_id: input.metadata.authorDeviceId,
      p_blob_path: input.blobPath,
      p_signed_metadata: json(input.metadata),
      p_signature: input.signature,
    })
    fail(error, 'snapshot commit')
    if (data === null) throw new Error('Supabase sync snapshot commit returned no row')
    return data
  }
  async deleteCloudData(): Promise<void> {
    const { error } = await this.client.rpc('delete_sync_cloud_data')
    fail(error, 'cloud deletion')
  }

  subscribeToHead(userId: string, changed: () => void): () => void {
    let channel: RealtimeChannel | undefined = this.client
      .channel(`sync-head:${userId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'sync_vaults', filter: `user_id=eq.${userId}` },
        changed,
      )
      .subscribe()
    return () => {
      if (channel !== undefined) void this.client.removeChannel(channel)
      channel = undefined
    }
  }
}
