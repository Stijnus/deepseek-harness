# Agent Note：有界 MCP 工具目录策略

Status: implemented

[English](2026-08-30-mcp-tool-catalog-policy.md) | 中文

## 问题

[MCP 客户端桥接](2026-07-07-mcp-client-plugin.zh.md)消费的目录，其已声明工具数量、描述与 JSON schema 均由服务器控制。发布完整目录会让每个已选择定义成为每次模型请求的一部分，因此范围宽泛或意外扩展的服务器可能在 Agent 写出任何用户可见内容之前就消耗大量上下文。无界 `tools/list` 分页也可能让激活一直无法结束，而服务器侧更新突发期间每条通知都刷新一次目录，会成倍重复相同的发现工作。

桥接还会暴露 MCP `execution.taskSupport` 为 `required` 的工具，尽管 harness 无法执行 MCP task；这些工具会消耗请求 token，随后每次调用都失败。相反，所有受支持的 MCP 工具都以独占方式执行，因为桥接没有由部署方声明独立调用可重叠的途径。工具名称与 schema 本身无法证明并发安全。

## 决策

每个 mcp-client 实例都会在注册 effect 前解析一个 `toolPolicy`。选择使用 MCP 原始名称，因此配置不受公开名称规范化影响：`allow` 存在时限制目录，`deny` 排除指定工具，而冲突或重复条目在加载时失败。服务器未声明 allowlist 条目时同步失败；当所有允许名称均已出现后，发现会停止而不再读取后续页。因此，窄 allowlist 既是主要的请求 token 控制手段，也是发现工作优化。

目录准入由三个部署可配置的正整数约束：`maxTools` 默认为 64 个已选择且受支持的工具；`maxSchemaBytes` 默认为已选择世代的序列化名称、描述、输入 schema 与输出 schema 共 32,768 个 UTF-8 字节；`maxListPages` 默认为 32 页 `tools/list`。这些默认值为本包的真实协议 fixture、server-everything 与 filesystem 测试目录保留余量，同时使意外的目录扩展在进入模型请求前失败。重复原始名称、重复 cursor、超限或缺失 allowlist 名称都会拒绝获取阶段，并保留上一注册世代。

声明 `execution.taskSupport: required` 的工具会被记录并在注册前省略。它们的缺席准确反映能力发现：harness 不会声明桥接无法完成的调用。可选或禁止 task 支持仍沿普通即时 `tools/call` 路径执行。

`parallelSafe` 是由部署配置拥有的显式原始名称集合。该集合中的已选择工具会注册一个精确返回 `true` 的 `isConcurrencySafe` 分类器；所有未声明的 MCP 工具在 `ToolRuntime` 下仍为独占执行。allowlist 之外、denylist 之内或已声明目录中不存在的并行安全名称会失败，而不是静默更改调度。桥接绝不根据名称、描述、schema 或看似读写的词汇推断安全性。

`toolCallTimeoutMs` 经同一 fail-loud 路径解析，并且必须是 Node timer 范围内的正安全整数。因此，程序化构造的配置与通过 Schemastery 加载的配置受到相同约束。

连接监督器按客户端世代合并 `notifications/tools/list_changed`。可以有一次活动刷新，重复通知会使待执行尾随刷新至多保持一次；尾随刷新观察最新的完整目录，而不会为每条通知各发一整套分页请求。尾随刷新期间到达的通知可以请求下一次刷新，因此不会丢失更晚的目录变化。

## 考虑过的替代方案

**透传每个已声明工具并依赖服务器。** 拒绝：哪些能力与重复 schema token 属于 Agent，由部署方而非远程服务器拥有。服务器侧目录变化不得在没有本地上限的情况下扩展模型上下文。

**达到数量或字节上限时静默截断目录。** 拒绝：可用性会取决于服务器排序，而分页重新排序可能静默地用一种模型能力替换另一种。超限会使完整世代失败并保留最后一组有效工具。

**根据工具名称、描述或看似只读的 schema 推断并发安全。** 拒绝：MCP 没有可移植的副作用声明，而且看似只读的调用也可能修改缓存、cursor、限流状态或远程 session。并行调度需要显式部署知识。

**保持要求 task 的工具可见并拒绝其调用。** 拒绝：始终失败的能力会浪费 schema 与恢复 token，并诱使模型重试不受支持的协议路径。省略它才能报告桥接的真实能力。

**用 timer 对工具列表通知做 debounce。** 拒绝：timer 会增加发现延迟与另一个可调参数。任何时刻至多保留一次待执行尾随刷新，可以约束重复工作，同时及时发布更晚的目录变化。

## 测试

单元测试覆盖默认与程序化策略解析、冲突名称集合、精确 UTF-8 schema 字节准入、数量与页数上限、重复 cursor、allowlist 提前完成与名称缺失、deny 选择、要求 task 工具的省略、显式并行调度、无效超时、上一世代保留以及通知突发合并。无密钥 MCP E2E 继续在有界默认值下运行真实 fixture、server-everything、filesystem 与 Streamable HTTP 目录。本包没有把 MCP 服务器组合进录制会话 snapshot harness 的已发布 profile；模型可见目录成员关系通过真实 `ToolRuntime` schema 投影与协议 E2E 直接断言，而不是增加非产品 snapshot 入口点。

## 后果

- 部署方可以仅准入 Agent 所需的原始工具，以减少重复工具定义 token；上限会阻止意外目录增长进入模型。
- 窄 allowlist 可以避免后续 `tools/list` 页，而通知处理在任何时刻至多保留一次待执行尾随完整刷新。
- 目录超限以及过时的 allowlist 或 parallel-safe 名称属于运维错误。它们会保留上一世代，但需要修复配置或服务器目录。
- 除非部署方显式承担并行安全责任，否则调用保持独占执行。
- 在 harness 实现 MCP task 执行扩展之前，要求 task 的工具不会出现；添加该扩展需要一起重新审视准入与执行。
