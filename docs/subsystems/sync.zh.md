# 帐号与加密同步

[English](sync.md) | 中文

Harness 同步是可选的个人帐号能力。Supabase 负责身份验证、通过 RLS 授权活动设备会话、通知云端版本变化并保存私有密文；加密、签名、恢复、收集、合并规划、备份与还原均在 Host 本地完成。

第一版清单包含可移植的配置组合、不可变插件描述、加密私有插件包、技能、预设、已脱敏设置与用户明确选择的凭据。会话、附件、工作区、计划任务、遥测身份、可变存储账本、环境凭据、缓存、锁、`.env` 与 `node_modules` 均不参与同步。

## 信任边界

Supabase URL 与 publishable key 属于公开配置。service-role、SMTP 与邀请管理仅存于部署秘密中。帐号令牌、保险库密钥、设备私钥、解密数据与凭据值绝不经过 Remote。撤销设备会移除其服务器访问权与密钥信封，但无法远程擦除已下载的明文。

每个快照使用由 HKDF 派生的逐对象密钥和新 nonce 进行 AES-256-GCM 加密。X25519 为每个已批准设备单独包装保险库密钥，Ed25519 验证快照元数据，父哈希与单调递增代数用于拒绝回滚。恢复密钥为仅显示一次的随机 256 位值。

## 还原安全

无冲突的技能、预设与已脱敏设置可以在 `$DSH_HOME/sync/backups/` 建立可恢复备份后自动应用。可执行插件与凭据始终需要逐项批准。秘密冲突只显示引用、来源设备与时间戳。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxsync--syncservice-abstract-seam"></a>

### `ctx.sync` — `SyncService` (abstract seam)

Provider-neutral account and sync service.

```ts cordis-catalog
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
```

Source: [`packages/sync/sync/src/index.ts`](../../packages/sync/sync/src/index.ts)

<a id="ctxsynccontroller--synccontroller"></a>

### `ctx.syncController` — `SyncController`

Account & Sync Remote controller. Secret-bearing service methods are intentionally absent.

```ts cordis-catalog
/** Read browser-safe account and transfer state.
 * @returns redacted sync status.
 */
@Remote status(): Promise<SyncStatus>

/** Start Host-owned GitHub PKCE login.
 * @returns authorization URL and expiry only.
 */
@Remote loginGitHub(): Promise<SyncLoginStart>

/** Send an invite-only magic link.
 * @param email - account email.
 * @returns callback wait state.
 */
@Remote loginEmail(email: string): Promise<SyncLoginStart>

/** Sign out this device while preserving local files. */
@Remote logout(): Promise<void>

/** Pull safely and then push.
 * @returns completed transfer state.
 */
@Remote syncNow(): Promise<SyncRunResult>

/** Publish a local encrypted snapshot.
 * @returns committed transfer state.
 */
@Remote push(): Promise<SyncRunResult>

/** Validate and plan remote changes.
 * @returns transfer state and optional plan.
 */
@Remote pull(): Promise<SyncRunResult>

/** Read the current secret-redacted restore review.
 * @returns pending plan, if any.
 */
@Remote restorePlan(): Promise<SyncRestorePlan | undefined>

/** Apply explicitly reviewed items.
 * @param approval - user choices.
 * @returns updated transfer state.
 */
@Remote applyRestore(approval: SyncRestoreApproval): Promise<SyncRunResult>

/** List browser-safe device metadata.
 * @returns redacted device rows.
 */
@Remote devices(): Promise<readonly SyncDevice[]>

/** Approve one pending device.
 * @param deviceId - pending device id.
 */
@Remote approveDevice(deviceId: string): Promise<void>

/** Revoke one device and its envelope.
 * @param deviceId - target device id.
 */
@Remote revokeDevice(deviceId: string): Promise<void>

/** Delete encrypted cloud sync data after explicit confirmation.
 * @param confirm - must be true.
 */
@Remote deleteCloudData(confirm: boolean): Promise<void>
```

Source: [`packages/api/sync-controller/src/index.ts`](../../packages/api/sync-controller/src/index.ts)

<a id="sync-events"></a>

### `sync/*` events

<a id="syncrestore-plan--emit"></a>

#### `sync/restore-plan` — emit

A validated remote snapshot produced a review plan; consumers may present approvals and conflicts.

```ts cordis-catalog
/**
 * A validated remote snapshot produced a review plan; consumers may present approvals and conflicts.
 * @param plan - secret-redacted restore actions and conflicts.
 * @mode emit
 */
'sync/restore-plan'(plan: SyncRestorePlan): void
```

Source: [`packages/sync/sync/src/index.ts`](../../packages/sync/sync/src/index.ts)

<a id="syncstatus--emit"></a>

#### `sync/status` — emit

Redacted account/device/transfer state changed; UI consumers may refresh their view.

```ts cordis-catalog
/**
 * Redacted account/device/transfer state changed; UI consumers may refresh their view.
 * @param status - current browser-safe state.
 * @mode emit
 */
'sync/status'(status: SyncStatus): void
```

Source: [`packages/sync/sync/src/index.ts`](../../packages/sync/sync/src/index.ts)
<!-- END GENERATED cordis-surface -->
