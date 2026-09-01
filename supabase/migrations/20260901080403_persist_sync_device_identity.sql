-- Preserve one physical Harness installation across Supabase Auth sessions.
-- The random reauthentication token stays in the OS keychain; only its
-- SHA-256 verifier is stored here. A device UUID without that proof cannot
-- acquire the permissions of an already-approved installation.

alter table public.sync_devices
  add column installation_id uuid,
  add column reauth_verifier text;

alter table public.sync_devices
  add constraint sync_devices_installation_proof_pair_check
    check ((installation_id is null) = (reauth_verifier is null)),
  add constraint sync_devices_reauth_verifier_check
    check (reauth_verifier is null or reauth_verifier ~ '^[0-9a-f]{64}$');

create unique index sync_devices_user_installation_idx
  on public.sync_devices (user_id, installation_id)
  where installation_id is not null;

create unique index sync_devices_user_reauth_verifier_idx
  on public.sync_devices (user_id, reauth_verifier)
  where reauth_verifier is not null;

-- Cover the remaining foreign keys reported by the database advisor.
create index sync_snapshots_parent_idx on public.sync_snapshots (parent_snapshot_id);
create index sync_snapshots_user_idx on public.sync_snapshots (user_id);
create index sync_vaults_head_snapshot_idx on public.sync_vaults (head_snapshot_id);

-- Upgrade an existing session-bound row, or idempotently confirm an already
-- registered installation. The caller must own the exact current Auth session.
create or replace function public.register_sync_device_installation(
  p_device_id uuid,
  p_installation_id uuid,
  p_reauth_verifier text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or nullif(auth.jwt() ->> 'session_id', '') is null then
    raise exception 'authenticated session required';
  end if;
  if p_installation_id is null or p_reauth_verifier !~ '^[0-9a-f]{64}$' then
    raise exception 'valid installation proof required';
  end if;

  update public.sync_devices
  set installation_id = coalesce(installation_id, p_installation_id),
      reauth_verifier = coalesce(reauth_verifier, p_reauth_verifier),
      last_seen_at = now()
  where id = p_device_id
    and user_id = auth.uid()
    and session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
    and (installation_id is null or installation_id = p_installation_id)
    and (reauth_verifier is null or reauth_verifier = p_reauth_verifier);

  if not found then raise exception 'current sync device cannot register this installation'; end if;
end;
$$;

-- Bind a fresh Supabase Auth session back to the same physical installation.
-- Revoked rows may rebind only to report their revoked state; this function
-- never changes device approval status or restores a deleted envelope.
create or replace function public.rebind_sync_device(
  p_installation_id uuid,
  p_reauth_token text
)
returns table (device_id uuid, device_status public.sync_device_status)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_device public.sync_devices%rowtype;
begin
  if v_user_id is null or v_session_id is null then raise exception 'authenticated session required'; end if;
  if p_installation_id is null or p_reauth_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'valid installation proof required';
  end if;

  select * into v_device
  from public.sync_devices
  where user_id = v_user_id and installation_id = p_installation_id;

  if not found then return; end if;
  if v_device.reauth_verifier <> encode(extensions.digest(p_reauth_token, 'sha256'), 'hex') then
    raise exception 'installation proof is invalid';
  end if;
  if exists (
    select 1 from public.sync_devices
    where user_id = v_user_id and session_id = v_session_id and id <> v_device.id
  ) then
    raise exception 'current session is already bound to another sync device';
  end if;

  update public.sync_devices
  set session_id = v_session_id, last_seen_at = now()
  where id = v_device.id;

  return query select v_device.id, v_device.status;
end;
$$;

revoke all on function public.register_sync_device_installation(uuid, uuid, text) from public, anon;
revoke all on function public.rebind_sync_device(uuid, text) from public, anon;
grant execute on function public.register_sync_device_installation(uuid, uuid, text) to authenticated;
grant execute on function public.rebind_sync_device(uuid, text) to authenticated;
