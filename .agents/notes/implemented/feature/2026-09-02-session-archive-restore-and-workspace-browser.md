# Agent Note: Session archive restore and workspace browser polish

Status: implemented

English | [中文](2026-09-02-session-archive-restore-and-workspace-browser.zh.md)

## Problem

Archiving a session hid it durably but the record had no reverse path: the registry-global `archivedSessionIds` set grew without a removal command, and every grouping surface (workspace tree, flat list, search) filtered the set out. Archiving was therefore one-way from the GUI, and a mistaken archive was unrecoverable. The workspace browser also lacked an at-a-glance archive surface, group-wide fold controls, workspace session counts, and a working-directory line on session hover cards.

## Decision

Session restore now mirrors archival end to end. `WorkspaceRegistry.unarchiveSession` removes one id from the durable archive set on the same serialized chain; an absent id resolves without writing, and session existence is deliberately not checked because unarchiving a session whose log is gone only cleans the set. The workspace-controller `unarchiveSession` Remote and client command echo reuse the archive request/value vocabulary, and the existing follow feed republishes the full `archived` increment whenever the set changes, so the client model needs no new stream machinery. The session keeps its workspace `sessionIds` slot while archived, so restore returns it to its original group position.

The sidebar pins an **Archived** section at the bottom of both the grouped tree and the flat list whenever archived rows exist. Rows render in archive order through the shared session projection with a Restore-only row menu; they are not openable in place and not draggable. Restoring commits without a dialog (non-destructive) and the section withdraws when its last row restores. All copy is localized en/zh.

The same change adds three browsing-polish items: **Expand all groups** / **Collapse all groups** entries in the view-options menu (grouped mode only, writing every group's persisted expansion state), a live session-count badge on real workspace headers, and an abbreviated working-directory line in the session hover card. Richer per-row model/preset and token/turn statistics stay deferred: the session-list stream carries only summary metadata (`blank`, `lastPromptAt`, title) plus projection values of opened sessions, so plumbing token-meter or preset projections to every sidebar row is a separate host projection and list-surface change.

The new Remote request type is registered in the cordis catalog type-link classification, and the generated tool and client-runner API catalogs plus the workspace subsystem doc pages were regenerated.

## Alternatives considered

- **Show-archived toggle blending archived rows back into their groups in place** — would interleave hidden state with active workspaces and complicate drag, expansion, and ordering accounts; the pinned bottom section keeps the archive surface explicit and isolated.
- **Open archived sessions read-only from the section** — the app force-clears a selection the moment it becomes archived, so reopening needs navigation-policy work; the shipped section is list-and-restore only, with the transcript reachable after restore.
- **Model/preset and token/turn stats in hover cards now** — the list transport does not ship those projections for cold rows, so doing it well is a separate data-pipeline change; captured as a follow-up rather than guessed from opened-session data.
- **Drag a session between workspaces** — workspaces own canonical directories and membership is derived from the session's stored header cwd, so cross-workspace moves would falsify the session's working directory; rejected as a display action.

## Consequences

Archive is no longer a one-way door: any archived session can be returned to its group from the browser, and the durable set shrinks with the same feed, echo, and snapshot machinery archive already used. The archived section is deliberately presentational — no new open, fork, or rename verbs — keeping the archive surface minimal. Expansion state writes explicit `false` on collapse-all so the current-group auto-expand effect cannot reopen a deliberately folded selection. The web e2e workspace-management scenario now covers the full archive → reload → restore round trip, and per-package unit coverage exercises the registry, command, model, service, and row/derivation layers.

## Related

- [Registry-global session archive set](2026-07-31-session-archive-global-set.md) — the durable `archivedSessionIds` mechanism this change extends with its restore direction and its first browsing surface.
- [Workspace sidebar order and folding](2026-08-11-workspace-sidebar-order-and-folding.md) — the expansion account the Expand/Collapse-all entries write.
