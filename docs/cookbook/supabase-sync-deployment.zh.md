# 使用 Supabase 部署加密同步

[English](supabase-sync-deployment.md) | 中文

本教程为仅邀请加入的 Harness 帐号同步配置独立的 Supabase Cloud 预发布与生产项目。开始前需要两个项目的管理权限；Docker 是可选的离线迁移检查工具。

## 1. 准备云端环境

创建不包含生产帐号或数据的专用预发布项目。每项迁移必须先在预发布项目中应用和测试，再向生产项目应用同一迁移。两个项目的引用与所有秘密必须分开保存；工作电脑只接收生产项目 URL 和 publishable key。

使用 `DSH_SUPABASE_STAGING_PROJECT_REF`、`DSH_SUPABASE_STAGING_PUBLISHABLE_KEY` 和 `DSH_SUPABASE_STAGING_SECRET_KEY` 配置 `Supabase Sync E2E` GitHub 环境。secret key 只在可信测试步骤中创建一次性预发布用户。测试会拒绝无效项目引用，验证 authenticated RPC、RLS、私有 Storage、签名快照提交、跨帐号拒绝和云端删除，然后删除测试用户。

## 2. 验证迁移

将 CLI 链接到预发布项目，审查迁移差异，运行 `supabase db push`，然后运行 Database 与 Security advisors。因为这些托管操作需要控制台权限，所以由项目所有者验证。迁移会创建同步表、私有 `sync-blobs` 存储桶、显式 authenticated 授权、RLS 策略、窄范围 RPC 和 Realtime publication。

Docker 保留为离线后备方案。在仓库根目录运行 `supabase start`、`supabase db reset --local --yes`、`supabase db lint --local --level warning` 和 `supabase test db`，以验证迁移应用和 pgTAP 授权用例。数据库结构变更后，使用 `supabase gen types typescript --local > packages/sync/sync-supabase/src/database.types.ts` 重新生成并提交客户端类型。

## 3. 配置认证

私测阶段同时关闭全局注册和邮件注册，并通过 Supabase Auth 邀请每位生产测试者。在 Supabase 中配置生产 GitHub OAuth callback，并允许 `http://127.0.0.1:*/auth/sync/callback**` 作为认证后目标。Host 会选择随机回环端口，并在交换 PKCE code 前验证一次性 state。

SMTP 凭据、GitHub 客户端密钥和预发布 secret key 只能保存在其所属的 Supabase 或 GitHub 环境中。V1 不使用 passkey 登录帐号同步。桌面应用与浏览器绝不接收 secret key 或 service-role key。

## 4. 配置 Harness

此 Harness 发行版已将生产 Supabase URL 与 publishable key 作为公开部署配置内置。仅在选择其他部署时，才同时设置 `DSH_SUPABASE_URL` 与 `DSH_SUPABASE_PUBLISHABLE_KEY`。工作电脑测试预发布环境时设置两个预发布公开值；不要设置 `DSH_SUPABASE_STAGING_SECRET_KEY` 或任何 service-role key。

`dsh web` 输出的 URL token 只用于验证本机浏览器到 Host 的连接；它会随进程重新生成，与 Supabase 帐号同步会话无关。Supabase 刷新状态、设备密钥、安装证明、vault key 与设备标识会保存在操作系统凭据库中，不会因重新构建或重启而丢失。

在工作电脑上拉取已测试版本，使用已提交锁文件安装，启动 Web 配置文件，并确认**帐号与同步**显示已配置。先使用受邀预发布帐号验证 GitHub 与魔法链接登录、首台设备恢复密钥显示、待批准设备批准、撤销、需要重启的插件还原和云端删除，再选择生产公开值。

## 5. 运行私测

监控 Auth 失败、被拒 RPC、Storage 用量、Realtime 重连和比较交换冲突，但不要记录令牌、恢复密钥、凭据值或解密清单。Supabase 数据库与 Storage 以密文形式备份，同时每台设备保留独立本地备份。
