import { describe, expect, it, vi } from 'vitest'
import type { SyncRestorePlan } from '@deepseek-ai/dsh-sync'
import {
  parseMachineDeploymentOptions,
  renderRestorePlan,
  reviewRestorePlan,
} from './deploy-machine.ts'

const plan: SyncRestorePlan = {
  revision: 12,
  harmlessFiles: [{ category: 'profiles', path: 'profiles/web/cordis.patch.yml', change: 'add' }],
  plugins: [
    {
      profileId: 'web',
      plugin: {
        name: 'dsh-ds-kanban',
        source: { kind: 'private-bundle', blobId: 'opaque', sha256: 'abc123', size: 42 },
        enabled: true,
        lifecycleScripts: { prepare: 'pnpm build' },
      },
      changedFiles: ['profiles/web/package.json'],
      requiresScripts: true,
    },
    {
      profileId: 'web',
      plugin: {
        name: 'registry-plugin',
        source: { kind: 'registry', package: 'registry-plugin', version: '1.2.3', integrity: 'sha512-value' },
        enabled: true,
        lifecycleScripts: { postinstall: 'node install.js' },
      },
      changedFiles: ['profiles/web/package.json'],
      requiresScripts: true,
    },
  ],
  credentials: [{ key: 'provider:key', kind: 'api-key', sourceDeviceId: 'source-device', updatedAt: '2026-09-01T00:00:00.000Z' }],
  conflicts: [{ id: 'profiles:web', category: 'profiles', key: 'profiles/web/cordis.patch.yml', secret: false }],
  restartRequired: true,
}

describe('deploy-machine', () => {
  it('parses publish and explicit non-interactive restore approvals', () => {
    expect(parseMachineDeploymentOptions(['--', 'publish'])).toEqual({
      command: 'publish',
      profiles: ['web'],
      syncProfile: 'sync',
      approvePlugins: false,
      approveScripts: false,
      approveCredentials: false,
    })
    expect(parseMachineDeploymentOptions([
      'restore',
      '--profile', 'web',
      '--profile', 'headless',
      '--sync-profile', 'custom-sync',
      '--approve-plugins',
      '--approve-scripts',
      '--approve-credentials',
      '--conflicts', 'remote',
    ])).toEqual({
      command: 'restore',
      profiles: ['web', 'headless'],
      syncProfile: 'custom-sync',
      approvePlugins: true,
      approveScripts: true,
      approveCredentials: true,
      conflicts: 'remote',
    })
  })

  it('rejects incomplete or unsafe option combinations', () => {
    expect(() => parseMachineDeploymentOptions([])).toThrow('usage:')
    expect(() => parseMachineDeploymentOptions(['restore', '--conflicts', 'newest'])).toThrow('--conflicts')
    expect(() => parseMachineDeploymentOptions(['restore', '--approve-scripts'])).toThrow('--approve-scripts requires')
  })

  it('renders executable plugin metadata without credential values', () => {
    const rendered = renderRestorePlan(plan)
    expect(rendered).toContain('web:dsh-ds-kanban (encrypted private bundle sha256:abc123 (42 bytes))')
    expect(rendered).toContain('prepare="pnpm build"')
    expect(rendered).toContain('registry-plugin@1.2.3')
    expect(rendered).toContain('integrity: sha512-value')
    expect(rendered).toContain('provider:key (api-key, source source-device')
    expect(rendered).not.toContain('credential value')
  })

  it('builds per-item interactive approvals and never asks to execute private-bundle scripts', async () => {
    const answers = ['yes', 'yes', 'yes', 'yes', 'remote']
    const ask = vi.fn(async () => answers.shift() ?? '')
    await expect(reviewRestorePlan(plan, {
      approvePlugins: false,
      approveScripts: false,
      approveCredentials: false,
    }, ask)).resolves.toEqual({
      revision: 12,
      pluginIds: ['web:dsh-ds-kanban', 'web:registry-plugin'],
      credentialKeys: ['provider:key'],
      allowLifecycleScriptsFor: ['web:registry-plugin'],
      conflictResolutions: { 'profiles:web': 'remote' },
    })
    expect(ask).toHaveBeenCalledTimes(5)
  })

  it('requires the second approval for registry lifecycle scripts', async () => {
    const answers = ['yes', 'yes', 'no']
    await expect(reviewRestorePlan(plan, {
      approvePlugins: false,
      approveScripts: false,
      approveCredentials: false,
    }, async () => answers.shift() ?? '')).rejects.toThrow('needs lifecycle scripts')
  })

  it('uses safe skips when a non-interactive caller supplies only its conflict policy', async () => {
    await expect(reviewRestorePlan(plan, {
      approvePlugins: false,
      approveScripts: false,
      approveCredentials: false,
      conflicts: 'local',
    }, async () => '')).resolves.toEqual({
      revision: 12,
      pluginIds: [],
      credentialKeys: [],
      allowLifecycleScriptsFor: [],
      conflictResolutions: { 'profiles:web': 'local' },
    })
  })
})
