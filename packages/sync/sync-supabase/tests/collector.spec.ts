import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assertSafeArchiveEntry,
  classifyPluginSource,
  collectSyncManifest,
  packPrivatePlugin,
} from '../src/collector.ts'

async function privatePlugin(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sync-plugin-'))
  await mkdir(join(root, 'lib'))
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'private-plugin',
      version: '1.0.0',
      main: './lib/index.js',
      files: ['lib'],
      scripts: { postinstall: 'do-not-run' },
    }),
  )
  await writeFile(join(root, 'lib/index.js'), 'export const safe = true\n')
  return root
}

describe('portable plugin collection', () => {
  it('normalizes registry sources to exact version and integrity', async () => {
    const value = await classifyPluginSource('/profile', 'plugin', '^1.0.0', '1.2.3', {
      packages: { 'plugin@1.2.3': { resolution: { integrity: 'sha512-example' } } },
    })
    expect(value.source).toEqual({ kind: 'registry', package: 'plugin', version: '1.2.3', integrity: 'sha512-example' })
  })

  it('requires Git dependencies to use a full commit', async () => {
    await expect(
      classifyPluginSource('/profile', 'plugin', 'https://example.test/repo.git#abc123', 'ignored', {}),
    ).rejects.toThrow(/full commit/)
    const commit = '0123456789abcdef0123456789abcdef01234567'
    await expect(
      classifyPluginSource('/profile', 'plugin', `https://example.test/repo.git#${commit}`, 'ignored', {}),
    ).resolves.toMatchObject({ source: { kind: 'git', commit } })
  })

  it('creates a content-addressed prebuilt private bundle without running scripts', async () => {
    const root = await privatePlugin()
    const blob = await packPrivatePlugin(root)
    expect(blob.packageName).toBe('private-plugin')
    expect(blob.content.byteLength).toBeGreaterThan(0)
    expect(blob.blobId).toBe(blob.sha256)
  })

  it('refuses missing built exports and symlinks', async () => {
    const missing = await privatePlugin()
    await writeFile(join(missing, 'package.json'), JSON.stringify({ name: 'private-plugin', main: './lib/missing.js' }))
    await expect(packPrivatePlugin(missing)).rejects.toThrow(/missing built export/)
    const linked = await privatePlugin()
    await symlink(join(linked, 'lib/index.js'), join(linked, 'lib/alias.js'))
    await writeFile(
      join(linked, 'package.json'),
      JSON.stringify({ name: 'private-plugin', main: './lib/index.js', files: ['lib'] }),
    )
    await expect(packPrivatePlugin(linked)).rejects.toThrow(/symlink/)
  })

  it('rejects traversal and link archive entries', () => {
    expect(() => {
      assertSafeArchiveEntry('package/../../secret', 'File')
    }).toThrow(/unsafe archive path/)
    expect(() => {
      assertSafeArchiveEntry('package/link', 'SymbolicLink')
    }).toThrow(/unsafe archive link/)
    expect(() => {
      assertSafeArchiveEntry('elsewhere/file', 'File')
    }).toThrow(/outside package/)
  })

  it('collects profile and home patch content while refusing likely inline secrets', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-sync-home-'))
    const profile = join(home, 'profiles', 'web')
    await mkdir(profile, { recursive: true })
    await writeFile(
      join(profile, 'package.json'),
      JSON.stringify({ name: 'web', dependencies: {}, dsh: { profile: { bundles: ['base', 'private'] } } }),
    )
    await writeFile(join(profile, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies: {}\n")
    await writeFile(
      join(profile, 'cordis.patch.yml'),
      '- id: harmless\n  Authorization: !!js "`Bearer ${process.env.GITHUB_TOKEN}`"\n',
    )
    await writeFile(join(home, 'cordis.patch.yml'), '- id: home\n')
    const collected = await collectSyncManifest({ dshHome: home, sourceDeviceId: 'device', categories: ['profiles'] })
    expect(collected.manifest.profiles[0]).toMatchObject({
      bundleOrder: ['base', 'private'],
      profilePatch: '- id: harmless\n  Authorization: !!js "`Bearer ${process.env.GITHUB_TOKEN}`"\n',
      homePatch: '- id: home\n',
    })
    await writeFile(join(home, 'cordis.patch.yml'), 'apiKey: plaintext-secret\n')
    await expect(
      collectSyncManifest({ dshHome: home, sourceDeviceId: 'device', categories: ['profiles'] }),
    ).rejects.toThrow(/inline secret/)
    await writeFile(join(home, 'cordis.patch.yml'), 'Authorization: !!js "\'plaintext-secret\'"\n')
    await expect(
      collectSyncManifest({ dshHome: home, sourceDeviceId: 'device', categories: ['profiles'] }),
    ).rejects.toThrow(/inline secret/)
  })

  it('collects a dependency-free initialized profile without a pnpm lockfile', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-sync-home-'))
    const profile = join(home, 'profiles', 'sync')
    await mkdir(profile, { recursive: true })
    await writeFile(
      join(profile, 'package.json'),
      JSON.stringify({ name: 'sync', dsh: { profile: { bundles: ['base'] } } }),
    )
    await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')

    const collected = await collectSyncManifest({ dshHome: home, sourceDeviceId: 'device', categories: ['profiles'] })

    expect(collected.manifest.profiles).toEqual([
      expect.objectContaining({ id: 'sync', bundleOrder: ['base'], plugins: [] }),
    ])
  })

  it('rejects an installed profile with dependencies but no pnpm lockfile', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-sync-home-'))
    const profile = join(home, 'profiles', 'web')
    await mkdir(profile, { recursive: true })
    await writeFile(
      join(profile, 'package.json'),
      JSON.stringify({ name: 'web', dependencies: { plugin: '1.0.0' } }),
    )

    await expect(
      collectSyncManifest({ dshHome: home, sourceDeviceId: 'device', categories: ['plugins'] }),
    ).rejects.toThrow(/profile web: pnpm-lock.yaml is missing or unreadable/)

    await mkdir(join(profile, 'pnpm-lock.yaml'))
    await expect(
      collectSyncManifest({ dshHome: home, sourceDeviceId: 'device', categories: ['plugins'] }),
    ).rejects.toThrow(/profile web: pnpm-lock.yaml is missing or unreadable/)
  })

  it('treats only an absent profile root as empty', async () => {
    const emptyHome = await mkdtemp(join(tmpdir(), 'dsh-sync-home-'))
    await expect(
      collectSyncManifest({ dshHome: emptyHome, sourceDeviceId: 'device', categories: ['profiles'] }),
    ).resolves.toMatchObject({ manifest: { profiles: [] } })

    const invalidHome = await mkdtemp(join(tmpdir(), 'dsh-sync-home-'))
    await writeFile(join(invalidHome, 'profiles'), 'not a directory\n')
    await expect(
      collectSyncManifest({ dshHome: invalidHome, sourceDeviceId: 'device', categories: ['profiles'] }),
    ).rejects.toMatchObject({ code: 'ENOTDIR' })
  })
})
