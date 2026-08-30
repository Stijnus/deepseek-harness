# Agent Note: Bounded MCP tool-catalog policy

Status: implemented

English | [中文](2026-08-30-mcp-tool-catalog-policy.zh.md)

## Problem

The [MCP client bridge](2026-07-07-mcp-client-plugin.md) consumes catalogs whose server controls the number, descriptions, and JSON schemas of advertised tools. Publishing the complete catalog makes every selected definition part of each model request, so a broad or unexpectedly expanded server can consume substantial context before the agent writes any user-visible content. Unbounded `tools/list` pagination can also hold activation open, and one notification per catalog refresh can multiply the same discovery work during a server-side update burst.

The bridge also exposed tools whose MCP `execution.taskSupport` was `required` even though the harness cannot execute MCP tasks; those tools consumed request tokens and then failed for every call. Conversely, every supported MCP tool was exclusive because the bridge had no deployment-owned way to state that independent calls may overlap. Tool names and schemas alone cannot prove concurrency safety.

## Decision

Each mcp-client instance resolves one `toolPolicy` before it registers effects. Selection uses raw MCP names so configuration remains independent of public-name normalization: `allow` restricts the catalog when present, `deny` excludes named tools, and contradictory or duplicate entries fail at load. An allowlist entry that the server does not advertise fails synchronization; when every allowed name has appeared, discovery stops without reading later pages. This makes a narrow allowlist both the primary request-token control and a discovery-work optimization.

Catalog admission is bounded by three deployment-configurable positive integers: `maxTools` defaults to 64 selected, supported tools; `maxSchemaBytes` defaults to 32,768 UTF-8 bytes for the selected generation's serialized names, descriptions, input schemas, and output schemas; and `maxListPages` defaults to 32 `tools/list` pages. The defaults leave headroom over the package's real-protocol fixture, server-everything, and filesystem test catalogs while making an accidental catalog expansion fail before it enters the model request. A duplicate raw name, repeated cursor, limit breach, or missing allowlisted name rejects the fetch phase and keeps the previous registered generation.

Tools declaring `execution.taskSupport: required` are logged and omitted before registration. Their absence is accurate capability discovery: the harness does not advertise a call that its bridge cannot complete. Optional or forbidden task support continues through the ordinary immediate `tools/call` path.

`parallelSafe` is an explicit raw-name set owned by deployment configuration. A selected tool in that set registers an `isConcurrencySafe` classifier that returns exactly `true`; every undeclared MCP tool remains exclusive under `ToolRuntime`. A parallel-safe name outside an allowlist, inside a denylist, or absent from the advertised catalog fails instead of silently changing scheduling. The bridge never infers safety from names, descriptions, schemas, or apparent read/write vocabulary.

`toolCallTimeoutMs` is resolved with the same fail-loud path and must be a positive safe integer within Node's timer range. Programmatic config construction therefore receives the same bounds as Schemastery-loaded configuration.

The connection supervisor coalesces `notifications/tools/list_changed` per client generation. One refresh may be active and repeated notifications maintain at most one pending trailing refresh; the trailing refresh observes the latest complete catalog without issuing one full pagination sequence per notification. A notification that arrives during the trailing refresh can request the next refresh so a later catalog change is not lost.

## Alternatives considered

**Pass every advertised tool through and rely on the server.** Rejected: the deployment, not the remote server, owns which capabilities and recurring schema tokens belong in an agent. Server-side catalog changes must not expand model context without a local bound.

**Silently truncate the catalog at a count or byte limit.** Rejected: availability would depend on server ordering, and a reordered page could silently replace one model capability with another. A limit breach fails the complete generation and preserves the last good set.

**Infer concurrency safety from tool names, descriptions, or read-only-looking schemas.** Rejected: MCP exposes no portable side-effect declaration, and apparently read-only calls may mutate caches, cursors, rate-limit state, or remote sessions. Explicit deployment knowledge is required for parallel scheduling.

**Keep task-required tools visible and reject their calls.** Rejected: an affordance that always fails wastes schema and recovery tokens and invites the model to retry an unsupported protocol path. Omitting it reports the bridge's real capability.

**Debounce tool-list notifications with a timer.** Rejected: a timer adds discovery latency and another tunable. Keeping at most one trailing refresh pending bounds duplicate work while publishing later catalog changes promptly.

## Testing

Unit tests cover default and programmatic policy resolution, conflicting name sets, exact UTF-8 schema-byte admission, count and page limits, repeated cursors, allowlist early completion and missing names, deny selection, task-required omission, explicit parallel scheduling, invalid timeouts, previous-generation retention, and notification-burst coalescing. Keyless MCP E2E continues to run the real fixture, server-everything, filesystem, and Streamable HTTP catalogs under the bounded defaults. The package has no shipped profile that composes an MCP server into the recorded-session snapshot harness; model-visible catalog membership is asserted directly through the real `ToolRuntime` schema projection and protocol E2E instead of adding a non-product snapshot entrypoint.

## Consequences

- A deployment can reduce recurring tool-definition tokens by admitting only the raw tools its agent needs; limits prevent unexpected catalog growth from reaching the model.
- Narrow allowlists can avoid later `tools/list` pages, while notification handling keeps at most one trailing full refresh pending at a time.
- Catalog limit breaches and stale allowlist or parallel-safe names are operational errors. They preserve the previous generation but require configuration or server-catalog repair.
- Calls stay exclusive unless the deployment explicitly assumes responsibility for parallel safety.
- Task-required tools are absent until the harness implements the MCP task execution extension; adding that extension requires revisiting admission and execution together.
