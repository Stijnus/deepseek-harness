---
description: "Redacted Host Remote surface for Account & Sync clients."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-sync-controller

English | [中文](README.zh.md)

## Summary

This controller exposes status, login start, transfers, restore review, and device management. It deliberately omits vault keys, private device keys, account tokens, decrypted blobs, credential values, recovery-key display, and recovery-key submission. Those remain Host/CLI-only.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

Mount the controller beside `ctx.sync` and expose it through API Gateway. All responses are browser-safe projections; business failures use the generated Remote result envelope.

## Model Experience

None, as this is a user-interface transport boundary.

#### KV Cache effect

None; Remote account operations do not alter model requests.

## Known Limitations and Deferred Work

- Recovery enrollment and recovery-key regeneration are CLI-only because a browser Remote is not a trusted secret display channel.

### Dev Note

None.
