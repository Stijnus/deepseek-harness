# Deploy encrypted sync with Supabase

English | [中文](supabase-sync-deployment.zh.md)

This tutorial configures an invite-only Supabase project for Harness Account Sync. It assumes the Supabase CLI, Docker for local verification, and control of the deployment environment.

## 1. Verify the local project

Run `supabase start`, `supabase db reset`, and `supabase db lint` from the repository root. The migration creates the sync tables, private `sync-blobs` bucket, explicit authenticated grants, RLS policies, narrowly scoped RPCs, and the Realtime publication. Regenerate the checked-in client types with `supabase gen types typescript --local > packages/sync/sync-supabase/src/database.types.ts` after any schema change.

Run the sync integration suite against the local stack. It must prove cross-user isolation, pending and revoked device denial, active-session scoping, compare-and-swap contention, Storage policies, explicit grants, and account deletion before a migration is promoted.

## 2. Configure authentication

Keep both global and email signups disabled for the private beta and invite each tester through Supabase Auth. For local development, provide `SUPABASE_AUTH_EXTERNAL_GITHUB_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GITHUB_SECRET`; register `http://127.0.0.1:54321/auth/v1/callback` in the GitHub OAuth application. The checked-in redirect allowlist restricts the post-authentication destination to `http://127.0.0.1:*/auth/sync/callback**`; the Host selects a random loopback port and validates a one-use state value before exchanging the PKCE code.

Configure SMTP credentials and the GitHub client secret only in Supabase or deployment secrets. Passkeys are not an Account Sync login method in V1.

## 3. Apply the control plane

Link the intended Supabase project, review the migration diff, and run `supabase db push`. Run the Supabase Database and Security advisors and resolve findings before enabling clients. The desktop application never receives a service-role key.

The SQL helpers that bypass RLS exist only for bootstrap, pending-device recovery, active-device administration, cloud deletion, and atomic snapshot commit. They fix `search_path`, validate `auth.uid()` and the JWT `session_id`, and receive only the required `authenticated` grants. The commit helper also validates the author device, blob path, parent, generation, and locked head; clients receive no direct vault-head update or snapshot-insert grant that could bypass compare-and-swap.

## 4. Configure Harness

This Harness distribution includes its hosted Supabase URL and publishable key as public deployment configuration. Set `DSH_SUPABASE_URL` and `DSH_SUPABASE_PUBLISHABLE_KEY` together only to point a custom deployment elsewhere. Never place the service-role key or SMTP credentials in Harness settings, a profile, or a desktop environment distributed to users.

The URL token printed by `dsh web` authenticates only the local browser-to-Host connection. It is deliberately regenerated per process and is unrelated to the Supabase Account & Sync session. Supabase refresh state, device keys, installation proof, vault key, and device identifiers remain in the OS credential vault across rebuilds and restarts.

Start the Web profile and confirm **Account & Sync** reports configured. Test GitHub and magic-link login, first-device recovery display, pending-device approval, revocation, restart-required plugin restore, and cloud deletion with invited test accounts.

## 5. Operate the beta

Monitor Auth failures, rejected RPCs, Storage usage, Realtime reconnects, and compare-and-swap conflicts without logging tokens, recovery keys, credential values, or decrypted manifests. Back up the Supabase database and Storage as ciphertext, while retaining independent local backups on each device.
