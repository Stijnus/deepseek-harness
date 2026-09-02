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
  readonly loginPending?: 'github' | 'email' | undefined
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
  private readonly lifetime = new AbortController()
  private loginRefresh: AbortController | undefined
  private loadVersion = 0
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
    ++this.loadVersion
    this.lifetime.abort()
    this.stopLoginRefresh()
    this.listeners.clear()
  }
  private stopLoginRefresh(): void {
    this.loginRefresh?.abort()
    this.loginRefresh = undefined
    if (this.loginRefreshTimer !== undefined) clearTimeout(this.loginRefreshTimer)
    this.loginRefreshTimer = undefined
  }
  private startLoginRefresh(expiresAt: string): void {
    this.stopLoginRefresh()
    if (this.lifetime.signal.aborted) return
    const attempt = new AbortController()
    this.loginRefresh = attempt
    const deadline = Date.parse(expiresAt)
    const refresh = async (): Promise<void> => {
      await this.load()
      if (attempt.signal.aborted || this.lifetime.signal.aborted) return
      if ((this.snapshot.status?.device?.status === 'active' && this.snapshot.status.state !== 'syncing') || Date.now() >= deadline) {
        this.publish({ loginPending: undefined })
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
    if (this.lifetime.signal.aborted) return
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }
  /** Refresh redacted status and review data; stale responses cannot replace newer state. */
  async load(): Promise<void> {
    if (this.snapshot.busy || this.lifetime.signal.aborted) return
    await this.refresh()
  }
  private async refresh(): Promise<void> {
    if (this.lifetime.signal.aborted) return
    const version = ++this.loadVersion
    try {
      const status = unwrap(await this.ctx.remote.sync.status())
      if (version !== this.loadVersion) return
      const active = status.authenticated && status.device?.status === 'active'
      const [devices, plan] = active
        ? await Promise.allSettled([
          this.ctx.remote.sync.devices().then(unwrap),
          this.ctx.remote.sync.restorePlan().then(unwrap),
        ])
        : []
      if (version !== this.loadVersion) return
      const failure = [devices, plan].find(result => result?.status === 'rejected')
      this.publish({
        status,
        devices: devices?.status === 'fulfilled' ? devices.value : [],
        plan: plan?.status === 'fulfilled' ? plan.value : undefined,
        error: failure?.status === 'rejected'
          ? failure.reason instanceof Error ? failure.reason.message : String(failure.reason)
          : undefined,
        ...(status.authenticated ? { loginPending: undefined } : {}),
      })
    } catch (error) {
      if (version !== this.loadVersion) return
      this.publish({ error: error instanceof Error ? error.message : String(error) })
    }
  }
  private async action(run: () => Promise<unknown>): Promise<void> {
    if (this.snapshot.busy || this.lifetime.signal.aborted) return
    ++this.loadVersion
    this.publish({ busy: true, error: undefined })
    try {
      await run()
      await this.refresh()
    } catch (error) {
      await this.refresh()
      this.publish({ error: error instanceof Error ? error.message : String(error) })
    } finally {
      this.publish({ busy: false })
    }
  }
  /** Start Host-owned GitHub PKCE login and open its authorization page. */
  loginGitHub(): Promise<void> {
    return this.action(async () => {
      const popup = window.open('about:blank', '_blank')
      if (popup !== null) popup.opener = null
      try {
        const start = unwrap(await this.ctx.remote.sync.loginGitHub())
        if (this.lifetime.signal.aborted) {
          popup?.close()
          return
        }
        if (start.authorizationUrl === undefined) throw new Error('GitHub login returned no authorization URL')
        if (popup === null) window.location.assign(start.authorizationUrl)
        else popup.location.replace(start.authorizationUrl)
        this.publish({ loginPending: 'github' })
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
      const start = unwrap(await this.ctx.remote.sync.loginEmail(email.trim()))
      this.publish({ loginPending: 'email' })
      this.startLoginRefresh(start.expiresAt)
    })
  }
  /** Pull the accepted head and publish local state when no restore review remains. */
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
    return this.action(async () => {
      this.stopLoginRefresh()
      this.publish({ loginPending: undefined })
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
