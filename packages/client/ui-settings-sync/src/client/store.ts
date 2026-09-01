import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { SyncDevice, SyncRestoreApproval, SyncRestorePlan, SyncStatus } from '@deepseek-ai/dsh-sync'

function unwrap<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw result.error
  return result.value
}

/** Immutable browser view of redacted sync state and pending review. */
export interface SyncPageSnapshot {
  readonly status: SyncStatus | undefined
  readonly devices: readonly SyncDevice[]
  readonly plan: SyncRestorePlan | undefined
  readonly busy: boolean
  readonly error: string | undefined
}

/** Remote-backed state owner for the Account & Sync settings section. */
export class SyncPageStore {
  private snapshot: SyncPageSnapshot = {
    status: undefined,
    devices: [],
    plan: undefined,
    busy: false,
    error: undefined,
  }
  private readonly listeners = new Set<() => void>()
  private loginRefreshTimer: ReturnType<typeof setTimeout> | undefined
  /** React external-store source for the current immutable snapshot. */
  readonly source = {
    getSnapshot: () => this.snapshot,
    subscribe: (listener: () => void) => {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
      }
    },
  }
  constructor(private readonly ctx: Context) {}
  /** Stop temporary login refresh work when the client plugin unloads. */
  dispose(): void {
    this.stopLoginRefresh()
  }
  private stopLoginRefresh(): void {
    if (this.loginRefreshTimer !== undefined) clearTimeout(this.loginRefreshTimer)
    this.loginRefreshTimer = undefined
  }
  private startLoginRefresh(expiresAt: string): void {
    this.stopLoginRefresh()
    const deadline = Date.parse(expiresAt)
    const refresh = async (): Promise<void> => {
      await this.load()
      if (this.snapshot.status?.authenticated === true || Date.now() >= deadline) {
        this.stopLoginRefresh()
        return
      }
      this.loginRefreshTimer = setTimeout(() => {
        void refresh()
      }, 1_000)
    }
    this.loginRefreshTimer = setTimeout(() => {
      void refresh()
    }, 1_000)
  }
  private publish(patch: Partial<SyncPageSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }
  /** Refresh redacted status, devices, and restore plan from the Host. */
  async load(): Promise<void> {
    try {
      const status = unwrap(await this.ctx.remote.sync.status())
      const active = status.authenticated && status.device?.status === 'active'
      const [devices, plan] = active
        ? await Promise.all([this.ctx.remote.sync.devices(), this.ctx.remote.sync.restorePlan()]).then(
          ([devicesResult, planResult]) => [unwrap(devicesResult), unwrap(planResult)] as const,
        )
        : ([[], undefined] as const)
      this.publish({ status, devices, plan, error: undefined })
    } catch (error) {
      this.publish({ error: error instanceof Error ? error.message : String(error) })
    }
  }
  private async action(run: () => Promise<unknown>): Promise<void> {
    this.publish({ busy: true, error: undefined })
    try {
      await run()
      await this.load()
    } catch (error) {
      this.publish({ error: error instanceof Error ? error.message : String(error) })
    } finally {
      this.publish({ busy: false })
    }
  }
  /** Start Host-owned GitHub PKCE login and open its authorization page. */
  loginGitHub(): Promise<void> {
    const popup = window.open('about:blank', '_blank')
    if (popup !== null) popup.opener = null
    return this.action(async () => {
      try {
        const start = unwrap(await this.ctx.remote.sync.loginGitHub())
        if (start.authorizationUrl === undefined) throw new Error('GitHub login returned no authorization URL')
        if (popup === null) window.location.assign(start.authorizationUrl)
        else popup.location.replace(start.authorizationUrl)
        this.startLoginRefresh(start.expiresAt)
      } catch (error) {
        popup?.close()
        throw error
      }
    })
  }
  /** Send an invited-account magic link.
   * @param email - destination address.
   */
  loginEmail(email: string): Promise<void> {
    return this.action(async () => {
      const start = unwrap(await this.ctx.remote.sync.loginEmail(email))
      this.startLoginRefresh(start.expiresAt)
    })
  }
  /** Pull the accepted head and push local portable state. */
  syncNow(): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.syncNow())
    })
  }
  /** Push local portable state. */
  push(): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.push())
    })
  }
  /** Pull and authenticate remote state. */
  pull(): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.pull())
    })
  }
  /** Sign out this local device session. */
  logout(): Promise<void> {
    this.stopLoginRefresh()
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.logout())
    })
  }
  /** Approve one pending device.
   * @param id - pending device id.
   */
  approve(id: string): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.approveDevice(id))
    })
  }
  /** Revoke one device.
   * @param id - target device id.
   */
  revoke(id: string): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.revokeDevice(id))
    })
  }
  /** Delete encrypted cloud state after the UI confirmation. */
  deleteCloud(): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.deleteCloudData(true))
    })
  }
  /** Apply explicit restore selections.
   * @param approval - reviewed item choices.
   */
  apply(approval: SyncRestoreApproval): Promise<void> {
    return this.action(async () => {
      unwrap(await this.ctx.remote.sync.applyRestore(approval))
    })
  }
}
