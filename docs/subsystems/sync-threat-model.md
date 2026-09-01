# Sync threat model

English | [中文](sync-threat-model.zh.md)

This reference defines the security boundary for personal Account Sync. The [sync subsystem](sync.md) owns its public contracts and the [deployment guide](../cookbook/supabase-sync-deployment.md) owns operational setup.

## Protected assets

The protected assets are credential values, private plugin source, settings content, profile composition, the vault key, device private keys, recovery key, Supabase refresh state, and the integrity/order of accepted snapshots. Account email, device names/platforms/status, vault and object identifiers, sizes, timestamps, and access patterns are metadata visible to Supabase.

## Trust boundaries

The local Host and operating-system secure storage are trusted with plaintext. The Web client, Remote transport, Supabase control plane, network, and backups are untrusted with plaintext. The browser receives only redacted status, device metadata, restore actions, conflict references, and safe errors. No service-role credential exists in the desktop process.

Supabase Auth and RLS authorize access, but confidentiality does not depend on Supabase preserving plaintext secrecy. AES-256-GCM protects object content, HKDF-SHA-256 separates object keys, X25519 envelopes enroll devices, Ed25519 signatures authenticate snapshot authors, and a parent-hash/generation chain detects reordering and rollback after a device has accepted a generation.

## Threats and controls

- A cross-account or stale device request is denied by RLS using both `auth.uid()` and the JWT `session_id`; private Storage repeats the same active-device and path-ownership checks.
- A fresh Auth session may rebind to an existing installation only with a random 256-bit proof held in the OS credential vault. Supabase stores its SHA-256 verifier, scopes uniqueness to the account, and never promotes or unrevokes a device during rebind.
- A database, Storage, backup, network, or Realtime disclosure exposes ciphertext and metadata, not vault keys or plaintext.
- Ciphertext or metadata tampering fails the content hash, GCM tag, signature, expected parent, or generation check.
- A malicious archive cannot escape its extraction root or introduce links. The Host validates its content hash, size, entry count, package identity, lifecycle script list, and built exports before installation.
- Downloaded executable code does not run automatically. Plugin restore is explicit, private bundles keep scripts disabled, script-bearing Registry/Git packages require a second approval, and activation waits for Host restart.
- Credentials require individual opt-in and restore confirmation. Environment-sourced credentials are excluded, and conflicts never display values.
- A stolen recovery key can authorize a replacement device and therefore must be stored like a high-value password. Rotation replaces the server recovery envelope but cannot retract an earlier copied vault key.
- Device revocation stops future server access and deletes its envelope. It cannot remotely erase plaintext, vault keys, or plugin code already copied from a compromised device.

## Out of scope and residual risk

A malicious plugin already running as the user, compromised operating system, unlocked keychain, screen capture of the one-time recovery key, or attacker controlling an approved Host can read local plaintext. Traffic analysis and account/device metadata remain visible to Supabase. First-device trust depends on control of the invited Auth account. Cloud deletion and key rotation do not replace endpoint cleanup or local backups.

The client fails closed when secure storage is unavailable, a format or cryptographic version is unsupported, or the snapshot chain cannot be validated. Availability failures leave local files intact.
