-- Harness secure account sync control plane.
-- Plaintext manifests, plugin archives, credentials, vault keys, and private
-- device keys never enter this database.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.sync_device_status as enum ('pending', 'active', 'revoked');

create table public.sync_vaults (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  head_revision bigint not null default 0 check (head_revision >= 0),
  head_generation bigint not null default 0 check (head_generation >= 0),
  head_snapshot_id uuid,
  head_metadata_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sync_devices (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.sync_vaults(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  platform text not null check (char_length(platform) between 1 and 80),
  encryption_public_key text not null,
  signing_public_key text not null,
  status public.sync_device_status not null default 'pending',
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  unique (user_id, session_id),
  unique (vault_id, id),
  check ((status = 'active' and approved_at is not null and revoked_at is null)
    or (status = 'pending' and approved_at is null and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null))
);

create index sync_devices_vault_status_idx on public.sync_devices (vault_id, status);
create index sync_devices_user_status_idx on public.sync_devices (user_id, status);
create index sync_devices_session_idx on public.sync_devices (session_id);

create table public.sync_device_envelopes (
  vault_id uuid not null references public.sync_vaults(id) on delete cascade,
  device_id uuid not null references public.sync_devices(id) on delete cascade,
  envelope jsonb not null,
  created_at timestamptz not null default now(),
  primary key (vault_id, device_id),
  foreign key (vault_id, device_id) references public.sync_devices(vault_id, id) on delete cascade,
  check (jsonb_typeof(envelope) = 'object')
);

create index sync_device_envelopes_device_idx on public.sync_device_envelopes (device_id);

create table public.sync_recovery (
  vault_id uuid primary key references public.sync_vaults(id) on delete cascade,
  verifier text not null,
  envelope jsonb not null,
  version integer not null default 1 check (version = 1),
  created_at timestamptz not null default now(),
  rotated_at timestamptz not null default now(),
  check (jsonb_typeof(envelope) = 'object')
);

create table public.sync_snapshots (
  id uuid primary key,
  vault_id uuid not null references public.sync_vaults(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  generation bigint not null check (generation > 0),
  parent_snapshot_id uuid references public.sync_snapshots(id),
  parent_metadata_hash text,
  metadata_hash text not null,
  ciphertext_hash text not null,
  author_device_id uuid not null references public.sync_devices(id),
  blob_path text not null,
  signed_metadata jsonb not null,
  signature text not null,
  created_at timestamptz not null default now(),
  unique (vault_id, revision),
  unique (vault_id, generation),
  unique (vault_id, metadata_hash),
  check (jsonb_typeof(signed_metadata) = 'object'),
  check (blob_path ~ '^[0-9a-f-]+/[0-9a-f-]+/[A-Za-z0-9_-]+$'),
  check ((revision = 1 and parent_snapshot_id is null and parent_metadata_hash is null)
    or (revision > 1 and parent_snapshot_id is not null and parent_metadata_hash is not null))
);

create index sync_snapshots_vault_created_idx on public.sync_snapshots (vault_id, created_at desc);
create index sync_snapshots_author_idx on public.sync_snapshots (author_device_id);

alter table public.sync_vaults
  add constraint sync_vaults_head_snapshot_fk
  foreign key (head_snapshot_id) references public.sync_snapshots(id) deferrable initially deferred;

-- This helper must bypass sync_devices RLS because it is called from policies
-- on sync_devices itself; SECURITY INVOKER would recurse indefinitely. It is
-- private, has a fixed empty search_path, and returns only a boolean. The API
-- role receives only the EXECUTE/USAGE needed for policies to evaluate it.
create or replace function private.sync_has_active_device(p_vault_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sync_devices d
    where d.vault_id = p_vault_id
      and d.user_id = auth.uid()
      and d.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
      and d.status = 'active'
  );
$$;
revoke all on function private.sync_has_active_device(uuid) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.sync_has_active_device(uuid) to authenticated;

alter table public.sync_vaults enable row level security;
alter table public.sync_devices enable row level security;
alter table public.sync_device_envelopes enable row level security;
alter table public.sync_recovery enable row level security;
alter table public.sync_snapshots enable row level security;

create policy sync_vaults_active_select on public.sync_vaults
  for select to authenticated
  using (user_id = auth.uid() and private.sync_has_active_device(id));
create policy sync_devices_active_select on public.sync_devices
  for select to authenticated
  using (user_id = auth.uid() and private.sync_has_active_device(vault_id));
create policy sync_envelopes_active_select on public.sync_device_envelopes
  for select to authenticated
  using (private.sync_has_active_device(vault_id));

create policy sync_recovery_active_select on public.sync_recovery
  for select to authenticated
  using (private.sync_has_active_device(vault_id));

create policy sync_snapshots_active_select on public.sync_snapshots
  for select to authenticated
  using (user_id = auth.uid() and private.sync_has_active_device(vault_id));
-- First-vault bootstrap is necessarily SECURITY DEFINER: before the first
-- active device exists, the normal active-device policies intentionally expose
-- nothing. The function binds every inserted row to auth.uid()/session_id.
create or replace function public.initialize_sync_vault(
  p_device_name text,
  p_platform text,
  p_encryption_public_key text,
  p_signing_public_key text,
  p_device_envelope jsonb,
  p_recovery_verifier text,
  p_recovery_envelope jsonb
)
returns table (vault_id uuid, device_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_vault_id uuid;
  v_device_id uuid;
begin
  if v_user_id is null or v_session_id is null then raise exception 'authenticated session required'; end if;
  if exists (select 1 from public.sync_vaults where user_id = v_user_id) then raise exception 'sync vault already exists'; end if;
  insert into public.sync_vaults (user_id) values (v_user_id) returning id into v_vault_id;
  insert into public.sync_devices (
    vault_id, user_id, session_id, name, platform, encryption_public_key,
    signing_public_key, status, approved_at, last_seen_at
  ) values (
    v_vault_id, v_user_id, v_session_id, p_device_name, p_platform,
    p_encryption_public_key, p_signing_public_key, 'active', now(), now()
  ) returning id into v_device_id;
  insert into public.sync_device_envelopes (vault_id, device_id, envelope)
    values (v_vault_id, v_device_id, p_device_envelope);
  insert into public.sync_recovery (vault_id, verifier, envelope)
    values (v_vault_id, p_recovery_verifier, p_recovery_envelope);
  return query select v_vault_id, v_device_id;
end;
$$;

-- A newly authenticated session can enroll only itself and remains pending.
create or replace function public.enroll_sync_device(
  p_device_name text,
  p_platform text,
  p_encryption_public_key text,
  p_signing_public_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_vault_id uuid;
  v_device_id uuid;
begin
  if v_user_id is null or v_session_id is null then raise exception 'authenticated session required'; end if;
  select id into strict v_vault_id from public.sync_vaults where user_id = v_user_id;
  insert into public.sync_devices (
    vault_id, user_id, session_id, name, platform, encryption_public_key, signing_public_key
  ) values (
    v_vault_id, v_user_id, v_session_id, p_device_name, p_platform,
    p_encryption_public_key, p_signing_public_key
  ) on conflict (user_id, session_id) do update set
    name = excluded.name,
    platform = excluded.platform,
    encryption_public_key = excluded.encryption_public_key,
    signing_public_key = excluded.signing_public_key
  returning id into v_device_id;
  return v_device_id;
end;
$$;

-- Redacted bootstrap state is visible to the authenticated session even when
-- its device is pending; no keys, envelopes, or snapshot metadata are returned.
create or replace function public.sync_enrollment_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'hasVault', v.id is not null,
    'vaultId', v.id,
    'deviceId', d.id,
    'deviceStatus', d.status
  )
  from (select auth.uid() as user_id, nullif(auth.jwt() ->> 'session_id', '')::uuid as session_id) a
  left join public.sync_vaults v on v.user_id = a.user_id
  left join public.sync_devices d on d.vault_id = v.id and d.user_id = a.user_id and d.session_id = a.session_id;
$$;

create or replace function public.approve_sync_device(p_device_id uuid, p_envelope jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_vault_id uuid;
begin
  select vault_id into strict v_vault_id from public.sync_devices where id = p_device_id and user_id = auth.uid();
  if not private.sync_has_active_device(v_vault_id) then raise exception 'active device required'; end if;
  update public.sync_devices set status = 'active', approved_at = now(), revoked_at = null
    where id = p_device_id and vault_id = v_vault_id and status = 'pending';
  if not found then raise exception 'pending device not found'; end if;
  insert into public.sync_device_envelopes (vault_id, device_id, envelope)
    values (v_vault_id, p_device_id, p_envelope)
    on conflict (vault_id, device_id) do update set envelope = excluded.envelope, created_at = now();
end;
$$;

create or replace function public.recover_sync_device(p_device_id uuid, p_recovery_key text, p_envelope jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vault_id uuid;
  v_expected text;
  v_actual text;
begin
  select vault_id into strict v_vault_id from public.sync_devices
    where id = p_device_id and user_id = auth.uid()
      and session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and status = 'pending';
  select verifier into strict v_expected from public.sync_recovery where vault_id = v_vault_id;
  v_actual := encode(extensions.digest('dsh-sync-recovery-verifier-v1' || p_recovery_key, 'sha256'), 'base64');
  if v_actual <> v_expected then raise exception 'invalid recovery key'; end if;
  update public.sync_devices set status = 'active', approved_at = now() where id = p_device_id;
  insert into public.sync_device_envelopes (vault_id, device_id, envelope)
    values (v_vault_id, p_device_id, p_envelope);
end;
$$;

-- A pending device needs the encrypted recovery envelope before it can wrap
-- the recovered vault key to itself. The high-entropy recovery key is checked
-- in-process and is neither returned nor persisted.
create or replace function public.get_sync_recovery(p_recovery_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vault_id uuid;
  v_expected text;
  v_actual text;
  v_envelope jsonb;
begin
  select vault_id into strict v_vault_id from public.sync_devices
    where user_id = auth.uid()
      and session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and status = 'pending';
  select verifier, envelope into strict v_expected, v_envelope from public.sync_recovery where vault_id = v_vault_id;
  v_actual := encode(extensions.digest('dsh-sync-recovery-verifier-v1' || p_recovery_key, 'sha256'), 'base64');
  if v_actual <> v_expected then raise exception 'invalid recovery key'; end if;
  return v_envelope;
end;
$$;

create or replace function public.revoke_sync_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_vault_id uuid;
begin
  select vault_id into strict v_vault_id from public.sync_devices where id = p_device_id and user_id = auth.uid();
  if not private.sync_has_active_device(v_vault_id) then raise exception 'active device required'; end if;
  update public.sync_devices set status = 'revoked', revoked_at = now() where id = p_device_id and status <> 'revoked';
  delete from public.sync_device_envelopes where vault_id = v_vault_id and device_id = p_device_id;
end;
$$;

create or replace function public.rotate_sync_recovery(p_verifier text, p_envelope jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_vault_id uuid;
begin
  select id into strict v_vault_id from public.sync_vaults where user_id = auth.uid();
  if not private.sync_has_active_device(v_vault_id) then raise exception 'active device required'; end if;
  if jsonb_typeof(p_envelope) <> 'object' then raise exception 'invalid recovery envelope'; end if;
  update public.sync_recovery set verifier = p_verifier, envelope = p_envelope, rotated_at = now()
    where vault_id = v_vault_id;
  if not found then raise exception 'sync recovery record not found'; end if;
end;
$$;

-- Cloud deletion is independent from local state. Storage objects do not have
-- foreign keys to the vault, so remove them before the cascade-owned records.
create or replace function public.delete_sync_cloud_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_vault_id uuid;
begin
  select id into strict v_vault_id from public.sync_vaults where user_id = auth.uid();
  if not private.sync_has_active_device(v_vault_id) then raise exception 'active device required'; end if;
  delete from storage.objects
    where bucket_id = 'sync-blobs'
      and (storage.foldername(name))[1] = auth.uid()::text
      and (storage.foldername(name))[2] = v_vault_id::text;
  delete from public.sync_vaults where id = v_vault_id;
end;
$$;

-- The CAS cannot be expressed with direct table grants without also allowing a
-- client to bypass it. This reviewed SECURITY DEFINER function fixes its search
-- path, derives user/session identity from the JWT, and validates the author,
-- path, parent, generation, and locked head before either mutation.
create or replace function public.commit_sync_snapshot(
  p_expected_revision bigint,
  p_snapshot_id uuid,
  p_generation bigint,
  p_parent_snapshot_id uuid,
  p_parent_metadata_hash text,
  p_metadata_hash text,
  p_ciphertext_hash text,
  p_author_device_id uuid,
  p_blob_path text,
  p_signed_metadata jsonb,
  p_signature text
)
returns public.sync_snapshots
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vault public.sync_vaults;
  v_snapshot public.sync_snapshots;
begin
  select * into strict v_vault from public.sync_vaults where user_id = auth.uid() for update;
  if not private.sync_has_active_device(v_vault.id) then raise exception 'active device required'; end if;
  if not exists (
    select 1 from public.sync_devices d
    where d.id = p_author_device_id
      and d.vault_id = v_vault.id
      and d.user_id = auth.uid()
      and d.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
      and d.status = 'active'
  ) then raise exception 'active author device required'; end if;
  if p_blob_path !~ ('^' || auth.uid()::text || '/' || v_vault.id::text || '/[A-Za-z0-9_-]+$') then
    raise exception 'invalid sync blob path';
  end if;
  if v_vault.head_revision <> p_expected_revision then
    raise exception using errcode = '40001', message = 'sync head changed';
  end if;
  if p_generation <> v_vault.head_generation + 1
    or p_parent_snapshot_id is distinct from v_vault.head_snapshot_id
    or p_parent_metadata_hash is distinct from v_vault.head_metadata_hash then
    raise exception 'sync snapshot parent mismatch';
  end if;
  insert into public.sync_snapshots (
    id, vault_id, user_id, revision, generation, parent_snapshot_id,
    parent_metadata_hash, metadata_hash, ciphertext_hash, author_device_id,
    blob_path, signed_metadata, signature
  ) values (
    p_snapshot_id, v_vault.id, auth.uid(), v_vault.head_revision + 1,
    p_generation, p_parent_snapshot_id, p_parent_metadata_hash, p_metadata_hash,
    p_ciphertext_hash, p_author_device_id, p_blob_path, p_signed_metadata, p_signature
  ) returning * into v_snapshot;
  update public.sync_vaults set
    head_revision = v_snapshot.revision,
    head_generation = v_snapshot.generation,
    head_snapshot_id = v_snapshot.id,
    head_metadata_hash = v_snapshot.metadata_hash,
    updated_at = now()
  where id = v_vault.id;
  return v_snapshot;
end;
$$;

revoke all on public.sync_vaults from anon, authenticated;
revoke all on public.sync_devices from anon, authenticated;
revoke all on public.sync_device_envelopes from anon, authenticated;
revoke all on public.sync_recovery from anon, authenticated;
revoke all on public.sync_snapshots from anon, authenticated;
grant select on public.sync_vaults to authenticated;
grant select on public.sync_devices to authenticated;
grant select on public.sync_device_envelopes to authenticated;
grant select on public.sync_recovery to authenticated;
grant select on public.sync_snapshots to authenticated;

revoke all on function public.initialize_sync_vault(text, text, text, text, jsonb, text, jsonb) from public, anon;
revoke all on function public.enroll_sync_device(text, text, text, text) from public, anon;
revoke all on function public.sync_enrollment_state() from public, anon;
revoke all on function public.approve_sync_device(uuid, jsonb) from public, anon;
revoke all on function public.recover_sync_device(uuid, text, jsonb) from public, anon;
revoke all on function public.get_sync_recovery(text) from public, anon;
revoke all on function public.revoke_sync_device(uuid) from public, anon;
revoke all on function public.rotate_sync_recovery(text, jsonb) from public, anon;
revoke all on function public.delete_sync_cloud_data() from public, anon;
revoke all on function public.commit_sync_snapshot(bigint, uuid, bigint, uuid, text, text, text, uuid, text, jsonb, text) from public, anon;
grant execute on function public.initialize_sync_vault(text, text, text, text, jsonb, text, jsonb) to authenticated;
grant execute on function public.enroll_sync_device(text, text, text, text) to authenticated;
grant execute on function public.sync_enrollment_state() to authenticated;
grant execute on function public.approve_sync_device(uuid, jsonb) to authenticated;
grant execute on function public.recover_sync_device(uuid, text, jsonb) to authenticated;
grant execute on function public.get_sync_recovery(text) to authenticated;
grant execute on function public.revoke_sync_device(uuid) to authenticated;
grant execute on function public.rotate_sync_recovery(text, jsonb) to authenticated;
grant execute on function public.delete_sync_cloud_data() to authenticated;
grant execute on function public.commit_sync_snapshot(bigint, uuid, bigint, uuid, text, text, text, uuid, text, jsonb, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('sync-blobs', 'sync-blobs', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create policy sync_blobs_active_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'sync-blobs'
    and (storage.foldername(name))[1] = auth.uid()::text
    and private.sync_has_active_device(((storage.foldername(name))[2])::uuid)
  );
create policy sync_blobs_active_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'sync-blobs'
    and (storage.foldername(name))[1] = auth.uid()::text
    and private.sync_has_active_device(((storage.foldername(name))[2])::uuid)
  );
create policy sync_blobs_active_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'sync-blobs'
    and (storage.foldername(name))[1] = auth.uid()::text
    and private.sync_has_active_device(((storage.foldername(name))[2])::uuid)
  )
  with check (
    bucket_id = 'sync-blobs'
    and (storage.foldername(name))[1] = auth.uid()::text
    and private.sync_has_active_device(((storage.foldername(name))[2])::uuid)
  );
create policy sync_blobs_active_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'sync-blobs'
    and (storage.foldername(name))[1] = auth.uid()::text
    and private.sync_has_active_device(((storage.foldername(name))[2])::uuid)
  );

alter publication supabase_realtime add table public.sync_vaults;
