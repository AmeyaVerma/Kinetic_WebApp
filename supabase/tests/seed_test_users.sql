-- Test users and fixtures for `npm run test:roles`. NOT a migration: run it once
-- by hand (Supabase SQL editor, or the MCP) after the Phase 1 migrations are
-- applied. Idempotent: running it again resets the passwords and returns them.
--
-- Everything is marked TEST. Passwords are random and returned by the final
-- SELECT so they can be copied into .env.test (git-ignored); they are never
-- stored in the repository and never typed into the app.
--
-- The 10-account cap in handle_new_user would refuse these users, so profiles
-- are inserted here directly and the trigger is bypassed for this transaction.

begin;
set local session_replication_role = replica;

create temp table _t (key text primary key, email text, pw text, uid uuid, role text, kinetic boolean, rks boolean, kind text);
insert into _t (key, email, role, kinetic, rks, kind) values
  ('admin',         'test-admin@kinetic-test.example',         'admin',         true,  true,  null),
  ('ops',           'test-ops@kinetic-test.example',           'ops',           true,  true,  null),
  ('finance',       'test-finance@kinetic-test.example',       'finance',       true,  true,  null),
  ('sales',         'test-sales@kinetic-test.example',         'sales',         true,  true,  null),
  ('mnr',           'test-mnr@kinetic-test.example',           'mnr',           true,  true,  null),
  ('hr',            'test-hr@kinetic-test.example',            'hr',            true,  true,  null),
  ('documentation', 'test-documentation@kinetic-test.example', 'documentation', true,  true,  null),
  ('management',    'test-management@kinetic-test.example',    'management',    true,  true,  null),
  ('kinetic_only',  'test-kinetic-only@kinetic-test.example',  'ops',           true,  false, null),
  ('rks_only',      'test-rks-only@kinetic-test.example',      'ops',           false, true,  null),
  ('customer_a',    'test-customer-a@kinetic-test.example',    'customer',      false, false, 'customer'),
  ('customer_b',    'test-customer-b@kinetic-test.example',    'customer',      false, false, 'customer'),
  ('agent',         'test-agent@kinetic-test.example',         'agent',         false, false, 'agent');
update _t set pw = encode(gen_random_bytes(18), 'hex');

-- Reuse the user if the email exists, otherwise create it.
update _t set uid = u.id from auth.users u where lower(u.email) = _t.email;
update _t set uid = gen_random_uuid() where uid is null;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', email,
       crypt(pw, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('name', 'TEST ' || key), now(), now(), '', '', '', ''
  from _t
on conflict (id) do update set encrypted_password = excluded.encrypted_password, email_confirmed_at = now();

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), uid, uid::text, 'email',
       jsonb_build_object('sub', uid::text, 'email', email, 'email_verified', true), now(), now(), now()
  from _t
on conflict (provider_id, provider) do nothing;

do $$
declare
  k uuid := (select id from public.tenants where name ilike '%kinetic%' order by created_at limit 1);
  r uuid := (select id from public.tenants where name ilike '%rks%' order by created_at limit 1);
  t record;
  party_a uuid; party_b uuid; agent_x uuid;
begin
  for t in select * from _t loop
    insert into public.profiles (id, name, email, role, status, tenant_id, active_tenant_id)
    values (t.uid, 'TEST ' || t.key, t.email, t.role, 'Active', coalesce(case when t.rks and not t.kinetic then r end, k), coalesce(case when t.rks and not t.kinetic then r end, k))
    on conflict (id) do update set role = excluded.role, status = 'Active', name = excluded.name;
    delete from public.memberships where user_id = t.uid;
    if t.kinetic then insert into public.memberships (user_id, tenant_id, role) values (t.uid, k, t.role); end if;
    if t.rks then insert into public.memberships (user_id, tenant_id, role) values (t.uid, r, t.role); end if;
  end loop;

  -- Two customers with one booking each, and one agent, all in Kinetic.
  insert into public.parties (tenant_id, code, legal_name, display_name) values (k, 'TESTCUSTA', 'TEST Customer A', 'TEST Customer A')
    on conflict do nothing;
  insert into public.parties (tenant_id, code, legal_name, display_name) values (k, 'TESTCUSTB', 'TEST Customer B', 'TEST Customer B')
    on conflict do nothing;
  insert into public.parties (tenant_id, code, legal_name, display_name) values (r, 'TESTRKSPARTY', 'TEST RKS Party', 'TEST RKS Party')
    on conflict do nothing;
  select id into party_a from public.parties where tenant_id = k and code = 'TESTCUSTA';
  select id into party_b from public.parties where tenant_id = k and code = 'TESTCUSTB';

  insert into public.bookings (tenant_id, booking_ref, direction, booking_party_id)
    select k, 'TEST-ROLE-A', 'Export', party_a::text where not exists (select 1 from public.bookings where booking_ref = 'TEST-ROLE-A');
  insert into public.bookings (tenant_id, booking_ref, direction, booking_party_id)
    select k, 'TEST-ROLE-B', 'Export', party_b::text where not exists (select 1 from public.bookings where booking_ref = 'TEST-ROLE-B');

  delete from public.portal_accounts where user_id in (select uid from _t where kind is not null);
  insert into public.portal_accounts (user_id, tenant_id, kind, party_id)
    select uid, k, 'customer', case key when 'customer_a' then party_a else party_b end from _t where kind = 'customer';

  select id into agent_x from public.agents where tenant_id = k and name ilike 'TEST%' limit 1;
  if agent_x is not null then
    insert into public.portal_accounts (user_id, tenant_id, kind, agent_id)
      select uid, k, 'agent', agent_x from _t where kind = 'agent';
  end if;
end $$;

-- Copy these lines into .env.test
select 'TEST_' || upper(key) || '_EMAIL=' || email as env_line from _t
union all
select 'TEST_' || upper(key) || '_PASSWORD=' || pw from _t
order by 1;

commit;
