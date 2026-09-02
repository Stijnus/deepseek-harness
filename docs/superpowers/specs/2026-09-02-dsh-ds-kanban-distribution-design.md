# dsh-ds-kanban Standalone Distribution Design

Date: 2026-09-02

Status: approved design (user approved the chat presentation; this file records it)

## Context

DS Kanban is a working bundle-format plugin for DeepSeek Harness Web. It currently lives only inside the `Stijnus/deepseek-harness` fork at `plugins/ds-kanban`, wired to sibling packages through `link:` devDependencies and a monorepo `typeRoots` entry. Installing the board on another machine therefore requires the whole harness fork.

The plugin itself is already close to self-contained: it declares its own pnpm workspace (`packages: [.]`), its own lockfile, tsdown config, vitest config, and a test suite. The `@deepseek-ai/dsh-*` peer packages it targets are public on npm (`0.1.2-alpha.x`), as are `@deepseek-ai/cordis` (`4.0.2`) and the vendored `@deepseek-ai/schemastery` line.

Goal: distribute the board as a standalone public package and repo so any DeepSeek Harness deployment can install it with ordinary `dsh plugin` commands and so new releases flow through one CI pipeline.

## Decisions (confirmed with the owner)

- Deliverable: standalone GitHub repo, distribution only (no new board features).
- Audience: public DeepSeek Harness community.
- Repo: `Stijnus/dsh-ds-kanban`, public.
- Channels: npm publish plus the public GitHub repo; GitHub topic `dsh-plugin` for discoverability.
- Source of truth: the new repo. The fork copy at `plugins/ds-kanban` remains as a dev sandbox and mirrors each release.

## Goals

- A clean checkout of the new repo builds, typechecks, and passes the full existing test suite with registry dependencies only — no monorepo anywhere.
- Installers can choose three documented channels: npm, pinned git, release tarball.
- One tag-triggered pipeline publishes npm and attaches a packed tarball to a GitHub Release.
- The board stays installable across the pre-release alpha stream (`>=0.1.2-alpha.1` peers).
- English and Chinese README pairs stay current with the new install commands.

## Non-goals

- No board feature changes.
- No automated bidirectional sync between repo and fork copy.
- No multi-plugin monorepo yet; revisit when a second plugin exists.
- No automated dependency-update bot (documented manual routine instead).

## Repo layout

```
dsh-ds-kanban/
├── package.json            # name dsh-ds-kanban; dsh.bundle.patch + dsh.client manifest unchanged
├── cordis.patch.yml        # unchanged: insert row id ds-kanban, name dsh-ds-kanban
├── tsconfig.json           # delta: typeRoots keeps only ./node_modules/@types
├── tsdown.config.ts        # unchanged
├── vitest.config.ts        # unchanged
├── pnpm-workspace.yaml     # unchanged: packages: [.]
├── pnpm-lock.yaml          # regenerated standalone
├── .gitignore              # unchanged: node_modules/, .artifacts/, tsconfig.tsbuildinfo
├── LICENSE                 # MIT
├── README.md / README.zh.md
├── SECURITY.md / ARCHITECTURE.md   # mirrored, prose reviewed for fork-relative commands
├── src/                    # mirrored byte-identical
├── tests/                  # mirrored byte-identical
├── scripts/
│   └── sync-fork-copy.sh   # mirrors a tagged release back into plugins/ds-kanban
└── .github/workflows/
    ├── ci.yml              # push + PR: install, typecheck, build, test, pack smoke
    └── release.yml         # v* tags: checks, npm publish, tarball release asset
```

## Standalone dependency conversion (the only source delta)

`package.json` devDependencies switch from monorepo links to npm specs:

| Current (link) | Standalone spec | Rationale |
|---|---|---|
| `@deepseek-ai/cordis` → `link:../../vendor/cordis` | `^4.0.2` | matches npm `latest` (4.0.2) |
| `@deepseek-ai/schemastery` → `link:../../vendor/schemastery` | `^3.18.1` | matches the published line the plugin already requires |
| `@deepseek-ai/dsh-*` → `link:../../packages/*` | `0.1.2-alpha.3` exact | the fork snapshot the code is proven against; peerDependencies keep `>=0.1.2-alpha.1` for install-time flexibility |
| `@types/node`, react/react-dom, vitest, tsdown, jsdom, @testing-library/react, typescript | unchanged, but resolved from npm | no delta needed |

`tsconfig.json` `typeRoots` becomes `["./node_modules/@types"]` (drop `../../node_modules/@types`).

`package.json` scripts gain `"prepare": "pnpm build"`: pnpm runs it after a git install (with the one-time build allowlist) so the git channel arrives built, and npm/pnpm run it at publish time so `lib/` is fresh on the registry.

peerDependencies, `dsh.bundle`, `dsh.client.inject`, `files`, and `exports` stay as they are. The tsdown `CLIENT_EXTERNALS` set (react, cordis, `dsh-client-store`, `dsh-client-ui-slots`, `dsh-client-ui-primitives`) stays: the hosting profile provides those modules from its own graph, exactly as the Web profile does today.

Pin policy: exact `0.1.2-alpha.3` devDeps keep day-one CI green against the proven snapshot. A documented routine bumps devDeps to the newest published alpha and re-runs the suite; a break signals upstream vocabulary drift and becomes a deliberate plugin release, not a silent CI failure. The README compatibility statement ("targets the 0.1.2-alpha.1 Client service vocabulary") is retained and reworded to name the pinned dev snapshot.

## CI/CD

### ci.yml — every push and PR

1. `pnpm/action-setup` + `actions/setup-node` (Node 22, pnpm via packageManager field or pinned version).
2. `pnpm install --frozen-lockfile`.
3. `pnpm typecheck`.
4. `pnpm build` (tsdown emits `lib/` node + client bundle).
5. `pnpm test` (vitest suite; bundle test validates allowed externals against the built client artifact).
6. `pnpm pack` smoke into `.artifacts/` and list contents.

This job is the distribution proof: nothing in the chain touches a monorepo checkout.

### release.yml — `v*` tags

Same six steps, then:
1. `npm publish` (run after `pnpm build`; npm needs the built `lib/` present). Uses `NPM_TOKEN` secret; `--access public` is implied by unscoped naming but verified.
2. `gh release create` with the `pnpm pack` tarball (`dsh-ds-kanban-<version>.tgz`) attached, notes generated from conventional-commit history if present, otherwise a manual body via the release form.

Owner action before first release: add an `NPM_TOKEN` (publish-scoped) secret in repo settings and confirm the package name `dsh-ds-kanban` is free on npm.

## Install channels (documented in README)

- npm: `dsh plugin --profile <name> add dsh-ds-kanban` — zero friction.
- git pin: `dsh plugin --profile <name> add github:Stijnus/dsh-ds-kanban#<sha-or-tag>` — pnpm installs sources and runs a `prepare` build, so the package gains a self-contained `prepare` script (`pnpm build`) and the README documents the one-time pnpm build allowlist entry and commit pinning, following the harness publish tutorial.
- tarball: download `dsh-ds-kanban-<v>.tgz` from the GitHub Release; `dsh plugin --profile <name> add ./dsh-ds-kanban-<v>.tgz`.

All channels require a Host restart after install/update/removal (profile composition and Client bundle discovery happen at startup). Removal: `dsh plugin --profile <name> remove dsh-ds-kanban`; the `ds-kanban` settings section stays user-owned.

## Versioning and release process

- Semver `0.x`. Version bumps live in `package.json`; release by tagging `v<version>` on the repo default branch.
- Release steps for the maintainer: bump version, run the full suite locally, push, tag `vX.Y.Z`, push tag. CI does the rest.
- After a successful release, run `scripts/sync-fork-copy.sh <tag>` to mirror the release snapshot into the fork's `plugins/ds-kanban` (the local `web` profile keeps using the fork copy as today). The script copies tracked sources, tests, docs, and build configs but never `node_modules`, `.artifacts`, lockfile drift is re-generated on the fork side by its own install.

## README rework

The existing English/Chinese README pair is restructured around the three install channels and becomes the repo's front page. Fork-relative commands (`./plugins/ds-kanban`, `pnpm dsh ...` from the harness root) are replaced by standalone commands (install, verify, build, test from the repo root; `dsh plugin` installs into a profile). Security, architecture, troubleshooting, model-experience, and limitations sections are mirrored and edited only where they reference the old checkout path.

## Risks and mitigations

- **Alpha vocabulary drift**: upstream publishes new `0.1.2-alpha.x` snapshots whose client vocabulary may change. Mitigated by pinned devDeps plus the documented bump routine; a drift becomes a deliberate release rather than silent breakage.
- **Install-time peer resolution**: profiles resolve the plugin's peers against their own dependency versions; `>=0.1.2-alpha.1` keeps current and near-future profiles installable. A breaking shell change upstream may require a board release before the board works on newer profiles — accepted for the pre-release ecosystem and stated in the README compatibility note.
- **Two copies drift**: direction is one-way (repo release → fork mirror script). No automation in the other direction; divergence is caught at the next mirror.
- **npm name collision / token missing**: release workflow fails fast with a clear message until the owner adds the token and confirms the name.

## Acceptance criteria

1. Fresh `git clone` of `Stijnus/dsh-ds-kanban`; `pnpm install`, `pnpm typecheck`, `pnpm build`, `pnpm test` all pass with no monorepo access.
2. `ci.yml` is green on the initial push.
3. Repo has topic `dsh-plugin`; README documents the three channels with exact commands.
4. A dry-run release (tag + workflow) publishes the package to npm and attaches a tarball to the Release, or the failure is only the missing `NPM_TOKEN`, with owner action documented.
5. The fork copy at `plugins/ds-kanban` still builds and the `web` profile still loads the board after the mirror script runs.

## Implementation outline

1. Create public repo `Stijnus/dsh-ds-kanban` (topic `dsh-plugin`, MIT license, no auto-init README).
2. Copy plugin sources/tests/configs/docs; apply the two dependency deltas; add LICENSE, workflows, sync script; rewrite README pair.
3. Standalone install and run the full suite locally until green; commit and push; confirm CI green.
4. Verify a `pnpm pack` artifact and (owner-provided token permitting) a first release; mirror into the fork copy.

Detailed steps, ordering, and per-step verification live in the implementation plan produced by the writing-plans skill.
