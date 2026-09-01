---
description: "用于帐号与同步客户端的脱敏 Host Remote 接口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-sync-controller

[English](README.md) | 中文

## 概述

本控制器公开状态、登录启动、传输、恢复审查和设备管理。保险库密钥、设备私钥、帐号令牌、解密数据、凭据值与恢复密钥不会经过 Remote；恢复操作仅能通过 Host/CLI 完成。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## 使用本包

将控制器与 `ctx.sync` 一起挂载，并通过 API Gateway 暴露。所有响应都是浏览器安全投影；业务失败使用生成的 Remote 结果信封。

<a id="model-experience"></a>
## 模型体验

无。本包仅是用户界面传输边界。

#### KV Cache effect

无；Remote 帐号操作不会改变模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 恢复注册与恢复密钥轮换仅支持 CLI，因为浏览器 Remote 不是可信秘密显示通道。

<a id="dev-note"></a>
### 开发备注

无。
