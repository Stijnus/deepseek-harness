import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { User } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canonicalJson, encryptSyncObject, generateDeviceKeys, generateVaultKey, sha256,
  signSnapshotMetadata, snapshotMetadataHash,
  type SyncManifestV1, type SyncSnapshotMetadata,
} from '@deepseek-ai/dsh-sync'
import SupabaseSyncProvider from '../src/index.ts'
import type { RemoteSnapshot, SyncBackend } from '../src/backend.ts'
import type { SecureSyncStorage } from '../src/keyring.ts'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'
import { MemorySettings } from '../../../settings/settings/tests/memory.ts'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function harness(
  local: string,
  remote: string,
  baseline?: string,
  restoreMode: 'automatic' | 'review' = 'review',
  accountData = false,
  pluginData = false,
) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-sync-transfer-'))
  cleanups.push(() => rm(home, { recursive: true, force: true }))
  await mkdir(join(home, 'skills', 'demo'), { recursive: true })
  await writeFile(join(home, 'skills', 'demo', 'SKILL.md'), local)
  const keys = generateDeviceKeys()
  const vaultKey = generateVaultKey()
  const secrets = new Map([
    ['device-keys', JSON.stringify(keys)], ['vault-key', Buffer.from(vaultKey).toString('base64url')],
    ['vault-id', 'vault'], ['device-id', 'device'],
  ])
  const storage: SecureSyncStorage = {
    get: async key => secrets.get(key),
    set: async (key, value) => { secrets.set(key, value) },
    delete: async (key) => { secrets.delete(key) },
    assertAvailable: async () => {},
  }
  const manifest = (content: string): SyncManifestV1 => {
    const settings = Buffer.from(`${JSON.stringify({ 'missing-plugin': { apiKey: 'settings-secret', enabled: true } }, null, 2)}\n`)
    return {
      version: 1, createdAt: '2026-09-02T00:00:00Z', sourceDeviceId: 'other-device',
      categories: [
        'skills',
        ...(accountData ? ['settings' as const, 'credentials' as const] : []),
        ...(pluginData ? ['profiles' as const, 'plugins' as const] : []),
      ],
      profiles: pluginData
        ? [{
          id: 'web', bundleOrder: ['@example/synced-plugin'], plugins: [{
            name: '@example/synced-plugin', enabled: true, lifecycleScripts: {},
            source: { kind: 'registry', package: '@example/synced-plugin', version: '1.2.3', integrity: 'sha512-test' },
          }],
        }]
        : [],
      presets: [],
      settings: accountData
        ? [{ path: 'settings.json', sha256: sha256(settings), content: settings.toString('base64') }]
        : [],
      credentials: accountData
        ? [{ key: 'DEEPSEEK_API_KEY', kind: 'reference', value: 'synced-secret', updatedAt: '2026-09-02T00:00:00Z' }]
        : [],
      credentialSelections: accountData
        ? [{ key: 'DEEPSEEK_API_KEY', kind: 'reference', selected: true }]
        : [],
      skills: [{ path: 'demo/SKILL.md', sha256: sha256(Buffer.from(content)), content: Buffer.from(content).toString('base64') }],
    }
  }
  if (baseline !== undefined) {
    await mkdir(join(home, 'sync'), { recursive: true })
    await writeFile(join(home, 'sync', 'state.json'), JSON.stringify({ baseline: manifest(baseline) }))
  }
  const fields = { vaultId: 'vault', revision: 1, generation: 1, parentHash: null, authorDeviceId: 'other-device' }
  const bytes = Buffer.from(JSON.stringify(encryptSyncObject(vaultKey, 'snapshot:remote', Buffer.from(JSON.stringify(manifest(remote))), canonicalJson(fields))))
  const metadata: SyncSnapshotMetadata = { ...fields, ciphertextHash: sha256(bytes), createdAt: '2026-09-02T00:00:00Z' }
  const snapshot: RemoteSnapshot = {
    id: 'remote', metadata, metadataHash: snapshotMetadataHash(metadata), blobPath: 'remote-blob',
    signingPublicKey: keys.signingPublicKey, signature: signSnapshotMetadata(metadata, keys.signingPrivateKey),
  }
  const backend = {
    currentUser: vi.fn(async (): Promise<User | undefined> => ({ id: 'user' } as User)),
    beginGitHub: vi.fn(async (redirect: string) => redirect),
    exchangeCode: vi.fn(async () => { throw new Error('authorization code expired') }),
    logout: vi.fn(async () => { backend.currentUser.mockResolvedValue(undefined) }),
    deleteCloudData: vi.fn(async () => {}),
    enrollmentState: async () => ({ hasVault: true, vaultId: 'vault', deviceId: 'device', deviceStatus: 'active' as const }),
    registerDeviceInstallation: async () => {},
    subscribeToHead: () => () => {},
    snapshotsAfter: vi.fn(async (revision: number) => revision === 0 ? [snapshot] : []),
    download: async () => bytes,
    head: async () => ({ id: 'vault', userId: 'user', revision: 1, generation: 1, snapshotId: 'remote', metadataHash: snapshot.metadataHash }),
    upload: vi.fn(async () => {}),
    commit: vi.fn(async () => ({})),
    deleteBlobs: vi.fn(async () => {}),
  }
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await Promise.all([ctx.plugin(MemoryCredentials), ctx.plugin(MemorySettings)])
  const provider = new SupabaseSyncProvider(ctx, {
    dshHome: home,
    watch: false,
    restoreMode,
    categories: [
      'skills',
      ...(accountData ? ['settings' as const, 'credentials' as const] : []),
      ...(pluginData ? ['profiles' as const, 'plugins' as const] : []),
    ],
  }, {
    storage, backend: backend as unknown as SyncBackend,
  })
  return { provider, backend, ctx, home, file: join(home, 'skills', 'demo', 'SKILL.md') }
}

describe('reviewed sync transfers', () => {
  it('automatically restores a first computer setup after authentication and approval', async () => {
    const { provider, file } = await harness('empty target', 'complete setup', undefined, 'automatic')
    const result = await provider.syncNow()
    expect(result.direction).toBe('both')
    expect(await readFile(file, 'utf8')).toBe('complete setup')
    expect(await provider.restorePlan()).toBeUndefined()
  })

  it('automatically restores saved API keys and settings for an uninstalled plugin', async () => {
    const { provider, ctx } = await harness('empty target', 'complete setup', undefined, 'automatic', true)

    await provider.syncNow()

    expect(await ctx.credentials.readStoredReference(credentialRef('DEEPSEEK_API_KEY'))).toBe('synced-secret')
    expect(ctx.settings.exportDocument()).toEqual({
      'missing-plugin': { apiKey: 'settings-secret', enabled: true },
    })
  })

  it('selects every authenticated plugin for automatic installation', async () => {
    const { provider } = await harness('empty target', 'complete setup', undefined, 'automatic', false, true)
    const install = vi.spyOn(
      provider as unknown as { installPlugin: (...args: unknown[]) => Promise<void> },
      'installPlugin',
    ).mockResolvedValue()

    await provider.syncNow()

    expect(install).toHaveBeenCalledOnce()
    expect(install.mock.calls[0]?.[1]).toMatchObject({
      profileId: 'web',
      plugin: { name: '@example/synced-plugin', source: { version: '1.2.3' } },
    })
    expect(await provider.status()).toMatchObject({ restartRequired: true })
  })

  it('preserves divergent files on first pull and stops sync-now before publication', async () => {
    const { provider, backend, file } = await harness('local', 'remote')
    const result = await provider.syncNow()
    expect(result.direction).toBe('pull')
    expect(result.restorePlan?.conflicts).toMatchObject([{ id: 'skills:demo/SKILL.md' }])
    expect(await readFile(file, 'utf8')).toBe('local')
    expect(backend.upload).not.toHaveBeenCalled()
    await expect(provider.push()).rejects.toThrow('review the pending restore')
    await provider.applyRestore({ revision: 1, pluginIds: [], credentialKeys: [], allowLifecycleScriptsFor: [], conflictResolutions: { 'skills:demo/SKILL.md': 'remote' } })
    expect(await readFile(file, 'utf8')).toBe('remote')
    await writeFile(file, 'remote plus local')
    await provider.push()
    expect(backend.commit).toHaveBeenCalledOnce()
  })

  it('downloads an unapplied reviewed revision again after the pending plan is lost', async () => {
    const { provider, backend } = await harness('local', 'remote')

    await provider.pull()
    await provider.pull()

    expect(backend.snapshotsAfter).toHaveBeenNthCalledWith(1, 0)
    expect(backend.snapshotsAfter).toHaveBeenNthCalledWith(2, 0)
    expect((await provider.restorePlan())?.revision).toBe(1)
  })

  it('preserves a local-only edit when the remote file still matches the baseline', async () => {
    const { provider, file } = await harness('local edit', 'original', 'original')
    const result = await provider.syncNow()
    expect(result.direction).toBe('both')
    expect(await readFile(file, 'utf8')).toBe('local edit')
  })

  it('rejects restore and cloud deletion while a pull is in flight', async () => {
    const { provider, backend } = await harness('local', 'remote')
    await provider.pull()
    const entered = Promise.withResolvers<undefined>()
    const downloaded = Promise.withResolvers<RemoteSnapshot[]>()
    backend.snapshotsAfter.mockImplementationOnce(() => {
      entered.resolve(undefined)
      return downloaded.promise
    })
    const pulling = provider.pull()
    try {
      await entered.promise
      await expect(provider.applyRestore({
        revision: 1, pluginIds: [], credentialKeys: [], allowLifecycleScriptsFor: [],
        conflictResolutions: { 'skills:demo/SKILL.md': 'remote' },
      })).rejects.toThrow('already running')
      await expect(provider.deleteCloudData()).rejects.toThrow('already running')
      expect(backend.deleteCloudData).not.toHaveBeenCalled()
    } finally {
      downloaded.resolve([])
      await pulling
    }
  })

  it('reports callback failures in status so the browser can display them', async () => {
    const { provider, backend } = await harness('local', 'remote')
    backend.currentUser.mockResolvedValue(undefined)
    const start = await provider.loginWithGitHub()
    const callback = new URL(start.authorizationUrl!)
    callback.searchParams.set('code', 'expired-code')
    await fetch(callback)
    await expect.poll(() => provider.status()).toMatchObject({
      authenticated: false, state: 'error', lastError: 'authorization code expired',
    })
    await provider.loginWithGitHub()
    expect(await provider.status()).toMatchObject({ state: 'signed-out' })
  })

  it('signs out after cloud deletion so refreshing cannot recreate the vault', async () => {
    const { provider, backend, file } = await harness('local', 'remote')
    await provider.deleteCloudData()
    expect(backend.deleteCloudData).toHaveBeenCalledOnce()
    expect(backend.logout).toHaveBeenCalledOnce()
    expect(await provider.status()).toMatchObject({ authenticated: false, state: 'signed-out' })
    expect(await readFile(file, 'utf8')).toBe('local')
  })

  it('does not delete committed ciphertext when local checkpoint persistence fails', async () => {
    const { provider, backend, home } = await harness('same', 'same')
    await provider.pull()
    await writeFile(join(home, 'skills', 'demo', 'SKILL.md'), 'changed after pull')
    backend.commit.mockImplementationOnce(async () => {
      await rm(join(home, 'sync', 'state.json'))
      await mkdir(join(home, 'sync', 'state.json'))
      return {}
    })
    await expect(provider.push()).rejects.toThrow()
    expect(backend.commit).toHaveBeenCalledOnce()
    expect(backend.deleteBlobs).not.toHaveBeenCalled()
  })
})
