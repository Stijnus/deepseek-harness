---
description: "Package map for encrypted personal Account Sync contracts and the Supabase transport provider."
kind: "package-group"
---

# sync/ — encrypted account sync

English | [中文](README.zh.md)

## Summary

The `sync/` group keeps portable Harness account data end-to-end encrypted while Supabase supplies authentication, authorization, notification, and ciphertext storage. The provider-neutral package owns the wire-independent manifest and cryptographic rules; the Supabase provider owns local collection, secure key custody, transport, merge planning, and reviewed restore.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

## Packages

| Package | Role | ctx key |
|---|---|---|
| [`sync/`](sync/README.md) | Portable contracts, cryptography, and the Host service definition | `ctx.sync` |
| [`sync-supabase/`](sync-supabase/README.md) | Supabase transport, OS keychain, collector, merge, and restore provider | registers `ctx.sync` |

## Related documentation

- [Sync subsystem](../../docs/subsystems/sync.md)
- [Sync threat model](../../docs/subsystems/sync-threat-model.md)
- [Supabase deployment](../../docs/cookbook/supabase-sync-deployment.md)

### Dev Note

None.
