# Deploy encrypted sync with Supabase

English | [中文](supabase-sync-deployment.zh.md)

This tutorial configures separate staging and production Supabase Cloud projects for invite-only Harness Account Sync. It assumes control of both projects; Docker is optional and supports offline migration checks.

## 1. Prepare cloud environments

Create a dedicated staging project that contains no production accounts or data. Apply and test every migration there before applying the same migration to production. Keep the two project references and all secrets separate; a work PC receives only the production project URL and publishable key.

Configure the `Supabase Sync E2E` GitHub environment with `DSH_SUPABASE_STAGING_PROJECT_REF`, `DSH_SUPABASE_STAGING_PUBLISHABLE_KEY`, and `DSH_SUPABASE_STAGING_SECRET_KEY`. The secret key creates disposable staging users and remains scoped to the trusted test step. The test rejects an invalid project reference, exercises authenticated RPC, RLS, private Storage, signed snapshot commit, cross-account denial, cloud deletion, and then deletes its users.

## 2. Verify migrations

Link the CLI to staging, review the migration diff, run `supabase db push`, and run the Database and Security advisors. The project owner verifies these hosted operations because they require dashboard access. The migration creates the sync tables, private `sync-blobs` bucket, explicit authenticated grants, RLS policies, narrowly scoped RPCs, and the Realtime publication.

Docker remains the offline fallback. From the repository root, `supabase start`, `supabase db reset --local --yes`, `supabase db lint --local --level warning`, and `supabase test db` validate migration application and pgTAP authorization cases. Regenerate checked-in client types with `supabase gen types typescript --local > packages/sync/sync-supabase/src/database.types.ts` after a schema change.

## 3. Configure authentication

Keep both global and email signups disabled for the private beta and invite each production tester through Supabase Auth. Configure the production GitHub OAuth callback in Supabase and allow `http://127.0.0.1:*/auth/sync/callback**` as the post-authentication destination. The Host selects a random loopback port and validates a one-use state value before exchanging the PKCE code.

Configure SMTP credentials, the GitHub client secret, and the staging secret key only in their owning Supabase or GitHub environments. Passkeys are not an Account Sync login method in V1. The desktop application and browser never receive a secret or service-role key.

## 4. Configure Harness

This Harness distribution includes its production Supabase URL and publishable key as public deployment configuration. Set `DSH_SUPABASE_URL` and `DSH_SUPABASE_PUBLISHABLE_KEY` together only to select another deployment. A staging work-PC test sets both to the staging public values; it never sets `DSH_SUPABASE_STAGING_SECRET_KEY` or any service-role key.

The URL token printed by `dsh web` authenticates only the local browser-to-Host connection. It is deliberately regenerated per process and is unrelated to the Supabase Account & Sync session. Supabase refresh state, device keys, installation proof, vault key, and device identifiers remain in the OS credential vault across rebuilds and restarts.

On the work PC, pull the tested revision, install with the committed lockfile, start the Web profile, and confirm **Account & Sync** reports configured. Use invited staging accounts to test GitHub and magic-link login, first-device recovery display, pending-device approval, revocation, restart-required plugin restore, and cloud deletion before selecting production public values.

## 5. Operate the beta

Monitor Auth failures, rejected RPCs, Storage usage, Realtime reconnects, and compare-and-swap conflicts without logging tokens, recovery keys, credential values, or decrypted manifests. Back up the Supabase database and Storage as ciphertext, while retaining independent local backups on each device.
