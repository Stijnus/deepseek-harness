import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-settings-sync'
/** Cordis companion name. */
export const name = 'client-ui-settings-sync-invariant'
/** Invariant registry dependency. */
export const inject = ['invariants']
/** No runtime invariant: slot ownership and the redacted Remote contract are checked by generated client catalogs. */
const install: InvariantInstaller = () => {}
/** Reserve package invariant ownership. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
