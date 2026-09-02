---
description: "用于加密帐号同步的 Supabase 传输、安全密钥保管、可移植收集器和审查后还原。"
kind: "package-reference"
---

# Supabase 加密同步提供程序

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-sync-supabase` 实现由 Host 管理的个人 Harness 同步传输。Supabase Auth、Postgres、Realtime 和私有 Storage 只承载帐号状态与密文；保险库密钥、解密后的清单、凭据和插件归档始终留在 Host。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## 使用本包

当 `supabaseUrl` 与 `publishableKey` 都缺失时，提供程序显示为不可用；只配置其中一个会直接报错。Auth 刷新状态、设备密钥与保险库密钥只写入操作系统密钥环。密钥环缺失或锁定时，同步会停用，不会回退到明文文件。

GitHub OAuth 与邮件魔法链接通过随机回环端口和配置的回调路径使用 PKCE。新设备保持待批准状态，直到活动设备批准或用户在本机输入恢复密钥。浏览器 Remote 只接收状态、设备元数据、还原计划和不透明错误。

快照与私有插件使用 AES-256-GCM，并通过 HKDF 为每个对象派生密钥且使用新 nonce。设备对链式快照元数据签名。拉取会拒绝无效认证标签、签名、哈希、父版本和回滚代数。

私有 `file:` 与 `link:` 插件打包时不运行生命周期脚本。还原会检查归档路径、内容哈希、包名、生命周期脚本和构建产物，然后以禁用脚本方式执行 `pnpm` 安装。Registry 与 Git 插件使用捕获的精确来源；需要捕获的生命周期脚本时使用窄范围 `--allow-build`。新插件在 Host 重启后才会运行。

快照收集会把不存在的 `profiles/` 目录视为空目录，并接受没有 `pnpm-lock.yaml` 的已初始化无依赖配置文件。基于环境变量的 `!!js` 补丁表达式保持可移植，而疑似内联凭据值会让快照被拒绝。其他无法读取或不完整的现有配置文件会让收集在上传前失败，因此单个配置文件无法从快照中静默移除其他配置文件。

完成身份验证和设备批准后，默认自动模式会恢复完整的已存储设置、提供程序管理的凭据、配置文件与插件，并在之后的本地变更稳定后发布。首次恢复发生冲突时选择经过身份验证的云端内容并创建本地备份；之后的独立编辑会合并，后续冲突则在发布前停止并等待审查。只存在于环境中的凭据绝不会被收集。云端提交后，本地检查点保存失败不会删除已提交的对象。删除云端数据会在本机退出登录，防止刷新状态时重新创建保险库。

请参阅[用户指南](../../../docs/user/guide/account-sync.zh.md)、[部署指南](../../../docs/cookbook/supabase-sync-deployment.zh.md)、[威胁模型](../../../docs/subsystems/sync-threat-model.zh.md)和[同步子系统](../../../docs/subsystems/sync.zh.md)。

<a id="model-experience"></a>
## 模型体验

无。`sync` Cordis 服务属于 Host/帐号能力，不注册模型工具、提示或会话事件。

#### KV Cache effect

无；加密帐号同步不会改变模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- V1 每个帐号只支持一个个人保险库，不提供组织共享。
- 撤销无法擦除其他设备已经下载的明文。
- 自动还原会在安装插件前创建缺失的目标配置文件目录。
- 托管集成测试需要专用 Supabase Cloud 预发布项目；Docker 仍是可选的迁移与 RLS 后备方案。

<a id="dev-note"></a>
### 开发备注

service-role 凭据必须留在桌面配置之外。迁移变更后，从本地 Supabase 栈重新生成数据库类型。
