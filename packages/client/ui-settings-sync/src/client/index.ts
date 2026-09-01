import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { AccountSyncSection } from './AccountSyncSection.tsx'
import { en, zh } from './locales.ts'
import { SyncPageStore } from './store.ts'

const NS = 'settings.sync'
export const inject = ['slots', 'locale', 'remote', 'remote.sync']

export function apply(ctx: Context): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-settings-sync: dictionaries')
  const controller = new SyncPageStore(ctx)
  ctx.effect(() => {
    const off = ctx.on('connection/reset', () => {
      void controller.load()
    })
    void controller.load()
    return () => {
      off()
      controller.dispose()
    }
  }, 'ui-settings-sync: connection refresh')
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'account-sync',
        order: 20,
        label: () => t('nav'),
        locale: NS,
        inject: () => ({ controller, hooks: { snapshot: controller.source } }),
      },
      AccountSyncSection,
    ),
  )
}

export type { SyncPageSnapshot } from './store.ts'
