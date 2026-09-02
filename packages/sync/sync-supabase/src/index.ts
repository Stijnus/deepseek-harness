/** Supabase provider for opt-in, end-to-end encrypted Harness sync. */
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { hostname, platform } from 'node:os'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { AddressInfo } from 'node:net'
import { watch, type FSWatcher } from 'chokidar'
import { extract as extractTar, list as listTar } from 'tar'
import { parse as parseYaml } from 'yaml'
import { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type {} from '@deepseek-ai/dsh-settings'
import { credentialRef, parseCredentialKey } from '@deepseek-ai/dsh-credentials'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  assertSnapshotAdvance,
  canonicalJson,
  createRecoveryEnvelope,
  decryptSyncObject,
  encryptSyncObject,
  generateDeviceKeys,
  generateRecoveryKey,
  generateVaultKey,
  sha256,
  signSnapshotMetadata,
  snapshotMetadataHash,
  SyncService,
  unlockRecoveryEnvelope,
  unwrapVaultKeyForDevice,
  vaultContentId,
  verifySnapshotMetadata,
  wrapVaultKeyForDevice,
} from '@deepseek-ai/dsh-sync'
import type {
  DeviceKeyMaterial,
  EncryptedSyncObject,
  SyncCategory,
  SyncConflict,
  SyncCredentialSelection,
  SyncDevice,
  SyncLoginStart,
  SyncManifestV1,
  SyncPortableCredential,
  SyncPortableFile,
  SyncPluginDescriptor,
  SyncRestoreApproval,
  SyncRestorePlan,
  SyncRunResult,
  SyncSnapshotMetadata,
  SyncStatus,
} from '@deepseek-ai/dsh-sync'
import { assertSafeArchiveEntry, collectSyncManifest, type CollectedSyncManifest } from './collector.ts'
import { SupabaseSyncBackend, type SyncBackend } from './backend.ts'
import { loadDeviceIdentity, type DeviceIdentity } from './installation-identity.ts'
import { OsKeyringSyncStorage, SupabaseKeyringStorage, type SecureSyncStorage } from './keyring.ts'

export type { SyncBackend } from './backend.ts'
export { OsKeyringSyncStorage } from './keyring.ts'

const DEVICE_KEYS = 'device-keys'
const VAULT_KEY = 'vault-key'
const VAULT_ID = 'vault-id'
const DEVICE_ID = 'device-id'
const OAUTH_STATE = 'oauth-state'
const LOGIN_TIMEOUT_MS = 10 * 60_000

/** Provider configuration. URL and publishable key are public deployment values. */
export interface Config {
  /** Public Supabase project URL; omit together with `publishableKey` to disable sync. */
  readonly supabaseUrl?: string
  /** Public Supabase publishable key; a service-role key is forbidden here. */
  readonly publishableKey?: string
  /** Host-owned loopback URL path used to finish PKCE login. */
  readonly callbackPath?: string
  /** Harness home containing profiles and portable user files. */
  readonly dshHome?: string
  /** Quiet period after a local filesystem change before automatic push. */
  readonly settleMs?: number
  /** Maximum number of portable manifest and archive entries. */
  readonly maxItems?: number
  /** Maximum plaintext size of one portable skill, preset, or settings projection. */
  readonly maxFileBytes?: number
  /** Maximum compressed plaintext size of one private plugin bundle. */
  readonly maxPrivateBundleBytes?: number
  /** Maximum serialized plaintext manifest size before encryption. */
  readonly maxManifestBytes?: number
  /** Portable data categories enabled for this deployment. */
  readonly categories?: SyncCategory[]
  /** Individually opted-in scalar credential reference names. */
  readonly credentialReferences?: string[]
  /** Individually opted-in structured credential record keys. */
  readonly credentialRecords?: string[]
  /** Restore authenticated setup automatically, or retain per-item review. */
  readonly restoreMode?: 'automatic' | 'review'
  /** Interval for checking sign-in, device approval, and encrypted account changes. */
  readonly syncIntervalMs?: number
  /** Whether portable local roots trigger settled automatic pushes. */
  readonly watch?: boolean
}

interface LocalSyncState {
  readonly accepted?: SyncSnapshotMetadata
  readonly acceptedSnapshotId?: string
  readonly baseline?: SyncManifestV1
  readonly lastSyncAt?: string
  readonly restartRequired?: boolean
  readonly publishedHash?: string
}

interface ActiveMaterial {
  readonly userId: string
  readonly vaultId: string
  readonly deviceId: string
  readonly vaultKey: Uint8Array
  readonly keys: DeviceKeyMaterial
}

/** Replaceable boundaries for provider tests. */
export interface SupabaseSyncInternals {
  readonly storage?: SecureSyncStorage
  readonly backend?: SyncBackend
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function safeRelative(path: string): string {
  const normalized = path.split(sep).join('/')
  if (normalized.startsWith('/') || normalized.split('/').includes('..'))
    throw new Error(`unsafe sync restore path ${path}`)
  return normalized
}

interface RestoredPackageJson {
  readonly name?: string
  readonly version?: string
  readonly main?: string
  readonly module?: string
  readonly exports?: unknown
  readonly scripts?: Record<string, string>
  readonly dependencies?: Record<string, string>
  readonly dsh?: { readonly profile?: { readonly bundles?: string[] } }
}

function expectedLifecycleScripts(plugin: SyncRestorePlan['plugins'][number]['plugin']): Record<string, string> {
  return Object.fromEntries(
    Object.entries(plugin.lifecycleScripts).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

function runPnpm(cwd: string, args: readonly string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let diagnostics = ''
    const append = (chunk: Uint8Array): void => {
      diagnostics = `${diagnostics}${Buffer.from(chunk).toString('utf8')}`.slice(-16_384)
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolvePromise()
      else
        reject(
          new Error(`pnpm plugin install failed${diagnostics.trim().length === 0 ? '' : `: ${diagnostics.trim()}`}`),
        )
    })
  })
}

function exportedFiles(value: unknown, result: string[] = []): string[] {
  if (typeof value === 'string' && value.startsWith('./')) result.push(value.slice(2))
  else if (Array.isArray(value)) value.forEach(child => exportedFiles(child, result))
  else if (value !== null && typeof value === 'object')
    Object.values(value as Record<string, unknown>).forEach(child => exportedFiles(child, result))
  return result
}

function snapshotAad(metadata: Omit<SyncSnapshotMetadata, 'ciphertextHash' | 'createdAt'>): string {
  return canonicalJson(metadata)
}

function redactedBaseline(manifest: SyncManifestV1): SyncManifestV1 {
  return { ...manifest, credentials: [], settings: manifest.settings.map(file => ({ ...file, content: '' })) }
}

function comparablePlugin(plugin: SyncPluginDescriptor | undefined): string {
  if (plugin === undefined) return canonicalJson(null)
  return canonicalJson({
    ...plugin,
    source: plugin.source.kind === 'private-bundle'
      ? { ...plugin.source, blobId: plugin.source.sha256 }
      : plugin.source,
  })
}

/** End-to-end encrypted Supabase sync provider. */
export class SupabaseSyncProvider extends SyncService {
  static Config = Schema.object({
    supabaseUrl: Schema.string(),
    publishableKey: Schema.string(),
    callbackPath: Schema.string().default('/auth/sync/callback'),
    dshHome: Schema.string(),
    settleMs: Schema.number().min(250).default(1500),
    maxItems: Schema.number().min(1).default(10_000),
    maxFileBytes: Schema.number()
      .min(1)
      .default(2 * 1024 * 1024),
    maxPrivateBundleBytes: Schema.number()
      .min(1)
      .default(50 * 1024 * 1024),
    maxManifestBytes: Schema.number()
      .min(1)
      .default(25 * 1024 * 1024),
    categories: Schema.array(
      Schema.union(['profiles', 'plugins', 'skills', 'presets', 'settings', 'credentials']),
    ).default(['profiles', 'plugins', 'skills', 'presets', 'settings', 'credentials']),
    credentialReferences: Schema.array(Schema.string()).default([]),
    credentialRecords: Schema.array(Schema.string()).default([]),
    restoreMode: Schema.union(['automatic', 'review']).default('automatic'),
    syncIntervalMs: Schema.number().min(1000).default(30_000),
    watch: Schema.boolean().default(true),
  }) as unknown as Schema<Config>

  private readonly dshHome: string
  private readonly callbackPath: string
  private readonly categories: readonly SyncCategory[]
  private readonly storage: SecureSyncStorage
  private readonly backend: SyncBackend | undefined
  private readonly statePath: string
  private readonly settleMs: number
  private readonly limits: {
    maxItems: number
    maxFileBytes: number
    maxPrivateBundleBytes: number
    maxManifestBytes: number
  }
  private initialRecoveryKey: string | undefined
  private loginError: string | undefined
  private callbackServer: Server | undefined
  private callbackTimer: ReturnType<typeof setTimeout> | undefined
  private watcher: FSWatcher | undefined
  private settleTimer: ReturnType<typeof setTimeout> | undefined
  private unsubscribe: (() => void) | undefined
  private subscribedUser: string | undefined
  private pendingPlan: SyncRestorePlan | undefined
  private pendingManifest: SyncManifestV1 | undefined
  private pendingAccepted: { metadata: SyncSnapshotMetadata; snapshotId: string } | undefined
  private running = false
  private readonly lifetime = new AbortController()
  private automaticEnabled = false
  private automaticTask: Promise<void> | undefined
  private automaticTimer: ReturnType<typeof setTimeout> | undefined
  private readonly restoreMode: 'automatic' | 'review'
  private readonly syncIntervalMs: number

  constructor(
    ctx: Context,
    private readonly config: Config = {},
    internals: SupabaseSyncInternals = {},
  ) {
    super(ctx)
    const hasUrl = typeof config.supabaseUrl === 'string' && config.supabaseUrl.length > 0
    const hasKey = typeof config.publishableKey === 'string' && config.publishableKey.length > 0
    if (hasUrl !== hasKey) throw new Error('sync-supabase: supabaseUrl and publishableKey must be configured together')
    this.restoreMode = config.restoreMode ?? 'automatic'
    this.syncIntervalMs = config.syncIntervalMs ?? 30_000
    this.dshHome = resolveDshHome(config.dshHome)
    this.callbackPath = config.callbackPath ?? '/auth/sync/callback'
    if (!/^\/[A-Za-z0-9/_-]+$/.test(this.callbackPath))
      throw new Error('sync-supabase: callbackPath must be an absolute URL path')
    this.categories = config.categories ?? ['profiles', 'plugins', 'skills', 'presets', 'settings', 'credentials']
    this.settleMs = config.settleMs ?? 1500
    this.limits = {
      maxItems: config.maxItems ?? 10_000,
      maxFileBytes: config.maxFileBytes ?? 2 * 1024 * 1024,
      maxPrivateBundleBytes: config.maxPrivateBundleBytes ?? 50 * 1024 * 1024,
      maxManifestBytes: config.maxManifestBytes ?? 25 * 1024 * 1024,
    }
    this.storage = internals.storage ?? new OsKeyringSyncStorage()
    this.backend =
      internals.backend ??
      (hasUrl && hasKey
        ? new SupabaseSyncBackend(config.supabaseUrl, config.publishableKey, new SupabaseKeyringStorage(this.storage))
        : undefined)
    this.statePath = join(this.dshHome, 'sync', 'state.json')
    if (this.backend !== undefined && config.watch !== false) {
      this.startWatcher()
      ctx.inject(['settings', 'credentials'], () => {
        this.automaticEnabled = true
        this.startAutomaticSync()
        return () => this.disableAutomaticPush()
      })
      ctx.on('credentials/reference-updated', () => { this.scheduleSync() })
      ctx.on('credentials/record-updated', () => { this.scheduleSync() })
      ctx.on('settings/document-updated', () => { this.scheduleSync() })
    }
    ctx.effect(
      () => () => this.close(),
      'sync-supabase teardown',
    )
  }

  private requireBackend(): SyncBackend {
    if (this.backend === undefined) throw new Error('account sync is unavailable: Supabase is not configured')
    return this.backend
  }

  private async localState(): Promise<LocalSyncState> {
    try {
      return JSON.parse(await readFile(this.statePath, 'utf8')) as LocalSyncState
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw error
    }
  }

  private saveState(state: LocalSyncState): Promise<void> {
    return writeFileAtomic(this.statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
  }

  private startWatcher(): void {
    const watched = [
      join(this.dshHome, 'profiles'),
      join(this.dshHome, 'skills'),
      join(this.dshHome, '.agent-presets'),
      join(this.dshHome, 'settings.yaml'),
    ]
    this.watcher = watch(watched, {
      ignoreInitial: true,
      ignored: path =>
        /(?:node_modules|sessions|attachments|workspaces|schedules|storages|sync\/backups|\.env|\.cache|\.lock)(?:[/\\]|$)/.test(
          path,
        ),
    })
    this.watcher.on('all', () => { this.scheduleSync() })
  }

  private scheduleSync(): void {
    if (!this.automaticEnabled || this.running || this.lifetime.signal.aborted) return
    if (this.settleTimer !== undefined) clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => { this.startAutomaticSync() }, this.settleMs)
  }

  private startAutomaticSync(): void {
    if (this.automaticTask !== undefined || this.lifetime.signal.aborted) return
    if (this.automaticTimer !== undefined) clearTimeout(this.automaticTimer)
    this.automaticTask = this.autoPush().finally(() => {
      this.automaticTask = undefined
      if (!this.lifetime.signal.aborted && this.automaticEnabled)
        this.automaticTimer = setTimeout(() => { this.startAutomaticSync() }, this.syncIntervalMs)
    })
  }

  private async autoPush(): Promise<void> {
    if (this.running) return
    try {
      const status = await this.status()
      if (status.authenticated && status.device?.status === 'active') await this.syncNow()
    } catch (error) {
      this.loginError = message(error)
      this.ctx.logger.warn(`sync automatic transfer failed: ${message(error)}`)
    }
  }

  async disableAutomaticPush(): Promise<void> {
    this.automaticEnabled = false
    if (this.automaticTimer !== undefined) clearTimeout(this.automaticTimer)
    this.automaticTimer = undefined
    if (this.settleTimer !== undefined) clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    const watcher = this.watcher
    this.watcher = undefined
    await watcher?.close()
  }

  private async close(): Promise<void> {
    this.lifetime.abort()
    if (this.automaticTimer !== undefined) clearTimeout(this.automaticTimer)
    await this.disableAutomaticPush()
    await this.automaticTask
    this.unsubscribe?.()
    this.clearCallbackServer()
    void this.storage.delete(OAUTH_STATE).catch((error: unknown) => {
      this.ctx.logger.warn(`sync login state cleanup failed: ${message(error)}`)
    })
  }

  private clearCallbackServer(): void {
    if (this.callbackTimer !== undefined) clearTimeout(this.callbackTimer)
    this.callbackTimer = undefined
    this.callbackServer?.close()
    this.callbackServer = undefined
  }

  private async clearPendingLogin(): Promise<void> {
    this.clearCallbackServer()
    await this.storage.delete(OAUTH_STATE)
  }

  private async callbackUrl(): Promise<string> {
    if (this.callbackServer !== undefined) {
      this.ctx.logger.info('superseding the previous sync login attempt')
      await this.clearPendingLogin()
    }
    this.loginError = undefined
    const state = randomBytes(32).toString('base64url')
    await this.storage.set(OAUTH_STATE, state)
    this.callbackServer = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== this.callbackPath) {
        response.writeHead(404).end()
        return
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(
        '<!doctype html><title>Harness sign-in</title><p>You can close this window and return to Harness.</p>',
      )
      void this.consumeCallback(url)
    })
    try {
      await new Promise<void>((resolvePromise, reject) => {
        this.callbackServer?.once('error', reject)
        this.callbackServer?.listen(0, '127.0.0.1', resolvePromise)
      })
    } catch (error) {
      await this.clearPendingLogin()
      throw error
    }
    this.callbackTimer = setTimeout(() => {
      this.loginError = 'sync login attempt expired; start sign-in again'
      this.ctx.logger.info('sync login attempt expired')
      void this.clearPendingLogin().catch((error: unknown) => {
        this.ctx.logger.warn(`sync login state cleanup failed: ${message(error)}`)
      })
    }, LOGIN_TIMEOUT_MS)
    const address = this.callbackServer.address() as AddressInfo
    return `http://127.0.0.1:${String(address.port)}${this.callbackPath}?dsh_state=${state}`
  }

  private async consumeCallback(url: URL): Promise<void> {
    try {
      const expected = await this.storage.get(OAUTH_STATE)
      await this.storage.delete(OAUTH_STATE)
      if (expected === undefined || url.searchParams.get('dsh_state') !== expected)
        throw new Error('sync login callback state is invalid or already used')
      const callbackError = url.searchParams.get('error_description') ?? url.searchParams.get('error')
      if (callbackError !== null) throw new Error(`sync login failed: ${callbackError}`)
      const code = url.searchParams.get('code')
      if (code === null || code.length === 0) throw new Error('sync login callback has no authorization code')
      await this.requireBackend().exchangeCode(code)
      await this.ensureEnrollment()
      this.startAutomaticSync()
      this.ctx.emit('sync/status', await this.status())
    } catch (error) {
      this.loginError = message(error)
      this.ctx.logger.error(`sync login callback failed: ${this.loginError}`)
    } finally {
      await this.clearPendingLogin()
    }
  }

  private async deviceKeys(): Promise<DeviceKeyMaterial> {
    const stored = await this.storage.get(DEVICE_KEYS)
    if (stored !== undefined) return JSON.parse(stored) as DeviceKeyMaterial
    const keys = generateDeviceKeys()
    await this.storage.set(DEVICE_KEYS, JSON.stringify(keys))
    return keys
  }

  private async deviceIdentity(): Promise<DeviceIdentity> {
    return loadDeviceIdentity(this.storage)
  }

  private async ensureEnrollment(): Promise<void> {
    await this.storage.assertAvailable()
    const backend = this.requireBackend()
    const user = await backend.currentUser()
    if (user === undefined) throw new Error('sync account is signed out')
    const keys = await this.deviceKeys()
    const identity = await this.deviceIdentity()
    let state = await backend.enrollmentState()
    if (state.hasVault && state.deviceId === undefined) {
      const rebound = await backend.rebindDevice(identity.installationId, identity.reauthToken)
      if (rebound !== undefined) state = { ...state, ...rebound }
    }
    if (!state.hasVault) {
      const vaultKey = generateVaultKey()
      const recoveryKey = generateRecoveryKey()
      const initialized = await backend.initializeVault({
        name: hostname(),
        platform: platform(),
        encryptionPublicKey: keys.encryptionPublicKey,
        signingPublicKey: keys.signingPublicKey,
        deviceEnvelope: wrapVaultKeyForDevice(vaultKey, keys.encryptionPublicKey),
        recovery: createRecoveryEnvelope(vaultKey, recoveryKey),
      })
      await backend.registerDeviceInstallation(
        initialized.deviceId,
        identity.installationId,
        identity.reauthVerifier,
      )
      await this.saveState({})
      await this.storage.set(VAULT_ID, initialized.vaultId)
      await this.storage.set(DEVICE_ID, initialized.deviceId)
      await this.storage.set(VAULT_KEY, Buffer.from(vaultKey).toString('base64url'))
      this.initialRecoveryKey = recoveryKey
      this.subscribe(user.id)
      return
    }
    const vaultId = state.vaultId
    if (vaultId === undefined) throw new Error('sync enrollment returned no vault id')
    const previous = await this.localState()
    if (previous.accepted !== undefined && previous.accepted.vaultId !== vaultId) {
      await this.storage.delete(VAULT_KEY)
      await this.saveState({})
      this.pendingPlan = undefined
      this.pendingManifest = undefined
      this.pendingAccepted = undefined
    }
    let deviceId = state.deviceId
    if (deviceId === undefined) {
      deviceId = await backend.enrollDevice({
        name: hostname(),
        platform: platform(),
        encryptionPublicKey: keys.encryptionPublicKey,
        signingPublicKey: keys.signingPublicKey,
      })
    }
    await backend.registerDeviceInstallation(deviceId, identity.installationId, identity.reauthVerifier)
    await this.storage.set(VAULT_ID, vaultId)
    await this.storage.set(DEVICE_ID, deviceId)
    if (state.deviceStatus === 'active') {
      if ((await this.storage.get(VAULT_KEY)) === undefined) {
        const envelope = await backend.deviceEnvelope(vaultId, deviceId)
        const key = unwrapVaultKeyForDevice(envelope, keys.encryptionPrivateKey)
        await this.storage.set(VAULT_KEY, Buffer.from(key).toString('base64url'))
      }
      this.subscribe(user.id)
    }
  }

  private subscribe(userId: string): void {
    if (this.subscribedUser === userId) return
    this.unsubscribe?.()
    this.subscribedUser = userId
    this.unsubscribe = this.requireBackend().subscribeToHead(userId, () => {
      void this.pull().catch((error: unknown) => {
        this.ctx.logger.warn(`sync realtime pull failed: ${message(error)}`)
      })
    })
  }

  private async active(): Promise<ActiveMaterial> {
    await this.ensureEnrollment()
    const backend = this.requireBackend()
    const user = await backend.currentUser()
    const [vaultId, deviceId, encodedKey] = await Promise.all([
      this.storage.get(VAULT_ID),
      this.storage.get(DEVICE_ID),
      this.storage.get(VAULT_KEY),
    ])
    if (user === undefined || vaultId === undefined || deviceId === undefined || encodedKey === undefined)
      throw new Error('this sync device is pending approval or recovery')
    return {
      userId: user.id,
      vaultId,
      deviceId,
      vaultKey: Buffer.from(encodedKey, 'base64url'),
      keys: await this.deviceKeys(),
    }
  }

  async status(): Promise<SyncStatus> {
    if (this.backend === undefined)
      return {
        available: false,
        configured: false,
        authenticated: false,
        state: 'unavailable',
        conflicts: 0,
        restartRequired: false,
      }
    try {
      await this.storage.assertAvailable()
      const user = await this.backend.currentUser()
      if (user === undefined)
        return {
          available: true,
          configured: true,
          authenticated: false,
          state: this.loginError === undefined ? 'signed-out' : 'error',
          ...(this.loginError === undefined ? {} : { lastError: this.loginError }),
          conflicts: 0,
          restartRequired: false,
        }
      await this.ensureEnrollment()
      const enrollment = await this.backend.enrollmentState()
      const state = await this.localState()
      const current =
        enrollment.deviceId === undefined
          ? undefined
          : ({
            id: enrollment.deviceId,
            name: hostname(),
            platform: platform(),
            status: enrollment.deviceStatus ?? 'pending',
            createdAt: '',
            current: true,
          } satisfies SyncDevice)
      return {
        available: true,
        configured: true,
        authenticated: true,
        account: { id: user.id, ...(user.email === undefined ? {} : { email: user.email }) },
        ...(current === undefined ? {} : { device: current }),
        state: this.running ? 'syncing' : enrollment.deviceStatus === 'active' ? 'idle' : 'pending',
        ...(this.loginError === undefined ? {} : { lastError: this.loginError }),
        ...(state.accepted === undefined ? {} : { headRevision: state.accepted.revision }),
        ...(state.lastSyncAt === undefined ? {} : { lastSyncAt: state.lastSyncAt }),
        conflicts: this.pendingPlan?.conflicts.length ?? 0,
        restartRequired: state.restartRequired ?? false,
      }
    } catch (error) {
      return {
        available: false,
        configured: true,
        authenticated: false,
        state: 'error',
        lastError: message(error),
        conflicts: 0,
        restartRequired: false,
      }
    }
  }

  async loginWithGitHub(): Promise<SyncLoginStart> {
    await this.storage.assertAvailable()
    const redirect = await this.callbackUrl()
    try {
      return {
        authorizationUrl: await this.requireBackend().beginGitHub(redirect),
        awaitingMagicLink: false,
        expiresAt: new Date(Date.now() + LOGIN_TIMEOUT_MS).toISOString(),
      }
    } catch (error) {
      await this.clearPendingLogin()
      throw error
    }
  }

  async loginWithEmail(email: string): Promise<SyncLoginStart> {
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('a valid email address is required')
    await this.storage.assertAvailable()
    const redirect = await this.callbackUrl()
    try {
      await this.requireBackend().sendMagicLink(email, redirect)
      return { awaitingMagicLink: true, expiresAt: new Date(Date.now() + LOGIN_TIMEOUT_MS).toISOString() }
    } catch (error) {
      await this.clearPendingLogin()
      throw error
    }
  }

  takeInitialRecoveryKey(): Promise<string | undefined> {
    const key = this.initialRecoveryKey
    this.initialRecoveryKey = undefined
    return Promise.resolve(key)
  }

  async recoverDevice(recoveryKey: string): Promise<void> {
    const backend = this.requireBackend()
    const deviceId = await this.storage.get(DEVICE_ID)
    const keys = await this.deviceKeys()
    if (deviceId === undefined) throw new Error('no pending sync device is enrolled')
    const encrypted = await backend.recoveryEnvelope(recoveryKey)
    const vaultKey = unlockRecoveryEnvelope(
      { envelope: encrypted, verifier: await this.recoveryVerifier(recoveryKey) },
      recoveryKey,
    )
    await backend.recoverDevice(deviceId, recoveryKey, wrapVaultKeyForDevice(vaultKey, keys.encryptionPublicKey))
    await this.storage.set(VAULT_KEY, Buffer.from(vaultKey).toString('base64url'))
  }

  private recoveryVerifier(recoveryKey: string): Promise<string> {
    return Promise.resolve(createRecoveryEnvelope(generateVaultKey(), recoveryKey).verifier)
  }

  async logout(): Promise<void> {
    await this.clearPendingLogin()
    await this.requireBackend().logout()
    await Promise.all([this.storage.delete(VAULT_KEY), this.storage.delete(VAULT_ID), this.storage.delete(DEVICE_ID)])
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.subscribedUser = undefined
    this.pendingPlan = undefined
    this.pendingManifest = undefined
    this.pendingAccepted = undefined
    this.initialRecoveryKey = undefined
    this.loginError = undefined
  }

  private portableSettings(): Promise<SyncPortableFile[]> {
    const settings = this.ctx.get('settings')
    if (settings === undefined) return Promise.resolve([])
    const sections = settings.exportDocument()
    const bytes = Buffer.from(`${JSON.stringify(sections, null, 2)}\n`)
    return Promise.resolve([
      { path: 'settings.json', sha256: sha256(bytes), content: bytes.toString('base64') },
    ])
  }

  private async portableCredentials(): Promise<{
    selections: SyncCredentialSelection[]
    credentials: SyncPortableCredential[]
  }> {
    const provider = this.ctx.get('credentials')
    if (provider === undefined || !this.categories.includes('credentials')) return { selections: [], credentials: [] }
    const credentials: SyncPortableCredential[] = []
    const selections: SyncCredentialSelection[] = []
    const references = new Set([...(await provider.listReferences()), ...(this.config.credentialReferences ?? [])])
    for (const name of references) {
      const ref = credentialRef(name)
      selections.push({ key: name, kind: 'reference', selected: true })
      const value = await provider.readStoredReference(ref)
      if (value !== undefined) {
        credentials.push({ key: name, kind: 'reference', value, updatedAt: new Date().toISOString() })
      }
    }
    const records = new Set([...(await provider.listRecords()).map(entry => entry.key), ...(this.config.credentialRecords ?? [])])
    for (const name of records) {
      const key = parseCredentialKey(name)
      selections.push({ key: name, kind: 'record', selected: true })
      const record = await provider.readRecord(key)
      if (record !== undefined)
        credentials.push({ key: name, kind: record.kind, value: record as never, updatedAt: new Date().toISOString() })
    }
    return { selections, credentials }
  }

  private manifestHash(manifest: SyncManifestV1, key: Uint8Array): string {
    const { createdAt: _createdAt, sourceDeviceId: _sourceDeviceId, ...contents } = manifest
    const comparable = {
      ...contents,
      credentials: manifest.credentials.map(({ updatedAt: _updatedAt, ...credential }) => credential),
      profiles: manifest.profiles.map(profile => ({ ...profile, plugins: profile.plugins.map(plugin => ({
        ...plugin, source: plugin.source.kind === 'private-bundle'
          ? { ...plugin.source, blobId: plugin.source.sha256 } : plugin.source,
      })) })),
    }
    return vaultContentId(key, sha256(Buffer.from(canonicalJson(comparable))))
  }

  private async collect(material: ActiveMaterial): Promise<CollectedSyncManifest> {
    const selected = await this.portableCredentials()
    return collectSyncManifest({
      dshHome: this.dshHome,
      sourceDeviceId: material.deviceId,
      categories: this.categories,
      credentialSelections: selected.selections,
      credentials: selected.credentials,
      settings: await this.portableSettings(),
      limits: this.limits,
    })
  }

  private needsReview(): boolean {
    const plan = this.pendingPlan
    return plan !== undefined && (plan.plugins.length > 0 || plan.credentials.length > 0 || plan.conflicts.length > 0)
  }

  private async operation<T>(run: () => Promise<T>): Promise<T> {
    if (this.running) throw new Error('a sync operation is already running')
    this.running = true
    try { return await run() } finally { this.running = false }
  }

  private async restoreIncoming(): Promise<SyncRunResult> {
    const firstRestore = (await this.localState()).accepted === undefined
    const pulled = await this.pullSnapshot()
    const plan = this.pendingPlan
    if (plan !== undefined && (!this.needsReview() || (this.restoreMode === 'automatic' && (firstRestore || plan.conflicts.length === 0)))) {
      return this.applyReviewedRestore({
        revision: plan.revision,
        pluginIds: plan.plugins.map(action => `${action.profileId}:${action.plugin.name}`),
        credentialKeys: plan.credentials.map(item => item.key),
        allowLifecycleScriptsFor: plan.plugins.filter(action => action.requiresScripts).map(action => `${action.profileId}:${action.plugin.name}`),
        conflictResolutions: Object.fromEntries(plan.conflicts.map(conflict => [conflict.id, 'remote' as const])),
      })
    }
    return pulled
  }

  async syncNow(): Promise<SyncRunResult> {
    return this.operation(async () => {
      const pulled = await this.restoreIncoming()
      if (this.needsReview()) return pulled
      const pushed = await this.pushSnapshot()
      this.loginError = undefined
      return { ...pushed, direction: 'both' }
    })
  }

  async push(): Promise<SyncRunResult> {
    return this.operation(() => this.pushSnapshot())
  }

  private async pushSnapshot(): Promise<SyncRunResult> {
    if (this.needsReview()) throw new Error('review the pending restore before pushing local state')
    const uploaded: string[] = []
    let committed = false
    try {
      const backend = this.requireBackend()
      const material = await this.active()
      const head = await backend.head()
      const state = await this.localState()
      if ((state.accepted?.revision ?? 0) !== head.revision)
        throw new Error('remote sync head changed; pull before pushing')
      if (
        state.accepted !== undefined &&
        (head.metadataHash !== snapshotMetadataHash(state.accepted) || head.snapshotId !== state.acceptedSnapshotId)
      ) {
        throw new Error('remote sync head does not match the locally accepted snapshot')
      }
      const collected = await this.collect(material)
      const publishedHash = this.manifestHash(collected.manifest, material.vaultKey)
      if (state.publishedHash === publishedHash)
        return { direction: 'push', revision: head.revision, status: await this.status() }
      const opaqueByHash = new Map(
        collected.privateBlobs.map(blob => [blob.sha256, vaultContentId(material.vaultKey, blob.sha256)]),
      )
      const manifest = JSON.parse(JSON.stringify(collected.manifest)) as SyncManifestV1
      for (const profile of manifest.profiles)
        for (const plugin of profile.plugins) {
          if (plugin.source.kind === 'private-bundle') {
            const opaque = opaqueByHash.get(plugin.source.sha256)
            if (opaque === undefined) throw new Error(`private bundle ${plugin.name} is missing from collection`)
            ;(plugin.source as { blobId: string }).blobId = opaque
          }
        }
      for (const blob of collected.privateBlobs) {
        const objectId = opaqueByHash.get(blob.sha256) as string
        const path = `${material.userId}/${material.vaultId}/${objectId}`
        const encrypted = encryptSyncObject(
          material.vaultKey,
          `private:${objectId}`,
          blob.content,
          `vault:${material.vaultId}:private:${objectId}`,
        )
        await backend.upload(path, Buffer.from(JSON.stringify(encrypted)))
        uploaded.push(path)
      }
      const snapshotId = randomUUID()
      const revision = head.revision + 1
      const generation = head.generation + 1
      const parentHash = state.accepted === undefined ? null : snapshotMetadataHash(state.accepted)
      const aad = snapshotAad({
        vaultId: material.vaultId,
        revision,
        generation,
        parentHash,
        authorDeviceId: material.deviceId,
      })
      const encrypted = encryptSyncObject(
        material.vaultKey,
        `snapshot:${snapshotId}`,
        Buffer.from(JSON.stringify(manifest)),
        aad,
      )
      const encryptedBytes = Buffer.from(JSON.stringify(encrypted))
      const metadata: SyncSnapshotMetadata = {
        vaultId: material.vaultId,
        revision,
        generation,
        parentHash,
        ciphertextHash: sha256(encryptedBytes),
        authorDeviceId: material.deviceId,
        createdAt: new Date().toISOString(),
      }
      const path = `${material.userId}/${material.vaultId}/${snapshotId}`
      await backend.upload(path, encryptedBytes)
      uploaded.push(path)
      await backend.commit({
        expectedRevision: head.revision,
        snapshotId,
        metadata,
        metadataHash: snapshotMetadataHash(metadata),
        signature: signSnapshotMetadata(metadata, material.keys.signingPrivateKey),
        blobPath: path,
        ...(head.snapshotId === undefined ? {} : { parentSnapshotId: head.snapshotId }),
      })
      committed = true
      const lastSyncAt = new Date().toISOString()
      await this.saveState({
        accepted: metadata,
        acceptedSnapshotId: snapshotId,
        baseline: redactedBaseline(manifest),
        publishedHash,
        lastSyncAt,
        ...(state.restartRequired === undefined ? {} : { restartRequired: state.restartRequired }),
      })
      return { direction: 'push', revision, status: await this.status() }
    } catch (error) {
      try {
        if (!committed) await this.backend?.deleteBlobs(uploaded)
      } catch {
        /* orphan cleanup is best effort */
      }
      throw error
    }
  }

  async pull(): Promise<SyncRunResult> {
    return this.operation(() => this.restoreIncoming())
  }

  private async pullSnapshot(): Promise<SyncRunResult> {
    const backend = this.requireBackend()
    const material = await this.active()
    let state = await this.localState()
    const snapshots = await backend.snapshotsAfter(state.accepted?.revision ?? 0)
    let latest: SyncManifestV1 | undefined
    for (const snapshot of snapshots) {
      if (!verifySnapshotMetadata(snapshot.metadata, snapshot.signature, snapshot.signingPublicKey))
        throw new Error('sync snapshot signature is invalid')
      if (snapshotMetadataHash(snapshot.metadata) !== snapshot.metadataHash)
        throw new Error('sync snapshot metadata hash is invalid')
      assertSnapshotAdvance(state.accepted, snapshot.metadata)
      const bytes = await backend.download(snapshot.blobPath)
      if (sha256(bytes) !== snapshot.metadata.ciphertextHash)
        throw new Error('sync snapshot ciphertext hash is invalid')
      const encrypted = JSON.parse(Buffer.from(bytes).toString('utf8')) as EncryptedSyncObject
      const aad = snapshotAad({
        vaultId: snapshot.metadata.vaultId,
        revision: snapshot.metadata.revision,
        generation: snapshot.metadata.generation,
        parentHash: snapshot.metadata.parentHash,
        authorDeviceId: snapshot.metadata.authorDeviceId,
      })
      const plaintext = decryptSyncObject(material.vaultKey, `snapshot:${snapshot.id}`, encrypted, aad)
      const manifest = JSON.parse(Buffer.from(plaintext).toString('utf8')) as SyncManifestV1
      const manifestVersion: unknown = manifest.version
      if (manifestVersion !== 1) throw new Error(`unsupported sync manifest version ${String(manifestVersion)}`)
      latest = manifest
      state = { ...state, accepted: snapshot.metadata, acceptedSnapshotId: snapshot.id }
    }
    if (latest !== undefined) {
      const local = (await this.collect(material)).manifest
      const plan = this.buildRestorePlan(state.accepted as SyncSnapshotMetadata, state.baseline, local, latest)
      this.pendingPlan = plan
      this.pendingManifest = latest
      this.pendingAccepted = {
        metadata: state.accepted as SyncSnapshotMetadata,
        snapshotId: state.acceptedSnapshotId as string,
      }
      await this.prepareProfiles(latest)
      await this.applyHarmless(plan, latest)
      this.ctx.emit('sync/restore-plan', plan)
    }
    return {
      direction: 'pull',
      ...(state.accepted === undefined ? {} : { revision: state.accepted.revision }),
      ...(this.pendingPlan === undefined ? {} : { restorePlan: this.pendingPlan }),
      status: await this.status(),
    }
  }

  private buildRestorePlan(
    metadata: SyncSnapshotMetadata,
    baseline: SyncManifestV1 | undefined,
    local: SyncManifestV1,
    remote: SyncManifestV1,
  ): SyncRestorePlan {
    const harmlessFiles: SyncRestorePlan['harmlessFiles'][number][] = []
    const conflicts: SyncConflict[] = []
    for (const category of ['skills', 'presets', 'settings'] as const) {
      const base = new Map((baseline?.[category] ?? []).map(file => [file.path, file.sha256]))
      const here = new Map(local[category].map(file => [file.path, file.sha256]))
      const there = new Set(remote[category].map(file => file.path))
      for (const file of remote[category]) {
        const localHash = here.get(file.path)
        const baseHash = base.get(file.path)
        if (localHash === file.sha256) continue
        if (file.sha256 === baseHash) continue
        if (localHash !== baseHash) {
          conflicts.push({
            id: `${category}:${file.path}`,
            category,
            key: file.path,
            secret: false,
            sourceDeviceId: remote.sourceDeviceId,
            remoteChangedAt: remote.createdAt,
          })
        } else harmlessFiles.push({ category, path: file.path, change: localHash === undefined ? 'add' : 'update' })
      }
      if (category !== 'settings')
        for (const [path, baseHash] of base) {
          if (there.has(path) || !here.has(path)) continue
          if (here.get(path) === baseHash) harmlessFiles.push({ category, path, change: 'delete' })
          else
            conflicts.push({
              id: `${category}:${path}`,
              category,
              key: path,
              secret: false,
              sourceDeviceId: remote.sourceDeviceId,
              remoteChangedAt: remote.createdAt,
            })
        }
    }
    for (const profile of remote.profiles) {
      const here = local.profiles.find(value => value.id === profile.id)?.profilePatch
      const base = baseline?.profiles.find(value => value.id === profile.id)?.profilePatch
      if (canonicalJson(here ?? null) === canonicalJson(profile.profilePatch ?? null)) continue
      if (canonicalJson(profile.profilePatch ?? null) === canonicalJson(base ?? null)) continue
      const key = `profiles/${profile.id}/cordis.patch.yml`
      if (canonicalJson(here ?? null) !== canonicalJson(base ?? null)) {
        conflicts.push({
          id: `profiles:${profile.id}`,
          category: 'profiles',
          key,
          secret: false,
          sourceDeviceId: remote.sourceDeviceId,
          remoteChangedAt: remote.createdAt,
        })
      } else harmlessFiles.push({ category: 'profiles', path: key, change: here === undefined ? 'add' : 'update' })
    }
    const remoteHome = remote.profiles.find(value => value.homePatch !== undefined)?.homePatch
    const localHome = local.profiles.find(value => value.homePatch !== undefined)?.homePatch
    const baseHome = baseline?.profiles.find(value => value.homePatch !== undefined)?.homePatch
    if (remoteHome !== undefined && canonicalJson(localHome ?? null) !== canonicalJson(remoteHome)
      && canonicalJson(remoteHome) !== canonicalJson(baseHome ?? null)) {
      if (canonicalJson(localHome ?? null) !== canonicalJson(baseHome ?? null)) {
        conflicts.push({
          id: 'profiles:home',
          category: 'profiles',
          key: 'cordis.patch.yml',
          secret: false,
          sourceDeviceId: remote.sourceDeviceId,
          remoteChangedAt: remote.createdAt,
        })
      } else
        harmlessFiles.push({
          category: 'profiles',
          path: 'cordis.patch.yml',
          change: localHome === undefined ? 'add' : 'update',
        })
    }
    const plugins = remote.profiles.flatMap(profile =>
      profile.plugins
        .filter((plugin) => {
          const localPlugin = local.profiles
            .find(value => value.id === profile.id)
            ?.plugins.find(value => value.name === plugin.name)
          const basePlugin = baseline?.profiles
            .find(value => value.id === profile.id)
            ?.plugins.find(value => value.name === plugin.name)
          if (comparablePlugin(localPlugin) === comparablePlugin(plugin)) return false
          if (comparablePlugin(plugin) === comparablePlugin(basePlugin)) return false
          if (comparablePlugin(localPlugin) !== comparablePlugin(basePlugin))
            conflicts.push({
              id: `plugins:${profile.id}:${plugin.name}`,
              category: 'plugins',
              key: `${profile.id}:${plugin.name}`,
              secret: false,
              sourceDeviceId: remote.sourceDeviceId,
              remoteChangedAt: remote.createdAt,
            })
          return true
        })
        .map(plugin => ({
          profileId: profile.id,
          plugin,
          changedFiles: [`profiles/${profile.id}/package.json`],
          requiresScripts: Object.keys(plugin.lifecycleScripts).length > 0,
        })),
    )
    const localCredentials = new Map(local.credentials.map(value => [value.key, value]))
    const credentials: SyncRestorePlan['credentials'][number][] = []
    for (const credential of remote.credentials) {
      const localCredential = localCredentials.get(credential.key)
      if (localCredential === undefined)
        credentials.push({
          key: credential.key,
          kind: credential.kind,
          sourceDeviceId: remote.sourceDeviceId,
          updatedAt: credential.updatedAt,
        })
      else if (canonicalJson(localCredential.value) !== canonicalJson(credential.value))
        conflicts.push({
          id: `credentials:${credential.key}`,
          category: 'credentials',
          key: credential.key,
          secret: true,
          localChangedAt: localCredential.updatedAt,
          remoteChangedAt: credential.updatedAt,
          sourceDeviceId: remote.sourceDeviceId,
        })
    }
    return {
      revision: metadata.revision,
      harmlessFiles,
      plugins,
      credentials,
      conflicts,
      restartRequired: plugins.length > 0,
    }
  }

  private async prepareProfiles(manifest: SyncManifestV1): Promise<void> {
    for (const profile of manifest.profiles) {
      const path = join(this.dshHome, 'profiles', safeRelative(profile.id), 'package.json')
      try { await stat(path) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        await writeFileAtomic(path, `${JSON.stringify({ private: true, type: 'module', dependencies: {}, dsh: { profile: { bundles: [] } } }, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
      }
    }
  }

  private async backupAndWrite(target: string, content: string): Promise<void> {
    const relative = safeRelative(resolve(target).slice(resolve(this.dshHome).length + 1))
    const backup = join(this.dshHome, 'sync', 'backups', new Date().toISOString().replaceAll(':', '-'), relative)
    try {
      await mkdir(resolve(backup, '..'), { recursive: true, mode: 0o700 })
      await copyFile(target, backup)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await writeFileAtomic(target, content, { mode: 0o600, dirMode: 0o700 })
  }

  private async backupAndDelete(target: string): Promise<void> {
    const relative = safeRelative(resolve(target).slice(resolve(this.dshHome).length + 1))
    const backup = join(this.dshHome, 'sync', 'backups', new Date().toISOString().replaceAll(':', '-'), relative)
    try {
      await mkdir(resolve(backup, '..'), { recursive: true, mode: 0o700 })
      await copyFile(target, backup)
      await rm(target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  private async applyHarmless(plan: SyncRestorePlan, manifest: SyncManifestV1): Promise<void> {
    for (const action of plan.harmlessFiles) {
      if (plan.conflicts.some(conflict => conflict.category === action.category && conflict.key === action.path))
        continue
      if (action.category === 'profiles') {
        if (action.path === 'cordis.patch.yml') {
          const homePatch = manifest.profiles.find(value => value.homePatch !== undefined)?.homePatch
          if (typeof homePatch === 'string')
            await this.backupAndWrite(join(this.dshHome, 'cordis.patch.yml'), homePatch)
          continue
        }
        const match = /^profiles\/([^/]+)\/cordis\.patch\.yml$/.exec(action.path)
        const profile = match?.[1] === undefined ? undefined : manifest.profiles.find(value => value.id === match[1])
        if (profile !== undefined && typeof profile.profilePatch === 'string')
          await this.backupAndWrite(join(this.dshHome, safeRelative(action.path)), profile.profilePatch)
        continue
      }
      if (action.change === 'delete') {
        const root = action.category === 'skills' ? join(this.dshHome, 'skills') : join(this.dshHome, '.agent-presets')
        await this.backupAndDelete(join(root, safeRelative(action.path)))
        continue
      }
      const file = manifest[action.category].find(value => value.path === action.path)
      if (file === undefined) continue
      if (action.category === 'settings') {
        const settings = this.ctx.get('settings')
        if (settings === undefined) throw new Error('settings provider is required to restore settings')
        const sections = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) as Record<
          string,
          Record<string, unknown>
        >
        await settings.restoreDocument(sections)
      } else {
        const root = action.category === 'skills' ? join(this.dshHome, 'skills') : join(this.dshHome, '.agent-presets')
        await this.backupAndWrite(
          join(root, safeRelative(file.path)),
          Buffer.from(file.content, 'base64').toString('utf8'),
        )
      }
    }
  }

  private async applyResolvedConflicts(
    plan: SyncRestorePlan,
    manifest: SyncManifestV1,
    resolutions: SyncRestoreApproval['conflictResolutions'],
  ): Promise<void> {
    for (const conflict of plan.conflicts) {
      if (
        resolutions[conflict.id] !== 'remote' ||
        conflict.secret ||
        conflict.category === 'plugins' ||
        conflict.category === 'credentials'
      )
        continue
      if (conflict.category === 'profiles') {
        if (conflict.key === 'cordis.patch.yml') {
          const homePatch = manifest.profiles.find(value => value.homePatch !== undefined)?.homePatch
          if (typeof homePatch === 'string')
            await this.backupAndWrite(join(this.dshHome, 'cordis.patch.yml'), homePatch)
          continue
        }
        const match = /^profiles\/([^/]+)\/cordis\.patch\.yml$/.exec(conflict.key)
        const profile = match?.[1] === undefined ? undefined : manifest.profiles.find(value => value.id === match[1])
        if (profile !== undefined && typeof profile.profilePatch === 'string')
          await this.backupAndWrite(join(this.dshHome, safeRelative(conflict.key)), profile.profilePatch)
        continue
      }
      const file = manifest[conflict.category].find(value => value.path === conflict.key)
      if (conflict.category === 'settings') {
        if (file === undefined) continue
        const settings = this.ctx.get('settings')
        if (settings === undefined) throw new Error('settings provider is required to restore settings')
        const sections = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) as Record<
          string,
          Record<string, unknown>
        >
        await settings.restoreDocument(sections)
      } else {
        const root =
          conflict.category === 'skills' ? join(this.dshHome, 'skills') : join(this.dshHome, '.agent-presets')
        if (file === undefined) await this.backupAndDelete(join(root, safeRelative(conflict.key)))
        else
          await this.backupAndWrite(
            join(root, safeRelative(file.path)),
            Buffer.from(file.content, 'base64').toString('utf8'),
          )
      }
    }
  }

  private async materializePrivatePlugin(
    material: ActiveMaterial,
    action: SyncRestorePlan['plugins'][number],
  ): Promise<string> {
    const source = action.plugin.source
    if (source.kind !== 'private-bundle') throw new Error('private plugin source expected')
    const blobPath = `${material.userId}/${material.vaultId}/${source.blobId}`
    const encryptedBytes = await this.requireBackend().download(blobPath)
    const encrypted = JSON.parse(Buffer.from(encryptedBytes).toString('utf8')) as EncryptedSyncObject
    const plaintext = decryptSyncObject(
      material.vaultKey,
      `private:${source.blobId}`,
      encrypted,
      `vault:${material.vaultId}:private:${source.blobId}`,
    )
    if (plaintext.byteLength !== source.size || sha256(plaintext) !== source.sha256)
      throw new Error(`private plugin ${action.plugin.name} failed integrity validation`)

    const root = join(this.dshHome, 'sync', 'private-plugins')
    const destination = join(root, source.blobId)
    try {
      if ((await stat(destination)).isDirectory()) return destination
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await mkdir(root, { recursive: true, mode: 0o700 })
    const temporary = await mkdtemp(join(root, '.incoming-'))
    const archive = join(temporary, 'bundle.tgz')
    const unpacked = join(temporary, 'unpacked')
    try {
      await writeFile(archive, plaintext, { mode: 0o600 })
      let entries = 0
      let expandedBytes = 0
      await listTar({
        file: archive,
        onReadEntry: (entry) => {
          assertSafeArchiveEntry(entry.path, entry.type)
          entries += 1
          expandedBytes += entry.size
          if (entries > this.limits.maxItems || expandedBytes > this.limits.maxPrivateBundleBytes)
            throw new Error('private plugin archive exceeds extraction limits')
        },
      })
      await mkdir(unpacked, { recursive: true, mode: 0o700 })
      await extractTar({ file: archive, cwd: unpacked, strip: 1, preservePaths: false, noMtime: true })
      const pkg = JSON.parse(await readFile(join(unpacked, 'package.json'), 'utf8')) as RestoredPackageJson
      if (pkg.name !== action.plugin.name)
        throw new Error(`private plugin archive is named ${String(pkg.name)}, expected ${action.plugin.name}`)
      if (
        JSON.stringify(expectedLifecycleScripts(action.plugin)) !==
        JSON.stringify(
          Object.fromEntries(
            Object.entries(pkg.scripts ?? {}).filter(([name]) =>
              ['preinstall', 'install', 'postinstall', 'prepare'].includes(name),
            ),
          ),
        )
      ) {
        throw new Error(`private plugin ${action.plugin.name} lifecycle scripts differ from the reviewed snapshot`)
      }
      const exports = [
        ...(typeof pkg.main === 'string' ? [pkg.main] : []),
        ...(typeof pkg.module === 'string' ? [pkg.module] : []),
        ...exportedFiles(pkg.exports),
      ].filter(path => !path.includes('*'))
      if (exports.length === 0) throw new Error(`private plugin ${action.plugin.name} has no built exports`)
      for (const path of exports)
        if (!(await stat(resolve(unpacked, safeRelative(path)))).isFile())
          throw new Error(`private plugin ${action.plugin.name} is missing built export ${path}`)
      await rename(unpacked, destination)
      return destination
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  }

  private async installPlugin(
    material: ActiveMaterial,
    action: SyncRestorePlan['plugins'][number],
    scriptsApproved: boolean,
  ): Promise<void> {
    const id = `${action.profileId}:${action.plugin.name}`
    const source = action.plugin.source
    if (source.kind !== 'private-bundle' && action.requiresScripts && !scriptsApproved) {
      throw new Error(`plugin ${id} requires a second approval for its lifecycle scripts`)
    }
    const profileDir = join(this.dshHome, 'profiles', safeRelative(action.profileId))
    const manifestPath = join(profileDir, 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as RestoredPackageJson
    const specifier =
      source.kind === 'registry'
        ? `${source.package}@${source.version}`
        : source.kind === 'git'
          ? `${source.repository}#${source.commit}`
          : `file:${await this.materializePrivatePlugin(material, action)}`
    await this.backupAndWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    const installArgs = ['add', '--save-exact', specifier]
    if (source.kind === 'private-bundle' || !action.requiresScripts) installArgs.push('--ignore-scripts')
    else installArgs.push(`--allow-build=${action.plugin.name}`)
    await runPnpm(profileDir, installArgs)
    const installed = JSON.parse(
      await readFile(join(profileDir, 'node_modules', action.plugin.name, 'package.json'), 'utf8'),
    ) as RestoredPackageJson
    if (installed.name !== action.plugin.name) throw new Error(`installed plugin name mismatch for ${id}`)
    if (source.kind === 'registry') {
      if (installed.version !== source.version) throw new Error(`installed plugin version mismatch for ${id}`)
      const lock = parseYaml(await readFile(join(profileDir, 'pnpm-lock.yaml'), 'utf8')) as {
        packages?: Record<string, { resolution?: { integrity?: string } }>
      }
      const integrity = lock.packages?.[`${source.package}@${source.version}`]?.resolution?.integrity
      if (integrity !== source.integrity) throw new Error(`installed plugin integrity mismatch for ${id}`)
    }
    const after = JSON.parse(await readFile(manifestPath, 'utf8')) as RestoredPackageJson
    const profile = this.pendingManifest?.profiles.find(value => value.id === action.profileId)
    const current = after.dsh?.profile?.bundles ?? []
    const desired = profile?.bundleOrder ?? current
    const bundles = action.plugin.enabled
      ? [...desired.filter(name => current.includes(name) || name === action.plugin.name)]
      : current.filter(name => name !== action.plugin.name)
    await writeFileAtomic(
      manifestPath,
      `${JSON.stringify({ ...after, dsh: { ...after.dsh, profile: { ...after.dsh?.profile, bundles } } }, null, 2)}\n`,
      { mode: 0o600, dirMode: 0o700 },
    )
  }

  restorePlan(): Promise<SyncRestorePlan | undefined> {
    return Promise.resolve(this.pendingPlan)
  }

  async applyRestore(approval: SyncRestoreApproval): Promise<SyncRunResult> {
    return this.operation(() => this.applyReviewedRestore(approval))
  }

  private async applyReviewedRestore(approval: SyncRestoreApproval): Promise<SyncRunResult> {
    const plan = this.pendingPlan
    const manifest = this.pendingManifest
    const accepted = this.pendingAccepted
    if (plan === undefined || manifest === undefined || accepted === undefined || plan.revision !== approval.revision)
      throw new Error('restore plan is missing or stale')
    for (const conflict of plan.conflicts)
      if (approval.conflictResolutions[conflict.id] === undefined)
        throw new Error(`restore conflict ${conflict.id} requires a local or remote choice`)
    const requested = new Set(approval.pluginIds)
    const allowedScripts = new Set(approval.allowLifecycleScriptsFor)
    const material = requested.size === 0 ? undefined : await this.active()
    for (const action of plan.plugins) {
      const id = `${action.profileId}:${action.plugin.name}`
      const conflict = plan.conflicts.find(value => value.category === 'plugins' && value.key === id)
      if (requested.has(id) && (conflict === undefined || approval.conflictResolutions[conflict.id] === 'remote'))
        await this.installPlugin(material as ActiveMaterial, action, allowedScripts.has(id))
    }
    await this.applyResolvedConflicts(plan, manifest, approval.conflictResolutions)
    const credentials = this.ctx.get('credentials')
    const approvedCredentials = new Set([
      ...approval.credentialKeys,
      ...plan.conflicts
        .filter(conflict => conflict.secret && approval.conflictResolutions[conflict.id] === 'remote')
        .map(conflict => conflict.key),
    ])
    if (approvedCredentials.size > 0 && credentials === undefined) throw new Error('credentials provider is required to restore API keys')
    if (credentials !== undefined)
      for (const key of approvedCredentials) {
        const selected = manifest.credentials.find(value => value.key === key)
        if (selected === undefined) continue
        if (selected.kind === 'reference' && typeof selected.value === 'string')
          await credentials.set(credentialRef(key), selected.value)
        else await credentials.modifyRecord(parseCredentialKey(key), () => Promise.resolve(selected.value as never))
      }
    for (const profile of manifest.profiles) {
      const path = join(this.dshHome, 'profiles', safeRelative(profile.id), 'package.json')
      const pkg = JSON.parse(await readFile(path, 'utf8')) as RestoredPackageJson
      const installed = new Set(Object.keys(pkg.dependencies ?? {}))
      const bundles = profile.bundleOrder.filter(name => !profile.plugins.some(plugin => plugin.name === name) || installed.has(name))
      await this.backupAndWrite(path, `${JSON.stringify({ ...pkg, dsh: { ...pkg.dsh, profile: { ...pkg.dsh?.profile, bundles } } }, null, 2)}\n`)
    }
    const state = await this.localState()
    const materialForState = await this.active()
    await this.saveState({
      ...state,
      accepted: accepted.metadata,
      acceptedSnapshotId: accepted.snapshotId,
      baseline: redactedBaseline(manifest),
      publishedHash: this.manifestHash(manifest, materialForState.vaultKey),
      lastSyncAt: new Date().toISOString(),
      restartRequired: state.restartRequired || approval.pluginIds.length > 0,
    })
    this.pendingPlan = undefined
    this.pendingManifest = undefined
    this.pendingAccepted = undefined
    return { direction: 'pull', revision: plan.revision, status: await this.status() }
  }

  async devices(): Promise<readonly SyncDevice[]> {
    const material = await this.active()
    return (await this.requireBackend().devices()).map(row => ({
      id: row.id,
      name: row.name,
      platform: row.platform,
      status: row.status,
      createdAt: row.created_at,
      ...(row.approved_at === null ? {} : { approvedAt: row.approved_at }),
      ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at }),
      ...(row.last_seen_at === null ? {} : { lastSeenAt: row.last_seen_at }),
      current: row.id === material.deviceId,
    }))
  }

  async approveDevice(deviceId: string): Promise<void> {
    const material = await this.active()
    const device = (await this.requireBackend().devices()).find(value => value.id === deviceId)
    if (device === undefined || device.status !== 'pending') throw new Error('pending sync device not found')
    await this.requireBackend().approveDevice(
      deviceId,
      wrapVaultKeyForDevice(material.vaultKey, device.encryption_public_key),
    )
  }
  async revokeDevice(deviceId: string): Promise<void> {
    await this.active()
    await this.requireBackend().revokeDevice(deviceId)
  }
  async regenerateRecoveryKey(): Promise<string> {
    const material = await this.active()
    const recoveryKey = generateRecoveryKey()
    await this.requireBackend().rotateRecovery(material.vaultId, createRecoveryEnvelope(material.vaultKey, recoveryKey))
    return recoveryKey
  }
  async deleteCloudData(): Promise<void> {
    if (this.running) throw new Error('a sync operation is already running')
    this.running = true
    try {
      await this.active()
      await this.requireBackend().deleteCloudData()
      await this.logout()
      await this.saveState({})
    } finally {
      this.running = false
    }
  }
}

export default SupabaseSyncProvider
