/** Host owner of the redacted `sync` Remote namespace. */
import { Context } from '@deepseek-ai/cordis'
import type {
  SyncDevice,
  SyncLoginStart,
  SyncRestoreApproval,
  SyncRestorePlan,
  SyncRunResult,
  SyncService,
  SyncStatus,
} from '@deepseek-ai/dsh-sync'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/cordis' {
  interface Context {
    syncController: SyncController
  }
}

/** Account & Sync Remote controller. Secret-bearing service methods are intentionally absent. */
export class SyncController extends TypertRemoteService {
  constructor(ctx: Context) {
    super(ctx, 'syncController', { namespace: 'sync' })
  }

  private service(): SyncService {
    const sync = this.ctx.get('sync')
    if (sync === undefined) throw new RemoteError('gateway/internal', 'this deployment composes no sync provider', {})
    return sync
  }

  /** Read browser-safe account and transfer state.
   * @returns redacted sync status.
   */
  @Remote status(): Promise<SyncStatus> {
    return this.service().status()
  }
  /** Start Host-owned GitHub PKCE login.
   * @returns authorization URL and expiry only.
   */
  @Remote loginGitHub(): Promise<SyncLoginStart> {
    return this.service().loginWithGitHub()
  }
  /** Send an invite-only magic link.
   * @param email - account email.
   * @returns callback wait state.
   */
  @Remote loginEmail(email: string): Promise<SyncLoginStart> {
    return this.service().loginWithEmail(email)
  }
  /** Sign out this device while preserving local files. */
  @Remote logout(): Promise<void> {
    return this.service().logout()
  }
  /** Pull safely and then push.
   * @returns completed transfer state.
   */
  @Remote syncNow(): Promise<SyncRunResult> {
    return this.service().syncNow()
  }
  /** Publish a local encrypted snapshot.
   * @returns committed transfer state.
   */
  @Remote push(): Promise<SyncRunResult> {
    return this.service().push()
  }
  /** Validate and plan remote changes.
   * @returns transfer state and optional plan.
   */
  @Remote pull(): Promise<SyncRunResult> {
    return this.service().pull()
  }
  /** Read the current secret-redacted restore review.
   * @returns pending plan, if any.
   */
  @Remote restorePlan(): Promise<SyncRestorePlan | undefined> {
    return this.service().restorePlan()
  }
  /** Apply explicitly reviewed items.
   * @param approval - user choices.
   * @returns updated transfer state.
   */
  @Remote applyRestore(approval: SyncRestoreApproval): Promise<SyncRunResult> {
    return this.service().applyRestore(approval)
  }
  /** List browser-safe device metadata.
   * @returns redacted device rows.
   */
  @Remote devices(): Promise<readonly SyncDevice[]> {
    return this.service().devices()
  }
  /** Approve one pending device.
   * @param deviceId - pending device id.
   */
  @Remote approveDevice(deviceId: string): Promise<void> {
    return this.service().approveDevice(deviceId)
  }
  /** Revoke one device and its envelope.
   * @param deviceId - target device id.
   */
  @Remote revokeDevice(deviceId: string): Promise<void> {
    return this.service().revokeDevice(deviceId)
  }
  /** Delete encrypted cloud sync data after explicit confirmation.
   * @param confirm - must be true.
   */
  @Remote deleteCloudData(confirm: boolean): Promise<void> {
    if (!confirm) throw new RemoteError('gateway/bad-request', 'cloud-data deletion requires explicit confirmation', {})
    return this.service().deleteCloudData()
  }
}

export default SyncController
