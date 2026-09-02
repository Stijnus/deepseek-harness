# Account and Sync

English | [中文](account-sync.zh.md)

Account Sync copies an explicitly selected part of your Harness setup between your computers. Supabase stores encrypted data and account/device metadata; encryption keys and decrypted content stay on each approved computer.

## Sign in and enroll

Open **Settings → Account & Sync** and continue with GitHub, or enter an email address for a magic link. Harness completes sign-in through a temporary loopback callback owned by the Host. The first device creates a recovery key and prints it once in the local terminal; save it in a password manager.

A later computer appears as **pending**. Approve it from an active device, or run `dsh sync recovery <key>` on the pending computer. Revoking a device removes its cloud access and wrapped vault key, but cannot erase plaintext it already downloaded.

Restarting or rebuilding Harness does not create another sync device. The Supabase refresh state, device keys, vault key, and a random installation proof remain in the operating-system credential vault. Signing out removes the account session but keeps that installation proof, so a later login on the same computer can securely rebind to the existing device. The per-process token in the URL printed by `dsh web` protects only the local browser connection; its changing value is unrelated to Supabase sign-in.

## Choose what syncs

Profiles, plugins, skills, presets, and secret-redacted settings are enabled by deployment configuration. Credentials are excluded unless their individual references are selected. Environment-provided credentials, sessions, attachments, workspaces, schedules, telemetry identity, mutable storage, `.env` files, caches, locks, and `node_modules` never enter a snapshot.

Use **Sync now** for pull then push, or choose **Pull** or **Push** separately. Automatic sync waits for local changes to settle. Every device checks the cloud head at startup and after Realtime notifications.

## Review restored code and secrets

Harmless, non-conflicting settings, skills, and presets apply after a recoverable backup. Plugins never install automatically, and credentials never restore automatically. The restore review shows the exact registry version or Git commit, integrity identifier, private-bundle hash, changed files, and lifecycle scripts.

An approved private plugin installs with lifecycle scripts disabled. Registry or Git plugins that need scripts require a second checkbox scoped to that plugin. Restart the Host before restored plugin code can run. Secret conflicts show only the credential reference, source device, and time.

## Move a setup to another computer

Install and build the same Harness revision on both computers, and stop the long-running Host while performing the handoff. On the source computer, make sure every local plugin has current built exports, then publish the complete encrypted snapshot:

```sh
pnpm run deploy:machine -- publish
```

The command prints the selected profile's bundle and plugin inventory before it publishes. Collection scans every profile under `$DSH_HOME`; an unreadable profile, missing dependency lockfile, unsafe secret, or unpackageable private plugin stops the publish instead of producing a partial deployment.

On the target computer, sign in with `pnpm dsh sync login` and approve the pending device from an active computer, or recover it locally with `pnpm dsh sync recovery <key>`. Then restore the setup:

```sh
pnpm run deploy:machine -- restore
```

The restore command initializes the `web` profile by default, pulls and authenticates the encrypted revision, prints the redacted restore plan, and asks separately about each plugin, credential, lifecycle script, and conflict. It installs approved private bundles with scripts disabled and tells you when the Host must restart. Repeat `--profile <name>` to initialize additional required profiles. A non-interactive deployment skips plugins and credentials unless `--approve-plugins` or `--approve-credentials` explicitly selects them; Registry and Git scripts additionally require `--approve-scripts`, and conflicts require `--conflicts local` or `--conflicts remote`.

## Command line

Headless installations provide `dsh sync login`, `status`, `now`, `push`, `pull`, `devices`, `approve`, `revoke`, `recovery`, and `logout`. Recovery keys are displayed and entered only in the local CLI, never in the Web UI.

Cloud deletion removes the encrypted vault while preserving local files. Sync is not a replacement for local backups.
