/** Package-owned invariant companion for `@deepseek-ai/dsh-sync`. */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-sync'
const FORBIDDEN_STATUS_KEYS = new Set(['accessToken', 'refreshToken', 'vaultKey', 'privateKey', 'credentialValue'])

/** Cordis companion plugin name. */
export const name = 'sync-invariant'
/** Service required before reserving package ownership. */
export const inject = ['invariants']

function inspect(value: unknown, fail: InvariantFailure, path = '$'): void {
  if (value === null || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_STATUS_KEYS.has(key)) fail(`sync wire event exposed forbidden field ${path}.${key}`)
    inspect(child, fail, `${path}.${key}`)
  }
}

/** Ensure sync events come from a live provider and remain redacted. */
const install: InvariantInstaller = (ctx: Context, fail: InvariantFailure) => {
  ctx.on('sync/status', (status) => {
    if (ctx.get('sync') === undefined) fail('sync/status emitted without a live sync service')
    inspect(status, fail)
  })
  ctx.on('sync/restore-plan', (plan) => {
    if (ctx.get('sync') === undefined) fail('sync/restore-plan emitted without a live sync service')
    inspect(plan, fail)
  })
}

/** Register the sync package's runtime invariant. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
