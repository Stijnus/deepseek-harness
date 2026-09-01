/** JSON-shaped data admitted to a portable sync manifest. */
export type SyncJsonValue = null | boolean | number | string | SyncJsonValue[] | { [key: string]: SyncJsonValue }

/** Data categories the user can opt into independently. */
export type SyncCategory = 'profiles' | 'plugins' | 'skills' | 'presets' | 'settings' | 'credentials'

/** Registry-installed plugin pinned to immutable package metadata. */
export interface RegistryPluginSource {
  readonly kind: 'registry'
  readonly package: string
  readonly version: string
  readonly integrity: string
}

/** Git-installed plugin pinned to a full commit SHA. */
export interface GitPluginSource {
  readonly kind: 'git'
  readonly repository: string
  readonly commit: string
}

/** Local plugin represented by an encrypted, content-addressed prebuilt archive. */
export interface PrivatePluginSource {
  readonly kind: 'private-bundle'
  readonly blobId: string
  readonly sha256: string
  readonly size: number
}

/** A portable plugin source. Absolute file/link paths are deliberately impossible here. */
export type PluginSourceDescriptor = RegistryPluginSource | GitPluginSource | PrivatePluginSource

/** Lifecycle scripts discovered during packaging or restore review. */
export interface PluginLifecycleScripts {
  readonly preinstall?: string
  readonly install?: string
  readonly postinstall?: string
  readonly prepare?: string
}

/** One installed plugin in a profile. */
export interface SyncPluginDescriptor {
  readonly name: string
  readonly source: PluginSourceDescriptor
  readonly enabled: boolean
  readonly lifecycleScripts: PluginLifecycleScripts
}

/** Profile composition without a machine-specific filesystem location. */
export interface SyncProfileManifest {
  readonly id: string
  readonly bundleOrder: readonly string[]
  readonly profilePatch?: SyncJsonValue
  readonly homePatch?: SyncJsonValue
  readonly plugins: readonly SyncPluginDescriptor[]
}

/** A non-secret portable file, addressed relative to its category root. */
export interface SyncPortableFile {
  readonly path: string
  readonly sha256: string
  readonly content: string
}

/** A credential chosen by the user. Values remain inside encrypted payloads. */
export interface SyncCredentialSelection {
  readonly key: string
  readonly kind: 'reference' | 'record'
  readonly selected: boolean
}

/** Portable credential content. Never expose this type through a Remote response. */
export interface SyncPortableCredential {
  readonly key: string
  readonly kind: 'reference' | 'api-key' | 'grant'
  readonly value: SyncJsonValue
  readonly updatedAt: string
}

/** Version-one plaintext, encrypted before it leaves the Host. */
export interface SyncManifestV1 {
  readonly version: 1
  readonly createdAt: string
  readonly sourceDeviceId: string
  readonly categories: readonly SyncCategory[]
  readonly profiles: readonly SyncProfileManifest[]
  readonly skills: readonly SyncPortableFile[]
  readonly presets: readonly SyncPortableFile[]
  readonly settings: readonly SyncPortableFile[]
  readonly credentialSelections: readonly SyncCredentialSelection[]
  readonly credentials: readonly SyncPortableCredential[]
}

/** Enrollment and revocation state of one device. */
export type SyncDeviceStatus = 'pending' | 'active' | 'revoked'

/** Device metadata safe to display. */
export interface SyncDevice {
  readonly id: string
  readonly name: string
  readonly platform: string
  readonly status: SyncDeviceStatus
  readonly createdAt: string
  readonly approvedAt?: string
  readonly revokedAt?: string
  readonly lastSeenAt?: string
  readonly current: boolean
}

/** User-visible sync availability and progress. */
export interface SyncStatus {
  readonly available: boolean
  readonly configured: boolean
  readonly authenticated: boolean
  readonly account?: { readonly id: string; readonly email?: string }
  readonly device?: SyncDevice
  readonly state: 'unavailable' | 'signed-out' | 'pending' | 'idle' | 'syncing' | 'offline' | 'error'
  readonly headRevision?: number
  readonly lastSyncAt?: string
  readonly lastError?: string
  readonly conflicts: number
  readonly restartRequired: boolean
}

/** Item-level three-way merge conflict. Secret values are never carried. */
export interface SyncConflict {
  readonly id: string
  readonly category: SyncCategory
  readonly key: string
  readonly secret: boolean
  readonly localChangedAt?: string
  readonly remoteChangedAt?: string
  readonly sourceDeviceId?: string
}

/** One executable plugin action requiring explicit review. */
export interface SyncPluginRestoreAction {
  readonly profileId: string
  readonly plugin: SyncPluginDescriptor
  readonly changedFiles: readonly string[]
  readonly requiresScripts: boolean
}

/** Redacted plan returned before local restore. */
export interface SyncRestorePlan {
  readonly revision: number
  readonly harmlessFiles: readonly {
    category: Exclude<SyncCategory, 'plugins' | 'credentials'>
    path: string
    change: 'add' | 'update' | 'delete'
  }[]
  readonly plugins: readonly SyncPluginRestoreAction[]
  readonly credentials: readonly {
    key: string
    kind: SyncPortableCredential['kind']
    sourceDeviceId: string
    updatedAt: string
  }[]
  readonly conflicts: readonly SyncConflict[]
  readonly restartRequired: boolean
}

/** Metadata chained and signed for every encrypted snapshot. */
export interface SyncSnapshotMetadata {
  readonly vaultId: string
  readonly revision: number
  readonly generation: number
  readonly parentHash: string | null
  readonly ciphertextHash: string
  readonly authorDeviceId: string
  readonly createdAt: string
}

/** Ciphertext with all non-secret parameters needed to authenticate and decrypt it. */
export interface EncryptedSyncObject {
  readonly version: 1
  readonly algorithm: 'AES-256-GCM/HKDF-SHA-256'
  readonly salt: string
  readonly nonce: string
  readonly ciphertext: string
  readonly authTag: string
}

/** Signed append-only snapshot wire record. */
export interface SignedSyncSnapshot {
  readonly metadata: SyncSnapshotMetadata
  readonly signature: string
  readonly payload: EncryptedSyncObject
}

/** Browser-safe start of a Host-owned PKCE login. */
export interface SyncLoginStart {
  readonly authorizationUrl?: string
  readonly awaitingMagicLink: boolean
  readonly expiresAt: string
}

/** Result of one manual or automatic transfer. */
export interface SyncRunResult {
  readonly direction: 'push' | 'pull' | 'both'
  readonly revision?: number
  readonly restorePlan?: SyncRestorePlan
  readonly status: SyncStatus
}

/** User choices when applying a reviewed restore plan. */
export interface SyncRestoreApproval {
  readonly revision: number
  readonly pluginIds: readonly string[]
  readonly credentialKeys: readonly string[]
  readonly allowLifecycleScriptsFor: readonly string[]
  readonly conflictResolutions: Readonly<Record<string, 'local' | 'remote'>>
}
