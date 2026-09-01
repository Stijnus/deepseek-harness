import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it } from 'vitest'
import * as SyncInvariant from '../src/invariant.ts'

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
})
