import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import { describe, expect, it } from 'vitest'
import { apply as hostApply } from '../src/index.ts'
import * as Invariant from '../src/invariant.ts'

describe('ui-settings-sync package entrypoints', () => {
  it('keeps the Host entry empty', () => {
    expect(hostApply()).toBeUndefined()
  })

  it('reserves invariant ownership', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    await ctx.plugin(Invariant)
    expect(() => ctx.invariants.register('@deepseek-ai/dsh-client-ui-settings-sync', () => {})).toThrow(
      /already registered/,
    )
  })
})
