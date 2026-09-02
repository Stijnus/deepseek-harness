# Account and Sync

English | [中文](account-sync.zh.md)

Account Sync restores your saved Harness setup after you install the repository on another computer. Sign in once, approve the new device, and Harness fetches the encrypted account snapshot, restores settings and saved API keys, and installs the same profile plugins, skills, and presets.

## Sign in and approve the computer

Open **Settings → Account & Sync** and continue with GitHub, or enter an email address for a magic link. Harness completes sign-in through a temporary loopback callback owned by the Host. The first device creates a recovery key and prints it once in the local terminal; save it in a password manager.

A new computer remains **pending** until an active device approves it. You can approve it from **Account & Sync**, or run `dsh sync recovery <key>` on the pending computer. Automatic setup starts only after approval gives the device its encrypted vault key. Revoking a device removes its future cloud access and wrapped vault key, but cannot erase plaintext it already downloaded.

Restarting or rebuilding Harness does not create another sync device. Supabase refresh state, device keys, the vault key, and a random installation proof remain in the operating-system credential vault. Signing out removes the account session but keeps that installation proof, so a later login on the same computer can securely rebind to the existing device. The per-process token in the URL printed by `dsh web` protects only the local browser connection; its changing value is unrelated to Supabase sign-in.

## What restores automatically

The shipped setup syncs profiles, exact plugin sources, skills, presets, the complete stored settings document, and credentials saved through the Harness credential provider. This includes settings owned by a plugin that is not installed yet. Registry plugins restore at an exact version, Git plugins at an exact commit, and private `file:` or `link:` plugins from encrypted content-addressed archives.

Process environment values, discovered `.env` values, sessions, attachments, workspaces, schedules, telemetry identity, mutable storage, caches, locks, and `node_modules` never enter a snapshot. An API key must be saved through Harness before it can follow the account. Supabase stores only authenticated metadata and ciphertext; vault keys and decrypted values stay in the operating-system keychain and Host process.

After sign-in and device approval, Harness checks the account at startup, after relevant local changes, and every 30 seconds. On a new installation, cloud content wins any first-restore file conflict and recoverable local backups are created. Later independent edits merge; a conflict created after the device has an accepted baseline pauses publication and appears in **Account & Sync** for a local or remote choice.

Plugin lifecycle scripts declared by a registry or Git package run when they are required for the exact restored package. Private plugin archives always install with lifecycle scripts disabled. Restored plugins become active after the Host restarts.

Use **Sync now** to request an immediate pull and push. **Pull** and **Push** remain available for diagnosis and manual control. A deployment can set `restoreMode: review` to require item-by-item approval instead of automatic setup.

## Install on another computer

Clone and build the same Harness revision, start the `web` or `headless` profile, then sign in through **Account & Sync** or run:

```sh
pnpm dsh sync login
```

Approve the pending computer from an active device, or recover it locally:

```sh
pnpm dsh sync recovery <key>
```

Keep the Host running while it downloads settings, saved API keys, profiles, and plugins. The status page reports transfer failures and whether a restart is required. Restart the Host once when plugin installation completes.

The repository-owned `pnpm run deploy:machine -- publish` and `restore` commands remain available for an explicit, stopped-Host handoff. That workflow disables automatic transfer for its one-shot process, prints a redacted plan, and supports item-scoped review flags.

## Command line

Headless installations provide `dsh sync login`, `status`, `now`, `push`, `pull`, `devices`, `approve`, `revoke`, `recovery`, and `logout`. Recovery keys are displayed and entered only in the local CLI, never in the Web UI.

Cloud deletion removes the encrypted vault while preserving local files. Sync is not a replacement for local backups.
