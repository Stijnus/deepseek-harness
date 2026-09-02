---
description: "Supabase transport, secure key custody, portable collector, and reviewed restore for encrypted Account Sync."
kind: "package-reference"
---

# Supabase encrypted sync provider

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-sync-supabase` implements the Host-owned transport for personal Harness sync. Supabase Auth, Postgres, Realtime, and private Storage carry account state and ciphertext; vault keys, decrypted manifests, credentials, and plugin archives remain on the Host.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The provider is unavailable when both `supabaseUrl` and `publishableKey` are absent and rejects partial configuration. It stores its Auth refresh state, device keys, and vault key only through the operating-system keychain. A missing or locked keychain disables sync without a file fallback.

GitHub OAuth and email magic links use PKCE through a random loopback port and the configured callback path. New devices are pending until an active device approves them or the user supplies the recovery key locally. The browser Remote receives status, device metadata, restore plans, and opaque errors only.

Snapshots and private plugins use AES-256-GCM with HKDF-derived per-object keys and fresh nonces. Devices sign chained snapshot metadata. Pull rejects invalid authentication tags, signatures, hashes, parent revisions, and rollback generations.

Private `file:` and `link:` plugins are packed without lifecycle scripts. Restore validates archive entries, content hash, package name, lifecycle scripts, and built exports before a scripts-disabled `pnpm` install. Registry and Git plugins use the exact captured source and a narrow `--allow-build` value when their captured lifecycle scripts are required. Newly installed plugins require a Host restart.

Snapshot collection treats an absent `profiles/` directory as empty and accepts an initialized dependency-free profile without `pnpm-lock.yaml`. Environment-backed `!!js` patch expressions remain portable, while suspected inline credential values reject the snapshot. Any other unreadable or incomplete existing profile fails collection before upload, so one profile cannot silently remove the others from a snapshot.

After authentication and device approval, the default automatic mode restores complete stored settings, provider-managed credentials, profiles, and plugins, then publishes later local changes after they settle. A first restore chooses authenticated cloud content for conflicts and creates local backups; later independent edits merge, while later conflicts stop before publication for review. Environment-only credentials are never collected. A local checkpoint failure after cloud commit never removes committed blobs. Cloud deletion signs out locally so a status refresh cannot recreate the vault.

See the [user guide](../../../docs/user/guide/account-sync.md), [deployment guide](../../../docs/cookbook/supabase-sync-deployment.md), [threat model](../../../docs/subsystems/sync-threat-model.md), and [sync subsystem](../../../docs/subsystems/sync.md).

## Model Experience

None, as the `sync` Cordis service is a Host/account capability that registers no model-facing tool, prompt, or session event.

#### KV Cache effect

None; encrypted account synchronization does not alter model requests.

## Known Limitations and Deferred Work

- V1 supports one personal vault per account and no organization sharing.
- Revocation cannot erase plaintext already downloaded to another device.
- Automatic restore creates missing target profile directories before plugin installation.
- Hosted integration tests require a dedicated Supabase Cloud staging project; Docker remains an optional migration and RLS fallback.

### Dev Note

Keep service-role credentials outside desktop configuration. Regenerate database types from the local Supabase stack after migration changes.
