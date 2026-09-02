# Agent Note: Host-owned encrypted account sync

Status: implemented

English | [中文](2026-08-31-host-owned-encrypted-account-sync.zh.md)

## Problem

Harness profiles compose packages through installation-local paths under `$DSH_HOME`. A repository clone on another computer contains neither private linked plugins nor the user-owned profile, settings, skills, presets, and selected credential records that make the installation useful. Copying that tree directly would preserve machine-specific paths, mix volatile state with portable intent, and place secrets and executable code in a cloud provider's plaintext trust boundary.

## Decision

Personal Account Sync is a Host-owned capability with one encrypted vault per Supabase Auth account. `@deepseek-ai/dsh-sync` owns versioned portable contracts and cryptography; `@deepseek-ai/dsh-sync-supabase` owns collection, operating-system keychain storage, Supabase transport, device enrollment, merge planning, and reviewed restore. The base bundle mounts the provider and the Web bundle adds a redacted Remote controller plus the Account & Sync settings section. The CLI exposes the same Host service for headless operation.

### Plaintext and execution boundary

Supabase carries identity, device metadata, RLS authorization, Realtime head notifications, append-only snapshot rows, and private encrypted blobs. AES-256-GCM ciphertext is produced and consumed only by the Host. Per-object keys use HKDF-SHA-256; X25519 envelopes wrap the vault key per approved device; Ed25519 signatures bind each snapshot to a device and a parent metadata hash. Auth refresh state, device private keys, and the decrypted vault key exist only in the operating-system keychain. Secure-storage failure disables sync.

The browser sees status and review metadata but never tokens, key material, decrypted blobs, or credential values. New devices remain pending until approval or local recovery-key use. Revocation removes future server access and the device envelope but makes no remote-erasure promise.

### Portable format and restore boundary

`SyncManifestV1` carries profile bundle order and patches, immutable plugin source descriptors, portable skills/presets/settings, and individually opted-in credentials. Registry plugins use exact versions and integrity metadata; Git plugins use full commit hashes; local `file:` and `link:` packages become encrypted content-addressed archives without absolute paths. Sessions, attachments, workspaces, schedules, telemetry identity, mutable ledgers, environment files and credentials, caches, locks, and dependency trees are excluded.

Collection accepts a dependency-free initialized profile without a lockfile and treats only an absent category root as empty. Environment-referencing patch expressions remain portable, while suspected inline credential values reject the snapshot. An unreadable or incomplete existing profile also rejects the snapshot before upload; collection never turns one profile failure into a partial profile manifest.

Pull authenticates the whole revision chain before decrypting and rejects rollback, unexpected parents, invalid signatures, hashes, and GCM tags. Independent file items merge automatically; concurrent edits after an accepted baseline become a redacted review conflict. Private archives are checked for traversal, links, size, identity, scripts, and built exports, then installed with scripts disabled. Registry and Git installation admits only the captured lifecycle scripts. Plugin activation waits for Host restart, and file writes create recoverable local backups. [Authenticated automatic setup](../feature/2026-09-02-authenticated-automatic-setup-sync.md) owns when those checked items restore.

Unresolved restore review controls publication: later local-only edits survive pull, later conflicts require a choice, and pending review blocks push. Browser approvals are scoped to the account and complete plan contents; stale responses cannot restore an earlier account view. Cloud deletion ends the local login to prevent enrollment-on-status from recreating the deleted vault.

The repository-owned machine deployment helper keeps publication and restore as two explicit stages. Its one-shot Host disables automatic transfer so the explicit workflow cannot race a settled push. Publication reports the source inventory and relies on fail-loud collection before committing a revision. Restore initializes the requested target profiles, keeps the pull and review plan in one Host process, displays executable metadata, and converts interactive or command-line choices into item-scoped restore approval.

### Authorization boundary

The checked-in Supabase migration enables RLS on every exposed table and grants only required authenticated operations. Active-device predicates combine `auth.uid()` with the JWT `session_id`; Storage repeats account, vault, path, and active-device checks. Bootstrap, pending-device recovery, active-device administration, cloud deletion, and snapshot compare-and-swap use narrow fixed-`search_path` definer functions because those state transitions cannot be expressed through self-referential policies without recursive RLS or direct grants that would bypass the atomic commit path. The CAS function revalidates the active session, author device, blob path, parent, generation, and locked head before writing.

## Alternatives considered

- **Commit or copy `$DSH_HOME` through Git** — exposes secrets and host paths, cannot safely represent private packages, and couples portable intent to volatile runtime data.
- **Store plaintext in Supabase behind RLS** — makes a cloud project, backup, service credential, or policy mistake sufficient to disclose plugins and credentials. RLS remains authorization defense, not the confidentiality boundary.
- **Use a shared account key derived from the login session** — couples vault access to replaceable provider tokens and gives no independent recovery, per-device revocation envelope, or offline key custody.
- **Restore account data before authentication and device approval** — would admit an unauthenticated remote write into local configuration. Automatic restore was later accepted only behind account authentication, possession of an approved device vault key, authenticated snapshot validation, exact source checks, and local backups; see [authenticated automatic setup](../feature/2026-09-02-authenticated-automatic-setup-sync.md).
- **Use only file timestamps or last-write-wins snapshots** — silently loses concurrent edits and permits stale snapshots to overwrite an accepted generation. The accepted baseline and signed parent chain make both conditions explicit.

## Consequences

Users can recreate portable Harness configuration across computers while Supabase remains outside the plaintext trust boundary. The design adds key custody, recovery-key responsibility, local merge state, deployment migrations, and platform keychain dependencies. Metadata and traffic patterns remain visible, compromised approved endpoints remain able to read local plaintext, and revoked devices cannot be remotely wiped. Verification includes crypto and collector unit tests, Host/client type checking, generated API/config documentation, disposable-account Auth/RLS/Storage tests against a dedicated Supabase Cloud staging project, local-Docker migration and pgTAP fallback tests, two-home restore scenarios, packaged CLI/keychain checks on all supported operating systems, and the product composition snapshot.
