import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it } from 'vitest'
import * as SyncInvariant from '../src/invariant.ts'
import { SyncService } from '../src/index.ts'
import type { SyncRestoreApproval, SyncStatus } from '../src/types.ts'

class TestSync extends SyncService {
  status = async (): Promise<SyncStatus> => ({ available: true, configured: true, authenticated: true, state: 'idle', conflicts: 0, restartRequired: false })
  loginWithGitHub = async () => ({ authorizationUrl: 'https://example.test', awaitingMagicLink: false, expiresAt: new Date(0).toISOString() })
  loginWithEmail = this.loginWithGitHub
  takeInitialRecoveryKey = async () => undefined
  recoverDevice = async () => {}
  logout = async () => {}
  syncNow = async () => ({ direction: 'both' as const, status: await this.status() })
  disableAutomaticPush = async () => {}
  push = this.syncNow
  pull = this.syncNow
  restorePlan = async () => undefined
  applyRestore = async (_approval: SyncRestoreApproval) => this.syncNow()
  devices = async () => []
  approveDevice = async () => {}
  revokeDevice = async () => {}
  regenerateRecoveryKey = async () => 'key'
  deleteCloudData = async () => {}
}

describe('sync invariant', () => {
  it('rejects a status event without a provider', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(SyncInvariant)
    expect(() => {
      ctx.emit('sync/status', {
        available: false,
        configured: false,
        authenticated: false,
        state: 'unavailable',
        conflicts: 0,
        restartRequired: false,
      })
    }).toThrow(/without a live sync service/)
  })

  it('rejects nested secret fields from status and restore-plan events', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(TestSync)
    await ctx.plugin(SyncInvariant)
    expect(() => { ctx.emit('sync/status', { nested: { accessToken: 'secret' } } as never) }).toThrow('$.nested.accessToken')
    expect(() => { ctx.emit('sync/restore-plan', { items: [{ privateKey: 'secret' }] } as never) }).toThrow(
      '$.items.0.privateKey',
    )
  })

  it('accepts redacted events from a live provider', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(TestSync)
    await ctx.plugin(SyncInvariant)
    const status = await ctx.sync.status()
    expect(() => { ctx.emit('sync/status', status) }).not.toThrow()
    expect(() => { ctx.emit('sync/restore-plan', { snapshotRevision: 1, items: [], conflicts: [] } as never) }).not.toThrow()
  })

  it('rejects a restore plan without a provider', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(SyncInvariant)
    expect(() => { ctx.emit('sync/restore-plan', { snapshotRevision: 1, items: [], conflicts: [] } as never) }).toThrow(
      /without a live sync service/,
    )
  })
})
