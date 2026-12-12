-- TEST ONLY. Do not run on Supabase.
-- A small copy of the parts of the live Kinetic-ERP-Mumbai schema that the
-- Kinetic drafts (001-010) depend on, so the drafts can be dry-run on a plain
-- local Postgres 16. Helper functions are copied from the live definitions
-- (read on 10 Dec 2026); tables carry only the columns the drafts touch.
-- auth.uid() is faked from the setting test.uid so RLS can be tested.

create schema if not exists auth;
create schema if not exists extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
end $$;

create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public, extensions to authenticated, anon;

-- ---------- tables (subset of live columns) ----------
create table public.tenants (id uuid primary key default gen_random_uuid(), name text not null,
  created_at timestamptz not null default now(), ff_rks_rules boolean not null default false, ticks_on boolean not null default false);
create table public.profiles (id uuid primary key, name text not null, email text not null, role text,
  status text not null default 'Active', tenant_id uuid, active_tenant_id uuid, created_at timestamptz not null default now());
create table public.memberships (id uuid primary key default gen_random_uuid(), user_id uuid not null, tenant_id uuid not null,
  role text not null, created_at timestamptz not null default now(), is_approver boolean not null default false);
create table public.access_catalogue (key text primary key, company text not null, page text not null, label text not null,
  kind text not null, requires text, sort integer not null);
create table public.access_grants (tenant_id uuid not null, user_id uuid not null, key text not null, granted_by text,
  granted_at timestamptz not null default now(), primary key (tenant_id, user_id, key));
create table public.document_sequences (tenant_id uuid not null, series text not null, fy_code text not null,
  last_value integer not null default 0, unique (tenant_id, series, fy_code));
create table public.portal_accounts (id uuid primary key default gen_random_uuid(), user_id uuid not null, tenant_id uuid not null,
  kind text not null, party_id uuid, agent_id uuid, portal_role text not null default 'Admin', is_test boolean not null default false,
  created_at timestamptz not null default now());
create table public.parties (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, code text not null,
  legal_name text not null, display_name text not null, is_test boolean not null default false);
create table public.agents (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, code text, name text not null,
  ports_covered text[] not null default '{}', status text not null default 'Inactive', party_id uuid, is_test boolean not null default false);
create table public.empty_depots (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, name text not null,
  code text, city text, status text not null default 'Active');
create table public.bookings (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, booking_ref text not null,
  module text not null default 'nvocc', direction text not null, booking_party_id text, booking_party_name text,
  pol text, pod text, etd timestamptz, eta timestamptz, pod_agent_id uuid, container_type text, container_qty integer not null default 0,
  cargo_class text not null default 'General', hazmat_status text default 'Non-Haz', workflow_status text not null default 'Booked',
  cancelled boolean not null default false, voided boolean not null default false, hbl_no text, do_number text, do_valid_upto date,
  arrival_date date, hold_reason text, held_from_status text, reefer_pretrip_done boolean not null default false,
  is_test boolean not null default false, version integer not null default 1, created_at timestamptz not null default now());
create table public.booking_requests (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, requested_by_user uuid,
  party_id uuid, agent_id uuid, status text, payload jsonb, booking_id uuid, reject_reason text, decided_by text,
  decided_at timestamptz, created_at timestamptz default now());
create table public.containers (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, container_no text not null,
  status text, port text, depot text, size text, container_type text, iso_type text, hire_status text, owner text,
  free_days integer not null default 0, csc_expiry date, on_hire_date date, off_hire_date date, per_diem numeric, per_diem_currency text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (tenant_id, container_no));
create table public.cro_documents (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, booking_id uuid not null,
  status text not null default 'Draft', container_no text, issued_at timestamptz, valid_until date);
create table public.bls (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, booking_id uuid not null,
  role text not null, bl_number text, status text not null default 'Draft', lifecycle text not null default 'Draft',
  version integer not null default 1, issued_at timestamptz, cancelled_at timestamptz, cancel_reason text, created_at timestamptz not null default now());
create table public.approvals (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, entity_type text not null,
  entity_id text not null, booking_id uuid, entity_ref text, summary text not null, requested_by text not null,
  requested_at timestamptz not null default now(), status text not null default 'Pending', decided_by text, decided_at timestamptz,
  reject_reason text, payload jsonb, requested_by_user uuid, created_at timestamptz not null default now());
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, invoice_no text, series text not null,
  fy_code text not null, type text not null, doc_kind text not null default 'Proforma', status text not null default 'Draft',
  booking_id uuid, party_id uuid, currency text not null default 'INR', fx_rate numeric not null default 1,
  total_inr numeric not null default 0, published_to_portal boolean not null default false, paid_at timestamptz,
  is_test boolean not null default false, created_at timestamptz not null default now());
create table public.soa_agreements (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, agent_id uuid not null,
  ref text not null, valid_from date not null, valid_to date, created_by text, created_at timestamptz not null default now(), port text not null default '');
create table public.soa_agreement_rates (id uuid primary key default gen_random_uuid(), agreement_id uuid, charge_name text, item_id uuid, container text, rate numeric);
create table public.soa_agreement_dd (id uuid primary key default gen_random_uuid(), agreement_id uuid, container text, free_days integer, rate_per_day numeric);
create table public.soa_months (id uuid primary key default gen_random_uuid(), tenant_id uuid, agent_id uuid, month date, status text,
  opening_balance numeric, net_payable numeric, currency text, created_at timestamptz default now());
create table public.soa_lines (id uuid primary key default gen_random_uuid(), tenant_id uuid, month_id uuid, agent_id uuid,
  ff_shipment_id uuid, section text, kind text, charge text, container text, qty numeric, billed_usd numeric, agreed_usd numeric,
  status text, source text, source_ref uuid, note text, created_at timestamptz default now(), port text, bl_no text, line_date date,
  container_no text, invoice_no text, extra jsonb, accepted boolean);
create table public.mnr_jobs (id text primary key, tenant_id uuid not null, container_no text, stage text, data jsonb not null default '{}',
  updated_at timestamptz not null default now());

-- ---------- helper functions (bodies copied from live, data_use_pending/is_rks_tenant simplified) ----------
create or replace function public.data_use_pending(uuid) returns boolean language sql stable as $$ select false $$;
create or replace function public.is_rks_tenant(p uuid) returns boolean language sql stable as $$ select p = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid $$;

create or replace function public.auth_tenant_id() returns uuid language sql stable security definer set search_path to 'public' as $$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') and not public.data_use_pending(auth.uid()) then
      coalesce(
        (select p.active_tenant_id from public.profiles p where p.id = auth.uid()
          and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
        (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
        (select p.tenant_id from public.profiles p where p.id = auth.uid() and p.role in ('customer', 'agent')))
  end $$;
create or replace function public.default_tenant_id() returns uuid language sql stable as $$ select public.auth_tenant_id() $$;

create or replace function public.auth_role() returns text language sql stable security definer set search_path to 'public' as $$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') and not public.data_use_pending(auth.uid()) then
      coalesce((select m.role from public.memberships m where m.user_id = auth.uid() and m.tenant_id = public.auth_tenant_id()),
               (select p.role from public.profiles p where p.id = auth.uid()))
  end $$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() = 'admin' and exists (select 1 from public.profiles where id = auth.uid() and status = 'Active') $$;
create or replace function public.is_staff() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation','management') $$;
create or replace function public.is_staff_writer() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation') $$;

create or replace function public.access_new(p_ten uuid, p_user uuid, p_role text, p_key text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare v_req text;
begin
  if p_role is null or p_role in ('customer', 'agent') then return false; end if;
  select requires into v_req from public.access_catalogue where key = p_key;
  if not found then return false; end if;
  if p_role = 'admin' then return true; end if;
  if not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = p_key) then return false; end if;
  if v_req is not null and not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = v_req) then return false; end if;
  return true;
end $$;
create or replace function public.can(p_key text) returns boolean language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return false; end if;
  return public.access_new(public.auth_tenant_id(), auth.uid(), public.auth_role(), p_key);
end $$;
create or replace function public.ff_rules_tenant(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as
$$ select coalesce((select t.ff_rks_rules from public.tenants t where t.id = p_tenant), false) or public.is_rks_tenant(p_tenant) $$;
create or replace function public.ticks_tenant(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as
$$ select coalesce((select t.ticks_on from public.tenants t where t.id = p_tenant), false) or public.ff_rules_tenant(p_tenant) $$;
create or replace function public.acc_gate(p_key text, p_legacy boolean) returns boolean language sql stable security definer set search_path to 'public' as
$$ select case when public.ticks_tenant(public.auth_tenant_id()) then public.can(p_key) else coalesce(p_legacy, false) end $$;

create or replace function public.can_read_nvocc() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('kbookings.nvocc_list.view') or public.can('kb.shipment.view') or public.can('kb.overview.view') $$;
create or replace function public.can_write_nvocc() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('kb.shipment.use') or public.can('kbookings.nvocc_new.use') or public.can('kb.overview.use') $$;
create or replace function public.can_write_documents() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('kb.documents.use') or public.can('kf.documents.use') or public.can('rb.documents.use') $$;

create or replace function public.fy_code(at timestamptz default now()) returns text language sql immutable set search_path to 'public', 'pg_temp' as $$
  select case when extract(month from at) >= 4 then to_char(at, 'YY') || to_char(at + interval '1 year', 'YY')
              else to_char(at - interval '1 year', 'YY') || to_char(at, 'YY') end $$;
create or replace function public.next_document_number(p_series text, p_fy_code text default null) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_fy text := case when p_series = 'erp_invoice' then 'ALL' else coalesce(p_fy_code, public.fy_code()) end; v_next int;
begin
  if public.auth_tenant_id() is null then raise exception 'no tenant in session'; end if;
  insert into public.document_sequences (tenant_id, series, fy_code, last_value) values (public.auth_tenant_id(), p_series, v_fy, 1)
  on conflict (tenant_id, series, fy_code) do update set last_value = public.document_sequences.last_value + 1
  returning last_value into v_next;
  return v_next;
end $$;
create or replace function public.iso6346_valid(p_no text) returns boolean language plpgsql immutable set search_path to 'public', 'pg_temp' as $$
declare s text := upper(regexp_replace(coalesce(p_no, ''), '[^A-Za-z0-9]', '', 'g'));
        v int[] := array[10,12,13,14,15,16,17,18,19,20,21,23,24,25,26,27,28,29,30,31,32,34,35,36,37,38];
        total int := 0; i int; ch text; val int;
begin
  if s !~ '^[A-Z]{4}[0-9]{7}$' then return false; end if;
  for i in 1..10 loop
    ch := substr(s, i, 1);
    val := case when ch ~ '[A-Z]' then v[ascii(ch) - 64] else ch::int end;
    total := total + val * (2 ^ (i - 1))::int;
  end loop;
  return (total % 11) % 10 = substr(s, 11, 1)::int;
end $$;

create or replace function public.portal_kind() returns text language sql stable security definer set search_path to 'public' as
$$ select pa.kind from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id() $$;
create or replace function public.portal_party_id() returns uuid language sql stable security definer set search_path to 'public' as
$$ select pa.party_id from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id() $$;
create or replace function public.portal_agent_id() returns uuid language sql stable security definer set search_path to 'public' as
$$ select pa.agent_id from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id() $$;
create or replace function public.portal_can_see_booking(b_id uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.bookings b where b.id = b_id and b.tenant_id = public.auth_tenant_id()
    and ((public.portal_kind() = 'customer' and b.booking_party_id = public.portal_party_id()::text)
      or (public.portal_kind() = 'agent' and (b.pod_agent_id = public.portal_agent_id()
          or exists (select 1 from public.booking_requests r where r.booking_id = b.id and r.agent_id = public.portal_agent_id()))))) $$;

-- Supabase grants table rights to authenticated and relies on RLS; copy that.
grant select, insert, update, delete on all tables in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;

-- live RLS on the existing tables the tests read through
alter table public.containers enable row level security;
create policy "staff read containers" on public.containers for select using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
alter table public.bookings enable row level security;
create policy "read bookings" on public.bookings for select using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()));
create policy "portal reads bookings" on public.bookings for select using (public.portal_can_see_booking(id));
alter table public.soa_lines enable row level security;
create policy "soa admin read" on public.soa_lines for select using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')));
alter table public.soa_months enable row level security;
create policy "soa admin read" on public.soa_months for select using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')));

-- added for 006/008 tests
create table public.booking_charges (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, booking_id uuid,
  charge_code_id uuid, charge_name text, type text, amount numeric, currency text, vendor_id uuid, item_id uuid);
alter table public.booking_charges enable row level security;
create policy "admin booking charges" on public.booking_charges for all using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
alter table public.soa_agreements enable row level security;
create policy "soa admin read" on public.soa_agreements for select using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')));
alter table public.soa_agreement_rates enable row level security;
create policy "soa admin read" on public.soa_agreement_rates for select using (exists (select 1 from public.soa_agreements a where a.id = agreement_id and a.tenant_id = (select public.auth_tenant_id())) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')));
alter table public.soa_agreement_dd enable row level security;
create policy "soa admin read" on public.soa_agreement_dd for select using (exists (select 1 from public.soa_agreements a where a.id = agreement_id and a.tenant_id = (select public.auth_tenant_id())) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')));
create or replace function public.can_read_mnr() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('mnr.jobs.view') or public.can('mnr.fleet.view') $$;
create or replace function public.can_write_mnr() returns boolean language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('mnr.jobs.use') or public.can('mnr.fleet.use') $$;
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
 ('kbookings.nvocc_list.view','kinetic','Bookings (Kinetic)','NVOCC bookings list: see','view',null,25),
 ('kbookings.nvocc_new.use','kinetic','Bookings (Kinetic)','Create an NVOCC booking: do','use','kbookings.nvocc_list.view',27),
 ('soa.page.view','both','SOA (statements of account)','SOA page (statements, months): see','view',null,212),
 ('mnr.jobs.view','both','M&R','M&R jobs: see','view',null,300),
 ('mnr.jobs.use','both','M&R','M&R jobs: do','use','mnr.jobs.view',301);

-- test users (ids are fixed so the smoke test can switch between them)
insert into public.tenants (id, name, ff_rks_rules, ticks_on) values
 ('346b813c-572d-487a-ba55-e800f04753fd','Kinetic Line', true, true),
 ('1aca8f16-a17c-4a99-96a9-a67302d0a430','RKS Global Logistics', true, false);
insert into public.profiles (id, name, email, role, status, tenant_id, active_tenant_id) values
 ('00000000-0000-0000-0000-00000000000a','Admin','a@test','admin','Active','346b813c-572d-487a-ba55-e800f04753fd','346b813c-572d-487a-ba55-e800f04753fd'),
 ('00000000-0000-0000-0000-00000000000b','Ops','o@test','staff','Active','346b813c-572d-487a-ba55-e800f04753fd','346b813c-572d-487a-ba55-e800f04753fd'),
 ('00000000-0000-0000-0000-00000000000c','Accounts','f@test','staff','Active','346b813c-572d-487a-ba55-e800f04753fd','346b813c-572d-487a-ba55-e800f04753fd'),
 ('00000000-0000-0000-0000-00000000000d','Customer','c@test','customer','Active','346b813c-572d-487a-ba55-e800f04753fd',null),
 ('00000000-0000-0000-0000-00000000000e','Agent','g@test','agent','Active','346b813c-572d-487a-ba55-e800f04753fd',null);
insert into public.memberships (user_id, tenant_id, role) values
 ('00000000-0000-0000-0000-00000000000a','346b813c-572d-487a-ba55-e800f04753fd','admin'),
 ('00000000-0000-0000-0000-00000000000b','346b813c-572d-487a-ba55-e800f04753fd','staff'),
 ('00000000-0000-0000-0000-00000000000c','346b813c-572d-487a-ba55-e800f04753fd','staff');
