import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it } from 'vitest'
import * as SyncControllerInvariant from '../src/invariant.ts'

describe('sync controller invariant companion', () => {
  it('reserves the package name against duplicate registration', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(SyncControllerInvariant)
    expect(() => {
      ctx.invariants.register('@deepseek-ai/dsh-api-sync-controller', () => {})
    }).toThrow(/already registered/)
  })
})
