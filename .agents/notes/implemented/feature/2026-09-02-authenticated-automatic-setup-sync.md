# Agent Note: Authenticated automatic setup sync

Status: implemented

English | [中文](2026-09-02-authenticated-automatic-setup-sync.zh.md)

## Problem

Account Sync encrypted and transferred a complete portable setup, but a new computer stopped at a restore plan. The user still had to understand and select plugins, credentials, scripts, and conflicts after already signing into the same account and approving the device. A repository install therefore did not recreate the working Harness setup it claimed to carry.

## Decision

The shipped Supabase provider uses `restoreMode: automatic`. It waits for Supabase authentication and an active device with a locally unwrapped vault key, authenticates and decrypts the signed snapshot chain, then restores every enabled portable category. A deployment can retain item-scoped review with `restoreMode: review`; the repository-owned machine deployment helper disables automatic transfer and keeps its explicit review workflow.

The first accepted snapshot is authoritative for portable setup. When a new installation has different local portable files, restore chooses the authenticated cloud item, writes a recoverable local backup, creates missing profile directories, restores complete stored settings, writes provider-managed credential references and records, and installs every captured plugin. Registry sources remain pinned to an exact version and integrity value, Git sources to an exact commit, and private sources to an authenticated encrypted archive. Private archives install with scripts disabled; Registry and Git installation admits only lifecycle scripts captured in the authenticated manifest. Plugin activation still waits for Host restart.

After the first accepted baseline, three-way merge preserves independent edits. A later conflict stops publication and uses the existing redacted review surface. This prevents a periodic pull and push from choosing between two established device edits without the user.

The credential provider enumerates only values stored in its managed document. Process environment and discovered `.env` layers can satisfy a runtime credential lookup but never enter account sync. The settings provider exports and restores its raw Host-only document so settings and secrets belonging to an uninstalled plugin survive until that plugin registers and validates them. Both payloads remain inside the encrypted manifest and never cross Remote in plaintext.

Automatic sync starts with the long-running Host, reacts to portable filesystem, settings, and credential changes after a quiet period, and checks authentication, approval, and the encrypted cloud head periodically. A semantic manifest fingerprint prevents an unchanged periodic check from publishing timestamp-only snapshots. Transfers use one serialized operation queue, and disposal waits for the watcher and active automatic task.

## Alternatives considered

- **Keep first setup behind item-by-item review** — repeats a trust decision after the user authenticated the account and approved its device key, and leaves a new repository installation incomplete.
- **Copy ambient environment credentials** — would move secrets that Harness does not own and could copy machine or process-specific values unexpectedly.
- **Use last-write-wins after enrollment** — would silently discard a real edit once both computers share a baseline; later conflicts therefore continue to require review.
- **Run restored private-package scripts** — an archive can provide its built exports without lifecycle execution, so private restore keeps scripts disabled.

## Consequences

After repository installation, sign-in and device approval are sufficient to reconstruct the saved profiles, plugins, skills, presets, settings, and saved API keys. Automatic plugin installation can execute authenticated Registry or Git lifecycle scripts captured by the source computer, so device approval deliberately authorizes that account setup; exact source checks, encrypted provenance, local backups, and restart-delayed activation limit what can change and make recovery possible. Environment-only secrets remain local. Users resolve only later merge conflicts or deployments configured for review mode.

## Related

- [Host-owned encrypted account sync](../architecture/2026-08-31-host-owned-encrypted-account-sync.md) — encryption, device enrollment, portable format, and Supabase authorization rules retained by this change.
