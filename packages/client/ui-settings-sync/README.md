---
description: "Account & Sync Web Settings section for redacted status, devices, transfers, and restore review."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-sync

English | [中文](README.zh.md)

## Summary

This client contribution adds **Account & Sync** to Web Settings. It shows redacted state, starts Host-owned login, controls transfers and devices, and reports automatic restoration of saved settings, API keys, and plugins. Recovery keys remain CLI-only; later merge conflicts still use the item-scoped review surface.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount it in the Web client with the locale, settings-slot, and generated Remote services. The section appears under **Settings → Account & Sync**.

The page distinguishes loading, unconfigured deployments, login progress, and Host failures. Refresh status retries the read after a failure or device approval. Mutations run one at a time; inactive devices cannot transfer or administer cloud data. Account or restore-plan changes clear prior selections, and lifecycle-script approval in review mode requires the corresponding plugin selection.

## Model Experience

None, as this is a user-settings surface.

#### KV Cache effect

None; browser restore review does not alter model requests.

## Known Limitations and Deferred Work

- The private beta requires deployment Supabase configuration and an invitation.
- Passkey-only login remains deferred while the provider API is beta.

### Dev Note

None.
