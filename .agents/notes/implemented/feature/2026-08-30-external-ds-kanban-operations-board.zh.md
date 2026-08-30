# Agent Note：外部 DS Kanban 运维看板

状态：已实现

[English](2026-08-30-external-ds-kanban-operations-board.md) | 中文

## 问题

Harness Web 通过多个 Client service 公开权威 Session、Workspace、交互和 projection 状态，但操作者没有一个跨 Workspace 的统一运维视图。外部看板必须组合这些事实，同时不能引入另一套任务数据库、读取私密任务内容或依赖已删除的 `dsh-client-runtime` 包。

## 决策

`dsh-ds-kanban` 是一个外部 bundle 层，包含一个 Host settings 注册和两个 Client shell contribution。侧边栏 footer action 打开全尺寸 `shell.overlay`；两个 contribution 共用一个生命周期所有的视图 store，并保持应用 shell 不变。

看板 projection 顶层 Session 摘要、轻量 Session 生命周期 face、待处理交互、Workspace 归属与归档状态，以及现有模型、预设、步数、Token 和上下文 projection。自动位置按 Waiting、Running、Blocked or Failed 和 Done 排在插件拥有的空闲位置之前。插件只在版本化 `ds-kanban` settings namespace 中存储 Inbox/Ready 分类和显示偏好，并遵循 [user settings seam](../architecture/2026-07-28-user-settings-seam.zh.md)。

Host 不定义 route。浏览器操作使用现有且经过认证的 Session、Workspace、Agent Preset 和 Settings RPC service。Settings provider 拥有校验、revision fence 和原子持久化。显式导出采用摘要字段 allowlist，排除提示词、完整对话、凭据、工具结果和 Workspace 文件。

当前权威列表 service 缺失的能力保持缺失或明确显示不可用。这些能力包括置顶、取消归档、权威成本、开始/运行历史、持久完成时间戳、工具调用总数、Git 状态、变更文件数和最终结果摘要。

## 考虑过的替代方案

**插件拥有的第二套任务 store。** 否决，因为它会与 Session 生命周期、归档状态和导航 identity 产生偏差。

**自定义 Host 看板 API。** 否决，因为现有认证 Client service 已公开所需事实和 mutation；另一个 endpoint 会重复授权、校验、streaming 和重连行为。

**修改 Harness shell 或核心 projection。** 否决，因为列表和 shell 扩展点足以支持一个有用的外部看板，而不可用指标不足以证明需要为本插件扩大核心 API。

**从完整对话或 Workspace 文件推导缺失指标。** 否决，因为这会读取请求元数据范围之外的内容，增加每个 Session 的工作量，而且仍不能提供权威成本、运行时间或 Git 事实。

## 后果

看板通过现有 observable snapshot 更新，不增加轮询 timer。Runtime source 按列表成员协调轻量 per-Session 订阅，并随 Client 插件生命周期清理所有订阅。完整 overlay 关闭时，侧边栏注意徽标仍保持这些缓存生命周期 face 活跃，但不会打开对话历史。

overlay 覆盖整个外壳，因此返回路径自持：打开时焦点落在带标签的返回控件上，点击该控件或按全局 Escape 会关闭看板并把焦点交还侧边栏入口。外壳的 overlay 层叠放在浮动面板切换按钮和 details/底部面板之下，因此看板通过 document 级全视口 portal 按 Settings 面板的层级渲染；不会有外壳图标浮在看板上。侧边栏入口使用 Harness 共享图标集和导轨圆形几何，而不是文本字形。

手动位置不能错误表示自动状态。现有卡片导航不会创建任务，新任务协调器会合并并发重复提交。归档和取消需要确认；删除不存在。

当 Harness 缺少权威 service 时，第一版有意保持不完整。诊断和文档明确列出这些缺口，未来 API 可以替换可见的不可用状态，而无需迁移并行数据模型。
