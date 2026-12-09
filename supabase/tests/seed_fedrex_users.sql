-- Fedrex TEST logins (build plan rule 6): Admin, Operations, Documentation, Accounts, and a Staff member with no ticks.
-- NOT a migration. Run by hand once after migrations 0400+ are applied (Supabase SQL editor or the MCP). Idempotent: re-running resets the passwords.
-- Passwords are random and returned by the last SELECT; copy them into the git-ignored .env.test (TEST_FX_*_EMAIL / _PASSWORD). They are never stored in the repo and never typed into chat.
-- These are test accounts in the Fedrex company only. They are removed at go-live (see Go-live readiness). Real people (Prafful, Akshay, Sandesh, Capt. Khurana) are NOT created.
begin;
set local session_replication_role = replica;

create temp table _t (key text primary key, email text, pw text, uid uuid, role text, preset text[]);
insert into _t (key, email, role, preset) values
  ('admin',         'fx-admin@fedrex-test.example',         'admin', null),
  ('operations',    'fx-operations@fedrex-test.example',    'ops',   array['Operations']),
  ('documentation', 'fx-documentation@fedrex-test.example', 'ops',   array['Documentation']),
  ('accounts',      'fx-accounts@fedrex-test.example',      'ops',   array['Accounts']),
  ('staff',         'fx-staff@fedrex-test.example',         'ops',   null);
update _t set pw = encode(gen_random_bytes(18), 'hex');
update _t set uid = u.id from auth.users u where lower(u.email) = _t.email;
update _t set uid = gen_random_uuid() where uid is null;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', email, crypt(pw, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('name', 'TEST FX ' || key), now(), now(), '', '', '', ''
  from _t on conflict (id) do update set encrypted_password = excluded.encrypted_password, email_confirmed_at = now();
insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), uid, uid::text, 'email', jsonb_build_object('sub', uid::text, 'email', email, 'email_verified', true), now(), now(), now() from _t on conflict (provider_id, provider) do nothing;

do $$
declare f uuid := (select id from public.tenants where name ilike 'fedrex%' order by created_at limit 1); t record;
begin
  for t in select * from _t loop
    insert into public.profiles (id, name, email, role, status, tenant_id, active_tenant_id) values (t.uid, 'TEST FX ' || t.key, t.email, t.role, 'Active', f, f)
      on conflict (id) do update set role = excluded.role, status = 'Active', name = excluded.name;
    delete from public.memberships where user_id = t.uid;
    insert into public.memberships (user_id, tenant_id, role) values (t.uid, f, t.role);
    delete from public.access_grants where tenant_id = f and user_id = t.uid;
    if t.preset is not null then
      insert into public.access_grants (tenant_id, user_id, key, granted_by) select f, t.uid, p.key, 'seed preset ' || array_to_string(t.preset, '+') from public.cfs_access_presets p where p.preset = any (t.preset);
    end if;
  end loop;
end $$;

select 'TEST_FX_' || upper(key) || '_EMAIL=' || email as env_line from _t
union all select 'TEST_FX_' || upper(key) || '_PASSWORD=' || pw from _t order by 1;
commit;
