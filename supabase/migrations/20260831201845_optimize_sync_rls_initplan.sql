-- Evaluate the stable authenticated user identity once per statement instead
-- of once per candidate row. The active-device helper keeps the session-bound
-- authorization check unchanged.

drop policy if exists sync_vaults_active_select on public.sync_vaults;
create policy sync_vaults_active_select on public.sync_vaults
  for select to authenticated
  using (user_id = (select auth.uid()) and private.sync_has_active_device(id));

drop policy if exists sync_devices_active_select on public.sync_devices;
create policy sync_devices_active_select on public.sync_devices
  for select to authenticated
  using (user_id = (select auth.uid()) and private.sync_has_active_device(vault_id));

drop policy if exists sync_snapshots_active_select on public.sync_snapshots;
create policy sync_snapshots_active_select on public.sync_snapshots
  for select to authenticated
  using (user_id = (select auth.uid()) and private.sync_has_active_device(vault_id));
