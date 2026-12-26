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
create table public.tenants (id uuid primary key default gen_random_uuid(), name text, ticks_on boolean, company_kind text);
create table public.company_settings (tenant_id uuid, legal_name text, corporate_address text, gst_address text, state text, state_code text, invoice_series text);
create table public.profiles (id uuid primary key, name text, email text);
create table public.memberships (user_id uuid, tenant_id uuid, role text, status text);
create table public.access_catalogue (key text primary key, company text, page text, label text, kind text, requires text, sort int);
create table public.access_legacy_rules (key text primary key, rks text, kin text);
create table public.access_grants (tenant_id uuid, user_id uuid, key text, granted_by text, primary key (tenant_id, user_id, key));
create table public._functions_before (migration int not null, signature text not null, body text not null, kept_at timestamptz not null default now(), primary key (migration, signature));
insert into public.tenants (name, ticks_on, company_kind) values ('Fedrex Terminals', true, 'fedrex'), ('Sample Forwarder', true, 'rks');
create function public.auth_tenant_id() returns uuid language sql stable security definer set search_path to public as $$ select coalesce(nullif(current_setting('t.tenant', true), '')::uuid, (select id from public.tenants where name ilike 'fedrex%')) $$;
create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), '') = '1' $$;
create function public.auth_role() returns text language sql stable as $$ select case when public.is_admin() then 'admin' else 'staff' end $$;
create function public.can(k text) returns boolean language sql stable as $$ select public.is_admin() or k = any (string_to_array(coalesce(current_setting('t.keys', true), ''), ',')) $$;
create function public.access_admin_check(p uuid) returns void language sql as $$ select $$;
create function public.audit_row_change() returns trigger language plpgsql as $$ begin return null; end $$;
