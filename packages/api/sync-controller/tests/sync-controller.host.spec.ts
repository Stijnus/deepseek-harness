import { Context } from '@deepseek-ai/cordis'
import { SyncService } from '@deepseek-ai/dsh-sync'
import type { SyncRestoreApproval, SyncStatus } from '@deepseek-ai/dsh-sync'
import { remoteErrorOf, remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it, vi } from 'vitest'
import SyncController from '../src/index.ts'

const STATUS: SyncStatus = {
  available: true,
  configured: true,
  authenticated: true,
  state: 'idle',
  conflicts: 0,
  restartRequired: false,
}

class TestSync extends SyncService {
  status = vi.fn(async () => STATUS)
  loginWithGitHub = vi.fn(async () => ({ authorizationUrl: 'https://example.test/github', awaitingMagicLink: false, expiresAt: '2030-01-01T00:00:00.000Z' }))
  loginWithEmail = vi.fn(async (_email: string) => ({ authorizationUrl: 'https://example.test/email', awaitingMagicLink: true, expiresAt: '2030-01-01T00:00:00.000Z' }))
  takeInitialRecoveryKey = vi.fn(async () => undefined)
  recoverDevice = vi.fn(async (_recoveryKey: string) => {})
  logout = vi.fn(async () => {})
  syncNow = vi.fn(async () => ({ direction: 'both' as const, status: STATUS }))
  disableAutomaticPush = vi.fn(async () => {})
  push = vi.fn(async () => ({ direction: 'push' as const, status: STATUS }))
  pull = vi.fn(async () => ({ direction: 'pull' as const, status: STATUS }))
  restorePlan = vi.fn(async () => undefined)
  applyRestore = vi.fn(async (_approval: SyncRestoreApproval) => ({ direction: 'pull' as const, status: STATUS }))
  devices = vi.fn(async () => [])
  approveDevice = vi.fn(async (_deviceId: string) => {})
  revokeDevice = vi.fn(async (_deviceId: string) => {})
  regenerateRecoveryKey = vi.fn(async () => 'recovery')
  deleteCloudData = vi.fn(async () => {})
}

async function boot(): Promise<{ controller: SyncController; sync: TestSync }> {
  const ctx = new Context()
  await ctx.plugin(TestSync)
  await ctx.plugin(SyncController)
  return { controller: ctx.syncController, sync: ctx.sync as unknown as TestSync }
}

describe('the sync Remote namespace', () => {
  it('publishes only browser-safe account operations', async () => {
    const { controller } = await boot()
    expect(controller.typertRemote.serviceKey).toBe('syncController')
    expect(controller.typertRemote.namespace).toBe('sync')
    expect(remoteMethods(controller).map(({ method }) => method)).toEqual([
      'status', 'loginGitHub', 'loginEmail', 'logout', 'syncNow', 'push', 'pull', 'restorePlan',
      'applyRestore', 'devices', 'approveDevice', 'revokeDevice', 'deleteCloudData',
    ])
  })

  it('reports an actionable error when no provider is mounted', async () => {
    const ctx = new Context()
    await ctx.plugin(SyncController)
    const failure = await Promise.resolve().then(() => ctx.syncController.status()).catch((error: unknown) => error)
    expect(remoteErrorOf(failure)).toMatchObject({
      code: 'gateway/internal',
      message: 'this deployment composes no sync provider',
      details: {},
    })
  })

  it('delegates every redacted operation to the Host provider', async () => {
    const { controller, sync } = await boot()
    const approval = { snapshotRevision: 3, actions: [] } as unknown as SyncRestoreApproval
    await expect(controller.status()).resolves.toBe(STATUS)
    await controller.loginGitHub()
    await controller.loginEmail('owner@example.test')
    await controller.logout()
    await controller.syncNow()
    await controller.push()
    await controller.pull()
    await controller.restorePlan()
    await controller.applyRestore(approval)
    await controller.devices()
    await controller.approveDevice('pending')
    await controller.revokeDevice('old')
    await controller.deleteCloudData(true)
    expect(sync.loginWithEmail).toHaveBeenCalledWith('owner@example.test')
    expect(sync.applyRestore).toHaveBeenCalledWith(approval)
    expect(sync.approveDevice).toHaveBeenCalledWith('pending')
    expect(sync.revokeDevice).toHaveBeenCalledWith('old')
    expect(sync.deleteCloudData).toHaveBeenCalledOnce()
  })

  it('requires explicit confirmation before cloud deletion', async () => {
    const { controller, sync } = await boot()
    const failure = await Promise.resolve().then(() => controller.deleteCloudData(false)).catch((error: unknown) => error)
    expect(remoteErrorOf(failure)).toMatchObject({ code: 'gateway/bad-request' })
    expect(sync.deleteCloudData).not.toHaveBeenCalled()
  })
})
