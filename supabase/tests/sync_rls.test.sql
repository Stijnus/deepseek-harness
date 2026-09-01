begin;

create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'one@example.test', '', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '20000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'two@example.test', '', now(), now(), now());

set local role anon;
select throws_ok(
  'select * from public.sync_vaults',
  '42501',
  'permission denied for table sync_vaults',
  'anonymous callers have no table grant'
);
select throws_ok(
  'select public.sync_enrollment_state()',
  '42501',
  'permission denied for function sync_enrollment_state',
  'anonymous callers cannot invoke bootstrap RPCs'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","session_id":"11000000-0000-0000-0000-000000000011"}',
  true
);
select lives_ok(
  $$select * from public.initialize_sync_vault(
    'First device', 'test', 'encryption-public-key', 'signing-public-key',
    '{"version":1}'::jsonb, 'recovery-verifier', '{"version":1}'::jsonb
  )$$,
  'an authenticated session can initialize its first vault'
);
select is(
  (select count(*) from public.sync_vaults),
  1::bigint,
  'the active bootstrap device can read its vault'
);
select throws_ok(
  $$select * from public.initialize_sync_vault(
    'Duplicate device', 'test', 'encryption-public-key', 'signing-public-key',
    '{"version":1}'::jsonb, 'recovery-verifier', '{"version":1}'::jsonb
  )$$,
  'P0001',
  'sync vault already exists',
  'one account cannot initialize a second vault'
);
select public.register_sync_device_installation(
  (select id from public.sync_devices limit 1),
  '10000000-0000-0000-0000-000000000001',
  '0f007385b6f9d4b7eeb2748605afe1a984a0a3bfa3f014d09e2a784ce9e5cd1a'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"20000000-0000-0000-0000-000000000002","role":"authenticated","session_id":"22000000-0000-0000-0000-000000000022"}',
  true
);
select is(
  (select count(*) from public.sync_vaults),
  0::bigint,
  'RLS hides another account vault'
);
select is(
  (select public.sync_enrollment_state() ->> 'hasVault'),
  'false',
  'redacted enrollment state does not disclose another account vault'
);
select is_empty(
  $$select * from public.rebind_sync_device(
    '10000000-0000-0000-0000-000000000001',
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  )$$,
  'another account cannot rebind an existing installation'
);

select * from finish();
rollback;
