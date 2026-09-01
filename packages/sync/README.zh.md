---
description: "加密个人帐号同步契约与 Supabase 传输提供程序的包组地图。"
kind: "package-group"
---

# sync/ — 加密帐号同步

[English](README.md) | 中文

## 概述

`sync/` 包组让可移植 Harness 帐号数据保持端到端加密，同时由 Supabase 提供认证、授权、通知与密文存储。提供方无关的软件包负责不依赖传输的清单与加密规则；Supabase 提供程序负责本地收集、安全密钥保管、传输、合并计划和审查后还原。

## 目录

- [软件包](#packages)
- [相关文档](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## 软件包

| 软件包 | 作用 | ctx 键 |
|---|---|---|
| [`sync/`](sync/README.zh.md) | 可移植契约、加密与 Host 服务定义 | `ctx.sync` |
| [`sync-supabase/`](sync-supabase/README.zh.md) | Supabase 传输、操作系统密钥环、收集器、合并与还原提供程序 | 注册 `ctx.sync` |

<a id="related-documentation"></a>
## 相关文档

- [同步子系统](../../docs/subsystems/sync.zh.md)
- [同步威胁模型](../../docs/subsystems/sync-threat-model.zh.md)
- [Supabase 部署](../../docs/cookbook/supabase-sync-deployment.zh.md)

<a id="dev-note"></a>
### 开发备注

无。
