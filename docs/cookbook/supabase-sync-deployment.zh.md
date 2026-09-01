# 使用 Supabase 部署加密同步

[English](supabase-sync-deployment.md) | 中文

本教程为 Harness 帐号同步配置仅邀请加入的 Supabase 项目。开始前需要 Supabase CLI、用于本地验证的 Docker，以及部署环境的管理权限。

## 1. 验证本地项目

在仓库根目录运行 `supabase start`、`supabase db reset` 和 `supabase db lint`。迁移会创建同步表、私有 `sync-blobs` 存储桶、显式 authenticated 授权、RLS 策略、窄范围 RPC 和 Realtime publication。每次变更数据库结构后，使用 `supabase gen types typescript --local > packages/sync/sync-supabase/src/database.types.ts` 重新生成并提交客户端类型。

针对本地栈运行同步集成测试。迁移发布前，测试必须证明用户间隔离、待批准和已撤销设备被拒绝、活动会话范围、比较交换写入竞争、Storage 策略、显式授权和帐号删除。

## 2. 配置认证

私测阶段同时关闭全局注册和邮件注册，并通过 Supabase Auth 邀请每位测试者。本地开发需要提供 `SUPABASE_AUTH_EXTERNAL_GITHUB_CLIENT_ID` 和 `SUPABASE_AUTH_EXTERNAL_GITHUB_SECRET`，并在 GitHub OAuth 应用中注册 `http://127.0.0.1:54321/auth/v1/callback`。检入的重定向允许列表把认证后的目标限制为 `http://127.0.0.1:*/auth/sync/callback**`；Host 会选择随机回环端口，并在交换 PKCE code 前验证一次性 state。

SMTP 凭据与 GitHub 客户端密钥只能保存在 Supabase 或部署秘密中。V1 不使用 passkey 登录帐号同步。

## 3. 应用控制平面

链接目标 Supabase 项目，审查迁移差异，然后运行 `supabase db push`。启用客户端前运行 Supabase Database 与 Security advisors，并处理所有发现。桌面应用绝不接收 service-role 密钥。

绕过 RLS 的 SQL 辅助函数只用于初始创建、待批准设备恢复、活动设备管理、云端删除和原子快照提交。它们固定 `search_path`，验证 `auth.uid()` 与 JWT `session_id`，并只向 `authenticated` 授予所需权限。提交辅助函数还验证作者设备、对象路径、父项、代次和已锁定的头部；客户端没有可绕过比较交换的保险库头部直接更新权限或快照插入权限。

## 4. 配置 Harness

此 Harness 发行版已将托管 Supabase URL 与 publishable key 作为公开部署配置内置。仅在需要连接其他部署时，才同时设置 `DSH_SUPABASE_URL` 与 `DSH_SUPABASE_PUBLISHABLE_KEY`。不要把 service-role 密钥或 SMTP 凭据放入 Harness 设置、配置文件或分发给用户的桌面环境。

`dsh web` 输出的 URL token 只用于验证本机浏览器到 Host 的连接；它会随进程重新生成，与 Supabase 帐号同步会话无关。Supabase 刷新状态、设备密钥、安装证明、vault key 与设备标识会保存在操作系统凭据库中，不会因重新构建或重启而丢失。

启动 Web 配置文件并确认**帐号与同步**显示已配置。使用受邀测试帐号验证 GitHub 与魔法链接登录、首台设备恢复密钥显示、待批准设备批准、撤销、需要重启的插件还原和云端删除。

## 5. 运行私测

监控 Auth 失败、被拒 RPC、Storage 用量、Realtime 重连和比较交换冲突，但不要记录令牌、恢复密钥、凭据值或解密清单。Supabase 数据库与 Storage 以密文形式备份，同时每台设备保留独立本地备份。
