---
description: "用于可选加密 Harness 帐号同步的仅 Host 服务接口、可移植清单契约与密码协议。"
kind: "package-reference"
---

# @deepseek-ai/dsh-sync

[English](README.md) | 中文

## 概述

`dsh-sync` 定义 Host 拥有的 `ctx.sync` 能力和第一版可移植清单。Supabase 提供程序只传输密文与脱敏设备元数据。AES-256-GCM 对象加密、X25519 设备信封、Ed25519 快照签名、恢复信封及回滚检查统一位于本包中。

## 目录

- [安全契约](#security-contract)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="security-contract"></a>
## 安全契约

- 保险库密钥、设备私钥、帐号令牌、解密清单、私有插件与凭据值绝不经过 Remote 边界。
- `PluginSourceDescriptor` 无法表示机器相关的 `file:` 与 `link:` 路径；提供程序必须生成内容寻址的私有包。
- 快照使用新 nonce 与 HKDF 派生的逐对象密钥加密；元数据经过签名并链接至本地已接受父项。
- 恢复密钥为仅显示一次的随机 256 位值；远端只保存加密信封与单向校验值。
- 操作系统安全钥匙串不可用时必须禁用同步，不允许明文回退。
- 一次性消费者可在明确传输前禁用文件系统触发的发布；这样可以防止自身的还原写入与自动推送发生竞态，同时不改变长期运行的提供程序配置。

提供程序可以在设备获批后自动恢复经过身份验证的首次设置，也可以提供逐项审查。存在后续合并冲突时，立即同步返回拉取结果；只有解决冲突后才能恢复发布。推送会拒绝未解决的审查，因此 CLI、浏览器和自动调用都无法替换未解决的基线。

<a id="model-experience"></a>
## 模型体验

无。同步属于 Host/帐号能力，不注册模型工具或提示文本。

#### KV Cache effect

无；帐号同步不会改变会话提示或保留消息。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 本包只提供协议与服务契约，不负责传输、钥匙串访问、本地文件发现、冲突持久化或 UI。
- 端到端加密无法保护已被撤销设备下载的明文，也无法抵御受损操作系统或正在运行的恶意插件。

<a id="dev-note"></a>
### 开发备注

无。
