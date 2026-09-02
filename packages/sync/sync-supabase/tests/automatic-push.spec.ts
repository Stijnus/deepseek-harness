import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import SupabaseSyncProvider from '../src/index.ts'

interface AutomaticPushState {
  watcher?: { close(): Promise<void> }
  settleTimer?: ReturnType<typeof setTimeout>
}

describe('automatic sync publication', () => {
  it('closes and detaches the watcher before a one-shot transfer', async () => {
    const ctx = new Context()
    const fiber = ctx.plugin(SupabaseSyncProvider, {
      dshHome: await mkdtemp(join(tmpdir(), 'dsh-sync-one-shot-')),
      watch: false,
    })
    await fiber
    const provider = ctx.sync as SupabaseSyncProvider
    const state = provider as unknown as AutomaticPushState
    const watcher = { close: vi.fn(async () => {}) }
    state.watcher = watcher
    state.settleTimer = setTimeout(() => {}, 60_000)

    await provider.disableAutomaticPush()
    await provider.disableAutomaticPush()

    expect(watcher.close).toHaveBeenCalledOnce()
    expect(state.watcher).toBeUndefined()
    expect(state.settleTimer).toBeUndefined()
    await fiber.dispose()
    await ctx.fiber.dispose()
  })
})
