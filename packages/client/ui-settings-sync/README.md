---
description: "Account & Sync Web Settings section for redacted status, devices, transfers, and restore review."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-sync

English | [中文](README.zh.md)

## Summary

This client contribution adds **Account & Sync** to Web Settings. It shows redacted state, starts Host-owned login, controls transfers and devices, and renders plugin/credential/conflict restore review. Recovery keys remain CLI-only and executable plugins never run automatically.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount it in the Web client with the locale, settings-slot, and generated Remote services. The section appears under **Settings → Account & Sync**.

## Model Experience

None, as this is a user-settings surface.

#### KV Cache effect

None; browser restore review does not alter model requests.

## Known Limitations and Deferred Work

- The private beta requires deployment Supabase configuration and an invitation.
- Passkey-only login remains deferred while the provider API is beta.

### Dev Note

None.
