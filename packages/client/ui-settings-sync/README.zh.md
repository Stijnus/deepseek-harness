---
description: "用于脱敏状态、设备、传输与还原审查的帐号与同步 Web 设置页面。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-sync

[English](README.md) | 中文

## 概述

本客户端贡献在 Web 设置中添加“帐号与同步”。它显示脱敏状态、启动 Host 拥有的登录流程、控制传输与设备，并展示插件、凭据和冲突的还原审查。恢复密钥仅支持 CLI，可执行插件绝不会自动运行。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在 Web 客户端中与 locale、设置 slot 和生成的 Remote 服务一起挂载。本节显示在**设置 → 帐号与同步**。

<a id="model-experience"></a>
## 模型体验

无。本包仅提供用户设置界面。

#### KV Cache effect

无；浏览器还原审查不会改变模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 私有测试版需要部署 Supabase 配置和邀请。
- passkey-only 登录在提供程序 API 仍为 beta 时继续延期。

<a id="dev-note"></a>
### 开发备注

无。
