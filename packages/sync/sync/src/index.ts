/**
 * Service Definition for opt-in, end-to-end encrypted account sync (`ctx.sync`).
 * Providers own authentication, secure key storage, encrypted transport, local
 * collection, merge, and restore. Consumers receive redacted status and plans.
 * @module @deepseek-ai/dsh-sync
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type {
  SyncDevice,
  SyncLoginStart,
  SyncRestoreApproval,
  SyncRestorePlan,
  SyncRunResult,
  SyncStatus,
} from './types.ts'

export type * from './types.ts'
export * from './crypto.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    sync: SyncService
  }

  interface Events {
    /**
     * Redacted account/device/transfer state changed; UI consumers may refresh their view.
     * @param status - current browser-safe state.
     * @mode emit
     */
    'sync/status'(status: SyncStatus): void
    /**
     * A validated remote snapshot produced a review plan; consumers may present approvals and conflicts.
     * @param plan - secret-redacted restore actions and conflicts.
     * @mode emit
     */
    'sync/restore-plan'(plan: SyncRestorePlan): void
  }
}

/** Provider-neutral account and sync service. */
export abstract class SyncService extends Service {
  constructor(ctx: Context) {
    super(ctx, 'sync')
  }

  /**
   * Return redacted state; token, key, ciphertext, and plaintext fields are forbidden.
   * @returns browser-safe status.
   */
  abstract status(): Promise<SyncStatus>
  /**
   * Start GitHub PKCE authorization.
   * @returns browser-safe authorization start.
   */
  abstract loginWithGitHub(): Promise<SyncLoginStart>
  /**
   * Send an email magic link whose callback is completed by the Host.
   * @param email - invited account email.
   * @returns callback wait state.
   */
  abstract loginWithEmail(email: string): Promise<SyncLoginStart>
  /**
   * Consume a recovery key generated during first-vault setup exactly once.
   * @returns the one-time key, when newly created.
   */
  abstract takeInitialRecoveryKey(): Promise<string | undefined>
  /**
   * Activate this pending device with the user's recovery key.
   * @param recoveryKey - user-supplied 256-bit recovery key.
   */
  abstract recoverDevice(recoveryKey: string): Promise<void>
  /** End the local account session and remove its refresh state from secure storage. */
  abstract logout(): Promise<void>
  /**
   * Pull the current head and push local state only when no restore approval or conflict remains.
   * @returns completed transfer result.
   */
  abstract syncNow(): Promise<SyncRunResult>
  /**
   * Stop filesystem-triggered pushes for the rest of this provider instance.
   * One-shot consumers call this before an explicit transfer so their own
   * restore writes cannot race automatic publication.
   */
  abstract disableAutomaticPush(): Promise<void>
  /**
   * Create and atomically publish a local encrypted snapshot; reject while restore review is pending.
   * @returns committed transfer result.
   */
  abstract push(): Promise<SyncRunResult>
  /**
   * Download, authenticate, decrypt, and plan the current remote head.
   * @returns validated transfer and optional plan.
   */
  abstract pull(): Promise<SyncRunResult>
  /**
   * Return the most recently validated restore plan, when one awaits review.
   * @returns pending plan, if any.
   */
  abstract restorePlan(): Promise<SyncRestorePlan | undefined>
  /**
   * Apply only the explicitly approved actions from a restore plan.
   * @param approval - explicit item choices.
   * @returns updated transfer state.
   */
  abstract applyRestore(approval: SyncRestoreApproval): Promise<SyncRunResult>
  /**
   * List device metadata without public keys, session identifiers, or envelopes.
   * @returns redacted devices.
   */
  abstract devices(): Promise<readonly SyncDevice[]>
  /**
   * Approve a pending device from this active device.
   * @param deviceId - pending device id.
   */
  abstract approveDevice(deviceId: string): Promise<void>
  /**
   * Revoke a device and remove its server-side vault envelope.
   * @param deviceId - target device id.
   */
  abstract revokeDevice(deviceId: string): Promise<void>
  /**
   * Replace the recovery envelope and return a recovery key exactly once.
   * @returns new one-time recovery key.
   */
  abstract regenerateRecoveryKey(): Promise<string>
  /** Delete all cloud-side sync data without deleting local files. */
  abstract deleteCloudData(): Promise<void>
}
