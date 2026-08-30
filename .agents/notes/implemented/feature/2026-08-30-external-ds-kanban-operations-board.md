# Agent Note: External DS Kanban operations board

Status: implemented

English | [中文](2026-08-30-external-ds-kanban-operations-board.zh.md)

## Problem

Harness Web exposes authoritative Session, Workspace, interaction, and projection state across several Client services, but operators have no single cross-Workspace operations view. An external board must combine those facts without introducing another task database, reading private task content, or depending on the removed `dsh-client-runtime` package.

## Decision

`dsh-ds-kanban` is an external bundle layer with a Host settings registration and two Client shell contributions. A sidebar footer action opens a full-size `shell.overlay`; both contributions share one lifecycle-owned view store and leave the application shell unchanged.

The board projects top-level Session summaries, lightweight Session lifecycle faces, pending interactions, Workspace membership and archive state, and existing model, preset, step, token, and context projections. Automatic placement uses Waiting, Running, Blocked or Failed, and Done before plugin-owned idle placement. The plugin stores only Inbox/Ready classification and display preferences in a versioned `ds-kanban` settings namespace, following the [user settings seam](../architecture/2026-07-28-user-settings-seam.md).

The Host defines no route. Browser actions use existing authenticated Session, Workspace, Agent Preset, and Settings RPC services. The settings provider owns validation, revision fencing, and atomic persistence. Explicit exports use a summary allowlist that excludes prompts, transcripts, credentials, tool results, and Workspace files.

Capabilities absent from current authoritative list services remain absent or visibly unavailable. These include pinning, unarchive, authoritative cost, start/runtime history, durable completion timestamps, tool-call totals, Git state, changed-file counts, and final-result summaries.

## Alternatives considered

**A second plugin-owned task store.** Rejected because it can diverge from Session lifecycle, archive state, and navigation identity.

**A custom Host dashboard API.** Rejected because existing authenticated Client services already expose the required facts and mutations; another endpoint would duplicate authorization, validation, streaming, and reconnect behavior.

**Changing the Harness shell or core projections.** Rejected because list and shell extension points are sufficient for a useful external board, while unavailable metrics do not justify widening core APIs for this plugin.

**Deriving missing metrics from transcripts or Workspace files.** Rejected because it would read content outside the requested metadata scope, increase work per Session, and still fail to provide authoritative cost, runtime, or Git facts.

## Consequences

The board updates through existing observable snapshots and adds no polling timer. A runtime source reconciles lightweight per-Session subscriptions with list membership and disposes every subscription with the Client plugin lifecycle. The sidebar attention badge keeps these cached lifecycle faces active while the overlay is closed, but it does not open conversation history.

The overlay covers the whole shell, so its return paths are self-owned: opening moves focus onto a labeled back control, and that control or document-level Escape closes the board and restores focus to the sidebar action. The shell's overlay layer stacks below the floating panel toggles and the details/bottom panels, so the board renders through a document-level full-viewport portal at the Settings panel's stacking level; no shell icon floats over the board. The sidebar action uses the shared Harness icon set and rail-circle geometry rather than a text glyph.

Manual placement cannot misrepresent an automatic state. Existing-card navigation never creates a task, and the new-task coordinator coalesces concurrent duplicate submissions. Archive and cancellation require confirmation; deletion is absent.

The first version is intentionally incomplete where Harness lacks an authoritative service. Diagnostics and documentation name those omissions so future APIs can replace visible unavailability without migrating a parallel data model.
