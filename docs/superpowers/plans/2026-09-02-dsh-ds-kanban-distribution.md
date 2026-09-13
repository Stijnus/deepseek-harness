# dsh-ds-kanban Standalone Distribution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish the existing DS Kanban plugin as a standalone public repo `Stijnus/dsh-ds-kanban` with npm + GitHub Release distribution, CI, and a fork-mirror script, proven by a clean checkout passing the plugin's own suite.

**Architecture:** Mirror `plugins/ds-kanban` from the `Stijnus/deepseek-harness` fork into a new self-contained pnpm package; the only source delta is dependency resolution (devDeps from npm instead of monorepo `link:`) plus one `tsconfig` line. Two GitHub Actions workflows gate and ship: `ci.yml` on push/PR, `release.yml` on `v*` tags (checks job, then a GitHub Release with the packed tarball and an npm publish job). A `prepare` script builds `lib/` at publish time and after git installs.

**Tech Stack:** TypeScript, tsdown, vitest, pnpm 11.7.0, Node 22 (CI) / ^22.19 || >=24 (engines), GitHub Actions, npm registry, `@deepseek-ai/dsh-*@0.1.2-alpha.3` dev deps.

**Spec:** [docs/superpowers/specs/2026-09-02-dsh-ds-kanban-distribution-design.md](../specs/2026-09-02-dsh-ds-kanban-distribution-design.md) — this plan implements that spec; read both. One approved refinement: `release.yml` runs checks once, then creates the GitHub Release with the tarball and publishes to npm as two independent jobs, so a missing `NPM_TOKEN` fails only the npm job while the tarball channel still ships (spec acceptance criterion 4).

## Global Constraints

- Package name is exactly `dsh-ds-kanban`; Cordis row insert id is exactly `ds-kanban`; patch file stays `cordis.patch.yml`; bundle manifest `dsh.bundle.patch` unchanged.
- devDependencies pin all 19 `@deepseek-ai/dsh-*` packages to exactly `0.1.2-alpha.3` (verified available on npm). peerDependencies keep `>=0.1.2-alpha.1` for all of them and `>=4.0.1` for `@deepseek-ai/cordis`.
- `@deepseek-ai/cordis` devDep `^4.0.2`; `@deepseek-ai/schemastery` dep and devDep `^3.18.1` (registry, already correct).
- engines `^22.19.0 || >=24.0.0`; `packageManager: pnpm@11.7.0`; CI Node 22.
- tsdown `CLIENT_EXTERNALS` set (react family, `@deepseek-ai/cordis`, `dsh-client-store`, `dsh-client-ui-slots`, `dsh-client-ui-primitives`) is NOT changed; `dsh.client.inject` manifest is NOT changed.
- No monorepo references may remain: no `link:`, no `../../packages`, no `../../vendor`, no `../../node_modules/@types`.
- License MIT; repo public; GitHub topic `dsh-plugin`.
- Docs stay bilingual (README.md / README.zh.md) and keep the existing section structure; only install/summary wording changes to standalone commands.
- Existing test suite must pass untouched — no test file edits unless a failure proves otherwise.
- Every bash command is run from a working directory stated in the step; the session workspace is `/Users/stijnus/Documents/GitHub/deepseek-harness`.

---

### Task 1: Stage a faithful working copy of the plugin

**Files:**
- Create: `<workspace>/.artifacts/dsh-ds-kanban/` (git-ignored staging dir inside the workspace; the new repo is built here, then pushed)
- Source: `plugins/ds-kanban/` (copy, never modify in place)

**Interfaces:**
- Produces: a directory tree identical to `plugins/ds-kanban` minus build artifacts, node_modules, and lockfile — the input for every later task.

- [ ] **Step 1: Choose and create the staging directory**

Confirm `.artifacts/` is git-ignored; if not, use `.dsh-build/`:

Run: `git check-ignore .artifacts` from the workspace root.

Expected: prints `.artifacts` (or `.dsh-build` — use whichever is ignored).

Run: `mkdir -p .artifacts/dsh-ds-kanban`

Expected: no error.

- [ ] **Step 2: Copy the plugin tree, excluding dev artifacts**

Run: `rsync -a --exclude node_modules --exclude lib --exclude .artifacts --exclude pnpm-lock.yaml --exclude tsconfig.tsbuildinfo plugins/ds-kanban/ .artifacts/dsh-ds-kanban/`

Expected: exit 0.

- [ ] **Step 3: Verify the copy is faithful and clean**

Run: `ls .artifacts/dsh-ds-kanban && find .artifacts/dsh-ds-kanban/src .artifacts/dsh-ds-kanban/tests -type f | wc -l`

Expected: `package.json`, `tsdown.config.ts`, `tsconfig.json`, `vitest.config.ts`, `cordis.patch.yml`, `pnpm-workspace.yaml`, `README.md`, `README.zh.md`, `ARCHITECTURE.md`, `SECURITY.md`, `.gitignore` listed; file count 36 (16 src + 10 tests + configs are separate).

- [ ] **Step 4: Sanity-diff against the source**

Run: `diff -rq plugins/ds-kanban .artifacts/dsh-ds-kanban 2>&1 | head`

Expected: only differences are the excluded dirs/files (node_modules, lib, pnpm-lock.yaml, tsconfig.tsbuildinfo, .artifacts). No content diff on any tracked source.

---

### Task 2: Convert dependencies to a standalone package

**Files:**
- Rewrite: `.artifacts/dsh-ds-kanban/package.json`
- Modify: `.artifacts/dsh-ds-kanban/tsconfig.json` (typeRoots line)

**Interfaces:**
- Consumes: Task 1 staging tree.
- Produces: a `package.json` whose `pnpm install` resolves every dependency from the npm registry, and the final content of every file later tasks read (workflows consume the `build`, `test`, `typecheck`, `pack:check` scripts and the `prepare` script).

- [ ] **Step 1: Write the standalone `package.json`**

Write `.artifacts/dsh-ds-kanban/package.json` with exactly this content:

```json
{
  "name": "dsh-ds-kanban",
  "version": "0.1.0",
  "description": "Live Kanban operations board for DeepSeek Harness Web",
  "type": "module",
  "main": "lib/index.js",
  "types": "lib/index.d.ts",
  "exports": {
    ".": {
      "types": "./lib/index.d.ts",
      "default": "./lib/index.js"
    },
    "./client": "./lib/client.js",
    "./package.json": "./package.json",
    "./cordis.patch.yml": "./cordis.patch.yml"
  },
  "files": [
    "lib",
    "cordis.patch.yml",
    "README.md",
    "README.zh.md",
    "ARCHITECTURE.md",
    "SECURITY.md"
  ],
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-api-remotes",
        "@deepseek-ai/dsh-api-session-controller",
        "@deepseek-ai/dsh-api-workspace-controller",
        "@deepseek-ai/dsh-client-connection",
        "@deepseek-ai/dsh-client-locale",
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-renderer",
        "@deepseek-ai/dsh-client-ui-session",
        "@deepseek-ai/dsh-client-ui-settings",
        "@deepseek-ai/dsh-client-ui-sidebar",
        "@deepseek-ai/dsh-client-ui-workspace"
      ]
    }
  },
  "scripts": {
    "build": "tsdown",
    "typecheck": "tsc --noEmit",
    "test": "vitest run --config vitest.config.ts",
    "prepare": "pnpm build",
    "pack:check": "pnpm pack --pack-destination .artifacts"
  },
  "engines": {
    "node": "^22.19.0 || >=24.0.0"
  },
  "packageManager": "pnpm@11.7.0",
  "repository": {
    "type": "git",
    "url": "https://github.com/Stijnus/dsh-ds-kanban.git"
  },
  "bugs": {
    "url": "https://github.com/Stijnus/dsh-ds-kanban/issues"
  },
  "homepage": "https://github.com/Stijnus/dsh-ds-kanban",
  "keywords": [
    "deepseek-harness",
    "dsh",
    "dsh-plugin",
    "kanban",
    "task-board"
  ],
  "license": "MIT",
  "dependencies": {
    "@deepseek-ai/schemastery": "^3.18.1"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": ">=4.0.1",
    "@deepseek-ai/dsh-api-remotes": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-api-session-controller": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-api-workspace-controller": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-connection": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-locale": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-store": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-layout": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-primitives": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-renderer": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-session": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-settings": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-sidebar": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-slots": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-client-ui-workspace": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-agent-presets": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-session": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-session-stats": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-token-meter": ">=0.1.2-alpha.1",
    "@deepseek-ai/dsh-settings": ">=0.1.2-alpha.1",
    "react": ">=18.2.0"
  },
  "devDependencies": {
    "@deepseek-ai/cordis": "^4.0.2",
    "@deepseek-ai/dsh-agent-presets": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-api-remotes": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-api-session-controller": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-api-workspace-controller": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-connection": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-locale": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-store": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-layout": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-primitives": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-renderer": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-session": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-settings": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-sidebar": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-slots": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-client-ui-workspace": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-session": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-session-stats": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-settings": "0.1.2-alpha.3",
    "@deepseek-ai/dsh-token-meter": "0.1.2-alpha.3",
    "@deepseek-ai/schemastery": "^3.18.1",
    "@types/node": "^22.20.0",
    "@types/react": "~18.3.1",
    "@types/react-dom": "~18.3.1",
    "@testing-library/react": "^16.3.0",
    "jsdom": "^26.1.0",
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "tsdown": "^0.22.2",
    "typescript": "^5.9.2",
    "vitest": "^4.1.8"
  }
}
```

- [ ] **Step 2: Remove the monorepo typeRoots entry**

In `.artifacts/dsh-ds-kanban/tsconfig.json`, replace the line

```json
    "typeRoots": ["./node_modules/@types", "../../node_modules/@types"],
```

with

```json
    "typeRoots": ["./node_modules/@types"],
```

- [ ] **Step 3: Verify no monorepo references remain**

Run: `grep -rn "link:\|\.\./\.\./\|../../node_modules" .artifacts/dsh-ds-kanban --include="*.json" --include="*.ts" --include="*.yml" --include="*.yaml" | grep -v node_modules || echo CLEAN`

Expected: `CLEAN` (the only remaining `../..` would be inside `tsconfig.tsbuildinfo`, which is excluded and regenerated).

- [ ] **Step 4: Install dependencies from the registry**

Run: `pnpm install` (workdir: `.artifacts/dsh-ds-kanban`)

Expected: creates `pnpm-lock.yaml`; resolution succeeds against the npm registry; no `link:` entries in the lockfile for `@deepseek-ai/*`.

- [ ] **Step 5: Prove the standalone suite passes**

Run: `pnpm typecheck` → expected exit 0.

Run: `pnpm build` → expected exit 0; `lib/index.js`, `lib/index.d.ts`, `lib/client.js` exist.

Run: `pnpm test` → expected all tests pass (vitest run; the bundle test reads the built client artifact, so build runs first as above).

- [ ] **Step 6: Commit the converted package**

Run (workdir: `.artifacts/dsh-ds-kanban`):
```bash
git init -b main
git add -A
git commit -m "feat: standalone dsh-ds-kanban package with registry dependencies"
```
Expected: commit created; `git status` clean; `git log --oneline -1` shows the message.

---

### Task 3: License and standalone README pair

**Files:**
- Create: `.artifacts/dsh-ds-kanban/LICENSE`
- Rewrite: `.artifacts/dsh-ds-kanban/README.md`
- Rewrite: `.artifacts/dsh-ds-kanban/README.zh.md`
- Verify: `.artifacts/dsh-ds-kanban/ARCHITECTURE.md`, `SECURITY.md` contain no fork-relative paths (fix if found)

**Interfaces:**
- Consumes: Task 2 package (`prepare`, `build`, `test` scripts; npm/git/tarball channels).
- Produces: the repo front page installers read; exact commands that must match the real workflow names in Task 4 (`ci.yml`, `release.yml`) and the tag convention `vX.Y.Z`.

- [ ] **Step 1: Write the MIT LICENSE**

Write `.artifacts/dsh-ds-kanban/LICENSE`:

```
MIT License

Copyright (c) 2026 Stijnus

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 2: Rewrite README.md**

Replace the whole `README.md` content with:

````markdown
# dsh-ds-kanban

English | [中文](README.zh.md)

## Summary

DS Kanban is an external bundle-format plugin for DeepSeek Harness Web. It adds a sidebar action and a full-shell live board without replacing the Harness application shell or storing a second task database. Session, Workspace, projection, pending-interaction, and connection services remain authoritative; the plugin stores only Inbox/Ready placement and presentation preferences in the existing authenticated settings capability. The package is installable into any profile with the `dsh plugin` commands below and requires a Harness release on the `0.1.2-alpha.1` service vocabulary or newer.

## Table of Contents

- [Install this package](#install-this-package)
- [Operate the board](#operate-the-board)
- [Understand the implementation](#understand-the-implementation)
- [Security and privacy](#security-and-privacy)
- [Supported and unavailable capabilities](#supported-and-unavailable-capabilities)
- [Build from source](#build-from-source)
- [Troubleshooting](#troubleshooting)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="install-this-package"></a>
## Install this package

Prerequisites: a DeepSeek Harness install with the `dsh` CLI and a target profile (the Web profile exposes the full board). Install, update, or removal changes profile composition and Client bundle discovery, so restart the profile's Host afterward. Choose one channel:

**npm (no build permission needed):**

```text
dsh plugin --profile <name> add dsh-ds-kanban
```

**Pinned git (source install; pnpm runs the package's `prepare` build once):**

```text
dsh plugin --profile <name> add github:Stijnus/dsh-ds-kanban#<sha-or-tag>
```

A git install fetches sources, so pnpm ≥10 refuses the `prepare` build until it is allowed: copy the exact package key pnpm prints into the profile's `pnpm-workspace.yaml` `allowBuilds` map and re-run the `add`. Pin a commit or tag so a later push cannot silently change what runs; treat the allowance as permission to execute the package's build on your machine.

**Release tarball (no build permission needed):**

Download `dsh-ds-kanban-<version>.tgz` from the [GitHub Releases](https://github.com/Stijnus/dsh-ds-kanban/releases) page, then:

```text
dsh plugin --profile <name> add ./dsh-ds-kanban-<version>.tgz
```

After the add and a Host restart, select **DS Kanban** in the sidebar. Update by adding the newer version of the package; remove the package and its ordered profile layer without deleting Harness sessions or Workspace data:

```text
dsh plugin --profile <name> remove dsh-ds-kanban
```

Removing the package stops loading the board. The `ds-kanban` settings section remains user-owned data unless the operator explicitly removes it.

### What you get

The sidebar badge counts waiting, failed, and high-context-pressure tasks. The full board provides Inbox, Ready, Running, Waiting, Blocked or Failed, and Done columns; live statistics; search and filters; Workspace grouping; density and timestamp controls; explicit JSON/CSV export; diagnostics; task creation; existing-task navigation; cancellation; archive; and task-ID copy. Automatic state always overrides manual Inbox/Ready placement.

<a id="operate-the-board"></a>
## Operate the board

Click a card or focus it and press Enter to open its existing Harness task. Left and Right Arrow move focus between populated columns, `/` focuses search, and Escape closes the active board layer or dialog. The board covers the whole shell, including the sidebar, so its return paths never depend on the covered UI: opening the board moves focus onto the toolbar's **Back to session** control, and that control or a document-level Escape closes the board and restores focus to the sidebar action. Only blank Inbox/Ready cards are draggable; runtime, waiting, failed, completed, and archived facts cannot be overwritten by drag-and-drop. Archive and cancellation require confirmation. Failed archive, cancellation, or ID-copy actions surface an inline error banner with a dismiss control. Export contains the explicit card summary allowlist and never includes prompts, transcripts, credentials, tool results, or file contents.

<a id="understand-the-implementation"></a>
## Understand the implementation

The package declares `dsh.bundle.patch` in [`package.json`](package.json). [`cordis.patch.yml`](cordis.patch.yml) inserts the Host settings registration. [`src/client/index.ts`](src/client/index.ts) contributes one sidebar footer action and one shell overlay through lifecycle-owned slots. [`src/client/board.ts`](src/client/board.ts) is the pure authoritative-state projection, while [`src/settings.ts`](src/settings.ts) owns the versioned manual placement and view preferences. [`ARCHITECTURE.md`](ARCHITECTURE.md) documents the ownership and update flow.

The Host adds no HTTP route. Browser mutations reuse authenticated Session, Workspace, Agent Preset, and settings RPC services already exposed by the Web profile. The existing settings provider validates the registered schema, revision-fences writes, and commits the plugin-owned section atomically.

<a id="security-and-privacy"></a>
## Security and privacy

The plugin makes no external network request, starts no server, executes no browser-supplied shell command, and emits no telemetry. It reads list summaries and lightweight lifecycle/projection state rather than task content. Malformed or unknown-version settings are rejected without rewriting the stored section; the Client retains its last accepted snapshot. Lifecycle disposal removes Session subscriptions, slot rows, locale dictionaries, and the injected style element. See [`SECURITY.md`](SECURITY.md) for the threat and data summary.

<a id="supported-and-unavailable-capabilities"></a>
## Supported and unavailable capabilities

Current Harness APIs expose live Session state, Workspace membership and archive state, pending user interactions, model and preset projections, completed steps, token usage, context pressure, cancellation, Session navigation, and direct subagent Session counts.

The current APIs do not expose authoritative cost, task start/runtime history, durable completion timestamps for "completed today," tool-call totals, Git branch/worktree, changed-file count, or short final-result summaries in the task list projection. They also do not expose pin/unpin or unarchive actions. DS Kanban labels aggregate cost, runtime sorting, and completed-today statistics unavailable, omits unavailable card metrics, and never synthesizes them.

<a id="build-from-source"></a>
## Build from source

```text
pnpm install
pnpm typecheck
pnpm build
pnpm test
```

The test command reads the built Client artifact, so build it before testing after a clean checkout. The browser compatibility check rejects the removed `@deepseek-ai/dsh-client-runtime` import and any unexpected external `require()` call. Development happens on the `main` branch; releases are tagged `vX.Y.Z` and shipped by the `ci.yml` and `release.yml` workflows.

<a id="troubleshooting"></a>
## Troubleshooting

- **No sidebar entry:** rebuild, repeat the profile `add` command, and restart the profile's Host. Inspect Host startup output for a failed bundle row.
- **Preferences show memory only:** the Host profile does not expose the settings namespace to this Client connection. Board operation continues, but preference writes are not durable.
- **Disconnected indicator:** the board preserves the last received snapshots while the existing Harness connection loop reconnects. Use Refresh after connection recovery if the list remains stale.
- **A metric or action is missing:** open Diagnostics in the board. Unsupported capabilities stay disabled or absent by design.
- **Client loader failure:** run `pnpm build` and `pnpm test`; the bundle test lists the supported external modules.

<a id="model-experience"></a>
## Model Experience

None. DS Kanban is an operator-facing Client projection and does not add model-visible tools, prompt content, or request inputs.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

The board projects top-level tasks and counts direct subagent Sessions; it does not render subagent Sessions as independent cards. Each column initially renders 60 cards and reveals further cards in 60-card pages, while filters and statistics continue to cover the complete authoritative set. Runtime and cost sort options are disabled in the dropdown because authoritative values are absent. Archive is one-way in the current supported Client API. The sidebar attention badge requires lightweight cached Session faces even while the full overlay is closed; it does not open transcript windows or poll the Host.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The bundle targets the `0.1.2-alpha.1` Client service vocabulary and deliberately has no compatibility path for the removed `dsh-client-runtime` package. Standalone devDependencies pin the `@deepseek-ai/dsh-*` snapshot the code is proven against (`0.1.2-alpha.3`); peerDependencies stay `>=0.1.2-alpha.1`. To pick up a newer alpha, bump the devDependencies to the newest published `0.1.2-alpha.x`, re-run the suite, and release the result as a new version.

</details>
````

- [ ] **Step 3: Rewrite README.zh.md to match**

Mirror the same structural change into `README.zh.md`: the new title remains `# dsh-ds-kanban`, the summary paragraph gains the standalone wording, the section `## 安装此包` (or the existing equivalent heading) carries the npm / pinned-git / tarball commands with the same `<name>` and `<sha-or-tag>` placeholders, and the "构建" content moves to a `## 从源码构建` section with `pnpm install/typecheck/build/test`. Use the existing Chinese phrasing style of the file; keep every other section verbatim from the current file. Run `pnpm --dir plugins/ds-kanban`-independent eyeball check: no `./plugins/ds-kanban` path and no "DeepSeek Harness 仓库根目录" wording remains.

- [ ] **Step 4: Check ARCHITECTURE.md and SECURITY.md for stale references**

Run: `grep -n "plugins/ds-kanban\|仓库根\|repository root\|--dir" .artifacts/dsh-ds-kanban/ARCHITECTURE.md .artifacts/dsh-ds-kanban/SECURITY.md`

Expected: no matches. If a match exists, replace the sentence with standalone wording (state the repo root, not the harness root).

- [ ] **Step 5: Commit docs**

Run (workdir: `.artifacts/dsh-ds-kanban`):
```bash
git add -A
git commit -m "docs: standalone README pair, LICENSE, and architecture notes"
```
Expected: commit created; `git status` clean.

---

### Task 4: CI, release pipeline, and fork-mirror script

**Files:**
- Create: `.artifacts/dsh-ds-kanban/.github/workflows/ci.yml`
- Create: `.artifacts/dsh-ds-kanban/.github/workflows/release.yml`
- Create: `.artifacts/dsh-ds-kanban/scripts/sync-fork-copy.sh`

**Interfaces:**
- Consumes: Task 2 package scripts and `packageManager: pnpm@11.7.0`; Task 3 README install commands.
- Produces: `ci.yml` (the distribution proof) and `release.yml` (tag `vX.Y.Z` → checks, GitHub Release with `dsh-ds-kanban-<v>.tgz`, npm publish via `secrets.NPM_TOKEN`); `sync-fork-copy.sh <tag>` mirrors a release back into the fork's `plugins/ds-kanban`.

- [ ] **Step 1: Write `.github/workflows/ci.yml`**

````yaml
name: ci

on:
  push:
    branches: [main]
  pull_request:

jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm build
      - run: pnpm test
      - name: Pack smoke test
        run: |
          pnpm pack --pack-destination .artifacts
          TARBALL="$(ls .artifacts/dsh-ds-kanban-*.tgz | head -1)"
          tar -tzf "$TARBALL" | grep -E "package/lib/(index.js|client.js)|package/cordis.patch.yml"
      - uses: actions/upload-artifact@v4
        with:
          name: pack-tarball
          path: .artifacts/dsh-ds-kanban-*.tgz
          if-no-files-found: error
````

Note: `pnpm pack` honors `packageManager`, so the tarball version string is `0.1.0` today; when the version is bumped in a later release, the glob `dsh-ds-kanban-*.tgz` and the grep below keep working without edits.

- [ ] **Step 2: Write `.github/workflows/release.yml`**

````yaml
name: release

on:
  push:
    tags: ["v*"]

jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm build
      - run: pnpm test
      - name: Pack tarball
        run: pnpm pack --pack-destination .artifacts
      - uses: actions/upload-artifact@v4
        with:
          name: pack-tarball
          path: .artifacts/dsh-ds-kanban-*.tgz
          if-no-files-found: error

  github-release:
    needs: checks
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: pack-tarball
          path: .artifacts
      - name: Create GitHub Release with tarball
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          TAG="${GITHUB_REF_NAME#v}"
          gh release create "$GITHUB_REF_NAME" .artifacts/dsh-ds-kanban-*.tgz \
            --repo "$GITHUB_REPOSITORY" \
            --title "dsh-ds-kanban v$TAG" \
            --notes "See the changelog diff between tags for changes in this release."

  npm-publish:
    needs: checks
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          registry-url: https://registry.npmjs.org
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Publish to npm
        run: pnpm publish --no-git-checks
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
````

The `prepare` script builds `lib/` during `pnpm publish`, so the registry package ships prebuilt code. If `NPM_TOKEN` is not configured, only the `npm-publish` job fails; `github-release` still ships the tarball.

- [ ] **Step 3: Write `scripts/sync-fork-copy.sh`**

```bash
#!/usr/bin/env bash
# Mirror a tagged release of this repo back into the deepseek-harness fork's
# plugins/ds-kanban copy. Usage: scripts/sync-fork-copy.sh <tag>
set -euo pipefail

TAG="${1:?usage: scripts/sync-fork-copy.sh <tag>}"
FORK_ROOT="${DS_KANBAN_FORK_ROOT:-/Users/stijnus/Documents/GitHub/deepseek-harness}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$FORK_ROOT/plugins/ds-kanban"

if [[ "$TAG" != v* ]]; then TAG="v$TAG"; fi
git -C "$SRC" rev-parse --verify "$TAG^{commit}" >/dev/null 2>&1 || { echo "tag $TAG not found in $SRC" >&2; exit 1; }
[[ -d "$DEST" ]] || { echo "destination $DEST is not a directory" >&2; exit 1; }

# Export the tagged tree, then copy over the tracked sources/configs/docs.
TMP="$(mktemp -d)"
git -C "$SRC" archive "$TAG" | tar -x -C "$TMP"
rsync -a --delete \
  --exclude node_modules --exclude .artifacts --exclude pnpm-lock.yaml \
  --exclude tsconfig.tsbuildinfo --exclude .git --exclude .github \
  --exclude scripts --exclude LICENSE \
  "$TMP/" "$DEST/"
rm -rf "$TMP"

echo "mirrored $TAG from $SRC into $DEST"
echo "next: cd $FORK_ROOT && pnpm --dir plugins/ds-kanban install && pnpm --dir plugins/ds-kanban test"
```

Make it executable: `chmod +x .artifacts/dsh-ds-kanban/scripts/sync-fork-copy.sh`

- [ ] **Step 4: Commit pipeline files**

Run (workdir: `.artifacts/dsh-ds-kanban`):
```bash
git add -A
git commit -m "ci: add ci and release workflows plus fork mirror script"
```
Expected: commit created; `git status` clean.

---

### Task 5: Create the public repo and push

**Files:**
- Creates: `https://github.com/Stijnus/dsh-ds-kanban` (public), topic `dsh-plugin`

**Interfaces:**
- Consumes: Task 1-4 staging repo with clean `main` history.
- Produces: the remote the remaining tasks verify against.

- [ ] **Step 1: Create the repo and push**

Run (workdir: `.artifacts/dsh-ds-kanban`):

`gh repo create Stijnus/dsh-ds-kanban --public --source . --remote origin --push`

Expected: repo created; `main` pushed; exit 0. If the sandbox denies network, retry once with the narrowest wider permission and a one-sentence justification.

- [ ] **Step 2: Add the discoverability topic**

Run: `gh repo edit Stijnus/dsh-ds-kanban --add-topic dsh-plugin`

Expected: exit 0.

- [ ] **Step 3: Verify remote state**

Run: `gh repo view Stijnus/dsh-ds-kanban --json name,visibility,url,repositoryTopics -q '{name,visibility,url,topics:[.repositoryTopics[].name]}'`

Expected: name `dsh-ds-kanban`, visibility `PUBLIC`, topics include `dsh-plugin`.

---

### Task 6: Prove CI green on a fresh checkout

**Files:**
- Verifies: `ci.yml` end-to-end (this is acceptance criterion 1 and 2 — GitHub Actions runs the clean-install suite, the distribution proof).

- [ ] **Step 1: Watch the initial run**

Run: `gh run list -R Stijnus/dsh-ds-kanban --limit 1`

Expected: a `ci` run exists for the pushed commit.

- [ ] **Step 2: Wait for completion and confirm each step**

Run: `gh run watch -R Stijnus/dsh-ds-kanban $(gh run list -R Stijnus/dsh-ds-kanban --limit 1 --json databaseId -q '.[0].databaseId') --exit-status`

Expected: run concludes `success`; the pack smoke step matched `lib/index.js`, `lib/client.js`, and `cordis.patch.yml` inside the tarball.

If a step fails, fix in the staging repo, commit, push, and re-watch before proceeding (do not release a red tree).

- [ ] **Step 3: Record the green signal**

Run: `gh run list -R Stijnus/dsh-ds-kanban --limit 1 --json conclusion,event,headSha`

Expected: `conclusion: SUCCESS`.

---

### Task 7: First release dry-run (`v0.1.0`)

**Files:**
- Creates: tag `v0.1.0`, a GitHub Release with the tarball, and (token permitting) the npm package `dsh-ds-kanban@0.1.0`

**Interfaces:**
- Consumes: Task 6 green tree.
- Produces: the release artifacts the fork mirror (Task 8) and the README channels point at.

- [ ] **Step 1: Check the npm token exists**

Run: `gh secret list -R Stijnus/dsh-ds-kanban`

Expected: shows `NPM_TOKEN` (if absent, the npm job will fail on purpose — continue; the tarball channel still ships and the missing token is reported to the owner).

- [ ] **Step 2: Tag and push**

Run (workdir: `.artifacts/dsh-ds-kanban`):
```bash
git tag v0.1.0
git push origin v0.1.0
```
Expected: tag pushed; `release` workflow triggered.

- [ ] **Step 3: Watch the release run**

Run: `gh run watch -R Stijnus/dsh-ds-kanban $(gh run list -R Stijnus/dsh-ds-kanban --workflow release.yml --limit 1 --json databaseId -q '.[0].databaseId') --exit-status`

Expected: `checks` and `github-release` succeed. If `NPM_TOKEN` was set, `npm-publish` succeeds too; otherwise it fails with an auth error and that is the accepted dry-run outcome (spec criterion 4).

- [ ] **Step 4: Verify the shipped artifacts**

Run: `gh release view v0.1.0 -R Stijnus/dsh-ds-kanban --json tagName,assets -q '{tag: .tagName, assets: [.assets[].name]}'`

Expected: tag `v0.1.0`; asset `dsh-ds-kanban-0.1.0.tgz`.

Run: `npm view dsh-ds-kanban@0.1.0 version 2>/dev/null || echo "npm publish pending NPM_TOKEN"`

Expected: `0.1.0` when the token was present.

---

### Task 8: Mirror the release into the fork copy and report

**Files:**
- Modifies: `plugins/ds-kanban/` in `/Users/stijnus/Documents/GitHub/deepseek-harness` (should be a near no-op for v0.1.0 since sources are identical; the mirror establishes the routine)

**Interfaces:**
- Consumes: `scripts/sync-fork-copy.sh` from Task 4 and the `v0.1.0` tag from Task 7.

- [ ] **Step 1: Run the mirror script**

Run: `.artifacts/dsh-ds-kanban/scripts/sync-fork-copy.sh v0.1.0`

Expected: prints the mirror confirmation and the next-commands hint.

- [ ] **Step 2: Confirm the fork copy still passes**

Run: `pnpm --dir plugins/ds-kanban install && pnpm --dir plugins/ds-kanban typecheck && pnpm --dir plugins/ds-kanban build && pnpm --dir plugins/ds-kanban test` (workdir: `/Users/stijnus/Documents/GitHub/deepseek-harness`)

Expected: all green. If the mirror produced a diff in the fork tree, inspect it with `git -C /Users/stijnus/Documents/GitHub/deepseek-harness status --short plugins/ds-kanban` and commit only intentional changes (for v0.1.0 this is expected to be empty or docs-only).

- [ ] **Step 3: Final report**

Report to the owner: repo URL, topics, green CI run id, release URL and asset, npm publish status (and the `NPM_TOKEN` secret action if the npm job is the only red), plus the three install commands from the README.

## Outcome

Task 8 was superseded. The fork retired its `plugins/ds-kanban` copy in commit `727dc52b74` (`chore(ds-kanban): drop in-repo plugin mirror`), and the `web` profile now installs the published package instead of the fork copy. `scripts/sync-fork-copy.sh` remains in the standalone repository but is no longer run against the fork.
