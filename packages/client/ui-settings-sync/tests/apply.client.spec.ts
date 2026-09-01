import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { describe, expect, it, vi } from 'vitest'
import { AccountSyncSection } from '../src/client/AccountSyncSection.tsx'
import { apply, inject } from '../src/client/index.ts'

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry)
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  const status = vi.fn(() => Promise.resolve({ ok: true as const, value: {
    available: true, configured: true, authenticated: false, state: 'signed-out' as const,
    conflicts: 0, restartRequired: false,
  } }))
  new TestRemote(ctx, { sync: { status } })
  return { ctx, locale, slots: ctx.slots, status }
}

function declare(slots: SlotRegistry): void {
  slots.register({ name: 'root', children: { 'settings.section': { kind: 'list', scope: 'root' } } } as never, () => null)
}

describe('ui-settings-sync client apply', () => {
  it('declares its service dependencies', () => {
    expect(inject).toEqual(['slots', 'locale', 'remote', 'remote.sync'])
  })

  it('registers the localized account section, refreshes, and disposes it', async () => {
    const { ctx, locale, slots, status } = await bench()
    declare(slots)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    const entry = slots.entries('settings.section')[0]!
    expect(entry.component).toBe(AccountSyncSection)
    expect(entry.options).toMatchObject({ id: 'account-sync', order: 20 })
    expect(entry.locale).toBe('settings.sync')
    expect(resolveSlotLabel(entry.options.label)).toBe('Account & Sync')
    const injected = entry.inject!() as never as { controller: { load(): Promise<void> }; hooks: { snapshot: unknown } }
    expect(injected.hooks.snapshot).toBeDefined()
    await vi.waitFor(() => { expect(status).toHaveBeenCalledOnce() })
    ctx.emit('connection/reset')
    await vi.waitFor(() => { expect(status).toHaveBeenCalledTimes(2) })
    locale.setLocale('zh')
    expect(resolveSlotLabel(entry.options.label)).toBe('帐号与同步')
    await fiber.dispose()
    expect(slots.entries('settings.section')).toEqual([])
  })

  it('registers after its slot is declared later', async () => {
    const { ctx, slots } = await bench()
    await ctx.plugin({ inject: [...inject], apply })
    expect(slots.entries('settings.section')).toEqual([])
    declare(slots)
    await Promise.resolve()
    expect(slots.entries('settings.section')[0]?.component).toBe(AccountSyncSection)
  })
})
