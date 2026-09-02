---
description: "Host-only service seam, portable manifest contracts, and cryptographic protocol for opt-in encrypted Harness account sync."
kind: "package-reference"
---

# @deepseek-ai/dsh-sync

English | [中文](README.zh.md)

## Summary

`dsh-sync` defines the Host-owned `ctx.sync` capability and the version-one portable manifest. Supabase providers transport only ciphertext and redacted device metadata. AES-256-GCM object encryption, X25519 device envelopes, Ed25519 snapshot signatures, recovery envelopes, and rollback checks live here so every provider implements one protocol.

## Table of Contents

- [Security contract](#security-contract)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Security contract

- Vault keys, private device keys, account tokens, decrypted manifests, private plugins, and credential values never cross a Remote boundary.
- Machine-specific `file:` and `link:` paths cannot be represented in `PluginSourceDescriptor`; providers must create content-addressed private bundles.
- Snapshot encryption uses a fresh nonce and HKDF-derived per-object key. Metadata is signed and chained to the locally accepted parent.
- Recovery keys are random 256-bit values displayed once. Only an encrypted envelope and one-way verifier may be stored remotely.
- A missing secure OS keychain disables a provider. Plaintext fallback storage violates this seam.
- One-shot consumers can disable filesystem-triggered publication before an explicit transfer; this prevents their own restore writes from racing an automatic push without changing long-lived provider configuration.

Providers may restore an authenticated first setup automatically after device approval or expose an item-scoped review. Sync now returns the pull result when a later merge conflict is pending; publication resumes only after conflict resolution. Push rejects unresolved review so CLI, browser, and automatic callers cannot replace an unresolved baseline.

## Model Experience

None, as sync is a Host/account capability that registers no model-facing tools or prompt text.

#### KV Cache effect

None; account synchronization does not alter session prompts or retained messages.

## Known Limitations and Deferred Work

- This package supplies protocol and service contracts, not transport, keychain access, local file discovery, conflict persistence, or UI.
- End-to-end encryption cannot protect plaintext already downloaded by a revoked device or defend against a compromised OS or already-running malicious plugin.

### Dev Note

None.
