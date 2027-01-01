-- the parts of the database the Fedrex files stand on, as small as they can be; t.uid, t.admin and t.keys play the signed-in person
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema auth; create schema storage;
grant usage on schema auth, storage, public to anon, authenticated, service_role;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant execute on function auth.uid() to public;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security; grant select, insert on storage.objects to authenticated;
create function storage.foldername(n text) returns text[] language sql immutable as $$ select (string_to_array(n, '/'))[1:array_length(string_to_array(n, '/'), 1) - 1] $$;
create table public.tenants (id uuid primary key default gen_random_uuid(), name text, ticks_on boolean, company_kind text, portal_code text);
create table public.company_settings (tenant_id uuid, legal_name text, corporate_address text, gst_address text, state text, state_code text, invoice_series text);
create table public.profiles (id uuid primary key, name text, email text, status text not null default 'Active', role text);
create table public.memberships (user_id uuid, tenant_id uuid, role text, status text);
create table public.access_catalogue (key text primary key, company text, page text, label text, kind text, requires text, sort int);
create table public.access_legacy_rules (key text primary key, rks text, kin text);
create table public.access_grants (tenant_id uuid, user_id uuid, key text, granted_by text, primary key (tenant_id, user_id, key));
create table public._functions_before (migration int not null, signature text not null, body text not null, kept_at timestamptz not null default now(), primary key (migration, signature));
insert into public.tenants (name, ticks_on, company_kind, portal_code) values ('Fedrex Terminals', true, 'fedrex', 'fedrex'), ('Sample Forwarder', true, 'rks', null);
create function public.auth_tenant_id() returns uuid language sql stable security definer set search_path to public as $$ select coalesce(nullif(current_setting('t.tenant', true), '')::uuid, (select id from public.tenants where name ilike 'fedrex%')) $$;
create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), '') = '1' $$;
create function public.auth_role() returns text language sql stable as $$ select case when public.is_admin() then 'admin' else 'staff' end $$;
create function public.can(k text) returns boolean language sql stable as $$ select public.is_admin() or k = any (string_to_array(coalesce(current_setting('t.keys', true), ''), ',')) $$;
create function public.access_admin_check(p uuid) returns void language sql as $$ select $$;
create function public.set_person_status(p_user uuid, p_status text) returns void language sql as $$ update public.profiles set status = p_status where id = p_user $$;
create function public.audit_row_change() returns trigger language plpgsql as $$ begin return null; end $$;

-- the Zoho bank feed (1890), as 3904 needs it
create table public.zoho_bank_feed_config (key text primary key, value text not null); insert into public.zoho_bank_feed_config values ('tenants', '1aca8f16-a17c-4a99-96a9-a67302d0a430');
create table public.zoho_connections (tenant_id uuid primary key, connected boolean);
create table public.zoho_bank_txns (tenant_id uuid, txn_id text, account_id text, date date, amount numeric, direction text, status text not null default '', description text not null default '', payee text not null default '', reference text not null default '',
  currency text not null default 'INR', first_seen_at timestamptz not null default now(), changed_at timestamptz not null default now(), removed_at timestamptz, primary key (tenant_id, txn_id));
create table public.zoho_bank_feed_runs (id uuid primary key default gen_random_uuid(), tenant_id uuid, finished_at timestamptz, error text);
create table public.zoho_bank_feed_state (tenant_id uuid primary key, last_ok_at timestamptz, last_error text, fail_count int not null default 0);

-- the staff terms and data requests of all companies (4008, 4010), as 3910 needs them
create table auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('t.jwt', true), ''), '{}')::jsonb $$;
create function public.portal_kind() returns text language sql stable as $$ select null::text $$;
create function public.ff_rules_tenant(p uuid) returns boolean language sql stable as $$ select false $$;
create table public.portal_accounts (user_id uuid, tenant_id uuid, party_id uuid, agent_id uuid);
create table public.notifications (id uuid primary key default gen_random_uuid(), tenant_id uuid, user_id uuid, type text, title text, body text, link text, created_at timestamptz default now(), read_at timestamptz);
create function public.notify_user(a uuid, b uuid, c text, d text, e text, f text) returns void language sql as $$ insert into public.notifications (tenant_id, user_id, type, title, body, link) values (a, b, c, d, e, f) $$;
-- the two approvers 3916 names, with made-up names
insert into public.profiles (id, name) values ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579', 'Capt. Sample Approver'), ('382a6c3e-8622-4176-918b-1bd65edb3c9b', 'Second Approver');
insert into public.memberships (user_id, tenant_id, role) select p.id, t.id, 'admin' from public.profiles p, public.tenants t where t.company_kind = 'fedrex';
