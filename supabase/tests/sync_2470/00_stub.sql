-- Local stub of the live tables and functions the 2470-2479 files touch (columns copied from live 21 Dec). Never run on Supabase.
do $$ begin if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if; if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if; end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function public.default_tenant_id() returns uuid language sql as $$ select '346b813c-572d-487a-ba55-e800f04753fd'::uuid $$;
create or replace function public.auth_tenant_id() returns uuid language sql as $$ select '346b813c-572d-487a-ba55-e800f04753fd'::uuid $$;
create or replace function public.fy_code() returns text language sql as $$ select '2627' $$;

create table public.tenants (id uuid primary key default gen_random_uuid(), name text, created_at timestamp with time zone default now(), ff_rks_rules boolean default false, ticks_on boolean default false, portal_code text, portal_kinds text[] default '{}'::text[]);
create table public.agents (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), code text, name text, country text, status text default 'Inactive', created_at timestamptz default now(), legal_name text, party_id uuid, website text);
create table public.booking_containers (id uuid primary key default gen_random_uuid(), tenant_id uuid default auth_tenant_id(), booking_id uuid, container_id uuid, cro_id uuid, size_group text not null, seal_no text, vgm_kg numeric, vgm_by text, allocated_at timestamp with time zone default now() not null, picked_at timestamp with time zone, released_at timestamp with time zone, release_reason text, created_by uuid, created_at timestamp with time zone default now());
create table public.booking_milestones (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), booking_id uuid, key text, completed_at timestamp with time zone, completed_by text);
create table public.bookings (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), booking_ref text, module text default 'nvocc'::text, direction text, booking_party_id text, booking_party_name text, shipper text, consignee text, notify_party text, vessel_id text, vessel_name text, voyage_no text, pol text, pod text, etd timestamp with time zone, eta timestamp with time zone, container_type text, container_qty integer default 0, container_nos text[] default '{}'::text[] not null, number_of_containers text, cancelled boolean default false not null, workflow_status text default 'Booked'::text, created_at timestamp with time zone default now(), container_details jsonb, shipping_line text, voided boolean default false, hold_reason text, version integer default 1);
create table public.cfs_customers (id uuid primary key default gen_random_uuid(), tenant_id uuid, zoho_id text, name text, legal_name text, gstin text, status text default 'Active'::text);
create table public.cfs_job_orders (id uuid primary key default gen_random_uuid(), tenant_id uuid, jo_no text, partner_code text, customer_id uuid, customer_name text, bl_no text, line text, vessel text, voyage text, eta date, consignee text, shipper text, status text default 'draft'::text, change_reason text, closed boolean default false, cha_id uuid, shipper_id uuid, consignee_id uuid, line_id uuid, vessel_id uuid, voyage_id uuid);
create table public.cfs_lines (id uuid primary key default gen_random_uuid(), tenant_id uuid, name text, active boolean default true, created_at timestamp with time zone default now());
create table public.cfs_parties (id uuid primary key default gen_random_uuid(), tenant_id uuid, kind text, name text, created_at timestamp with time zone default now());
create table public.cfs_vessels (id uuid primary key default gen_random_uuid(), tenant_id uuid, name text, created_at timestamp with time zone default now());
create table public.cfs_voyages (id uuid primary key default gen_random_uuid(), tenant_id uuid, vessel_id uuid, voyage text, eta date, created_at timestamp with time zone default now());
create table public.containers (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), container_no text not null, status text, port text, depot text, size text, container_type text, hire_status text, created_at timestamp with time zone default now(), updated_at timestamp with time zone default now(), fleet_status text, held_from_status text, current_booking_id uuid, current_port text, current_depot_id uuid, current_agent_id uuid, last_event_at timestamp with time zone);
create table public.empty_depots (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), name text, city text, created_at timestamp with time zone default now(), merged_into uuid);
create table public.ff_shipments (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), ref text, customer_id text, customer_name text, workflow_status text, vessel_name text, voyage_no text, etd timestamp with time zone, eta timestamp with time zone, shipper text, consignee text, notify_party text, booking_party_id uuid, shipper_party_id uuid, consignee_party_id uuid, notify_party_id uuid, port_of_loading_id uuid, port_of_loading text, pol_eta timestamp with time zone, pol_etd timestamp with time zone, pod_eta timestamp with time zone, line_id uuid, line_name text, agent_ref uuid, agent_name text, deleted_at timestamp with time zone, lc_closed boolean default false, edit_reason text, vessel_id uuid, voyage_id uuid, master_repick text[] default '{}'::text[], origin_port_id uuid, destination_port_id uuid, package_type text, created_at timestamptz default now());
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), status text default 'Draft'::text, party_id uuid, party_name text, party_gstin text, deleted_at timestamp with time zone);
create table public.lines (id uuid primary key default gen_random_uuid(), tenant_id uuid default auth_tenant_id(), name text, website text, created_at timestamp with time zone default now());
create table public.parties (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), code text, legal_name text not null, display_name text not null, roles text[] default '{}'::text[], status text default 'Active'::text, gstin text, created_at timestamp with time zone default now(), merged_into uuid);
create table public.sea_ports (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), name text, created_at timestamp with time zone default now());
create table public.vessel_voyages (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), vessel_id uuid not null, voyage text, eta date, etd date, created_at timestamp with time zone default now(), pol text, pod text, pol_eta date, pol_etd date, pod_eta date, pending_by uuid, pol_port_id uuid, pod_port_id uuid);
create table public.vessels (id uuid primary key default gen_random_uuid(), tenant_id uuid default default_tenant_id(), name text not null, imo_code text, created_at timestamp with time zone default now(), updated_at timestamp with time zone default now());

insert into public.tenants (id, name, ff_rks_rules) values ('346b813c-572d-487a-ba55-e800f04753fd', 'Kinetic Line', true), ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS Global Logistics', true), ('20a3e5df-6695-4991-9d50-5f7cadbd57f8', 'Fedrex Terminals', false);

-- Existing live functions (copied 21 Dec)
create or replace function public.is_rks_tenant(p_tenant uuid) returns boolean language sql stable as $$ select exists (select 1 from public.tenants t where t.id = p_tenant and t.name ilike 'rks%') $$;
create or replace function public.ff_rules_tenant(p_tenant uuid) returns boolean language sql stable as $$ select coalesce((select t.ff_rks_rules from public.tenants t where t.id = p_tenant), false) or public.is_rks_tenant(p_tenant) $$;
create or replace function public.kl_size_group(p_size text, p_type text) returns text language sql immutable as $$
  select coalesce(substring(coalesce(p_size,'') from '\d+'), '') || case upper(coalesce(p_type,'')) when 'REF' then 'RF' when 'RH' then 'RF' when 'HD' then 'GP' when '' then 'GP' else upper(p_type) end $$;
create or replace function public.iso6346_problem(p_no text) returns text language sql immutable as $$ select case when upper(coalesce(p_no,'')) ~ '^[A-Z]{4}[0-9]{7}$' then null else 'bad format' end $$;
create or replace function public.numbers_in_details(p_details jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(upper(trim(d ->> 'containerNo')) order by ord), '{}'::text[])
    from jsonb_array_elements(coalesce(p_details, '[]'::jsonb)) with ordinality as t(d, ord) where trim(coalesce(d ->> 'containerNo', '')) <> '' $$;
create or replace function public.fold_container_numbers(p_details jsonb, p_nos text[]) returns jsonb language plpgsql immutable as $$
declare v_details jsonb := coalesce(p_details, '[]'::jsonb); v_no text;
begin
  foreach v_no in array coalesce(p_nos, '{}'::text[]) loop
    v_no := upper(trim(v_no)); continue when v_no = '';
    continue when exists (select 1 from jsonb_array_elements(v_details) d where upper(trim(coalesce(d ->> 'containerNo', ''))) = v_no);
    v_details := v_details || jsonb_build_array(jsonb_build_object('containerNo', v_no));
  end loop;
  return v_details;
end $$;
create or replace function public.sync_container_numbers() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.container_details := public.fold_container_numbers(new.container_details, new.container_nos);
  elsif new.container_nos is distinct from old.container_nos and new.container_details is not distinct from old.container_details then
    new.container_details := public.fold_container_numbers(new.container_details, new.container_nos);
  end if;
  new.container_nos := public.numbers_in_details(new.container_details);
  return new;
end $$;
create trigger bookings_sync_container_numbers before insert or update on public.bookings for each row execute function public.sync_container_numbers();

-- route_master_change, reduced to the part that matters here: staff without the master tab are refused unless the apply setting is on.
create or replace function public.route_master_change() returns trigger language plpgsql as $$
begin
  if current_setting('app.master_change_apply', true) = '1' or auth.uid() is null then return case when tg_op = 'DELETE' then old else new end; end if;
  raise exception 'new row violates row-level security policy for table "%"', tg_table_name using errcode = '42501';
end $$;
create trigger aa_route_master_change before insert or update or delete on public.vessels for each row execute function public.route_master_change();
create trigger aa_route_master_change before insert or update or delete on public.vessel_voyages for each row execute function public.route_master_change();

create or replace function public.ff_voyage_fill() returns trigger language plpgsql as $$
declare v public.vessel_voyages%rowtype; v_name text;
begin
  if not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  if new.voyage_id is not null then
    select * into v from public.vessel_voyages where id = new.voyage_id;
    if found then new.vessel_id := v.vessel_id; new.voyage_no := v.voyage; new.pol_eta := v.pol_eta; new.pol_etd := v.pol_etd; new.pod_eta := v.pod_eta; end if;
  end if;
  if new.vessel_id is not null then
    select name into v_name from public.vessels where id = new.vessel_id;
    if v_name is not null then new.vessel_name := v_name; end if;
  end if;
  return new;
end $$;
create trigger ab_ff_voyage_fill before insert or update on public.ff_shipments for each row execute function public.ff_voyage_fill();
-- a guard like the live ones: refuses edits unless key_change is on (tests that the rename sets it)
create or replace function public.guard_ff_test() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and coalesce(current_setting('app.key_change', true), '') <> '1' and new.customer_name is distinct from old.customer_name then
    raise exception 'guard: key change needs the setting'; end if;
  return new;
end $$;
create trigger aa_guard_ff_test before update on public.ff_shipments for each row execute function public.guard_ff_test();
create or replace function public.voyage_dates_to_bookings() returns trigger language plpgsql as $$
begin
  if new.voyage is not distinct from old.voyage and new.pol_eta is not distinct from old.pol_eta and new.pol_etd is not distinct from old.pol_etd
     and new.pod_eta is not distinct from old.pod_eta and new.vessel_id is not distinct from old.vessel_id then return null; end if;
  perform set_config('app.key_change', '1', true); perform set_config('app.lifecycle_apply', '1', true);
  update public.ff_shipments set voyage_id = voyage_id
   where voyage_id = new.id and deleted_at is null and not coalesce(lc_closed, false) and coalesce(workflow_status, '') not in ('Cancelled', 'Closed');
  perform set_config('app.key_change', '', true); perform set_config('app.lifecycle_apply', '', true);
  return null;
end $$;
create trigger zz_voyage_dates_to_bookings after update on public.vessel_voyages for each row execute function public.voyage_dates_to_bookings();

-- live 2-arg legacy mapping before 2471 (so 2471's replacement is tested)
create or replace function public.kl_legacy_status(p_fleet text, p_old text) returns text language sql immutable as $$
  select case p_fleet when 'available' then 'AVAILABLE' when 'empty_out' then 'Pickup by Shipper' when 'full_in' then 'Gate In Full'
    when 'on_vessel' then 'Loaded Full' when 'empty_returned' then 'Gate In Empty' when 'damaged' then 'UNDER REPAIRE' else p_old end $$;
create or replace function public.guard_booking_container_numbers() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger zz_guard_booking_container_numbers before insert or update on public.bookings for each row execute function public.guard_booking_container_numbers();
create or replace function public.agent_party_link() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger agent_party_link_trg before insert on public.agents for each row execute function public.agent_party_link();
-- like assign_party_code
create or replace function public.assign_party_code() returns trigger language plpgsql as $$ begin new.code := coalesce(new.code, 'P' || substr(new.id::text, 1, 6)); return new; end $$;
create trigger a00_assign_party_code before insert on public.parties for each row execute function public.assign_party_code();

-- Key dates and lifecycle ticks (for 2474)
alter table public.ff_shipments add column if not exists booking_type text;
do $$ declare c text; begin
  foreach c in array array['dsr_booking_request_sent','dsr_booking_confirmed','dsr_si_draft','dsr_si_confirmed','dsr_blfinal_confirmed','dsr_on_board','dsr_actual_arrival','dsr_cfs_nomination','dsr_odex','dsr_port_out','dsr_empty_dropoff','dsr_empty_pickup','dsr_bl_draft','dsr_bl_confirm'] loop
    execute format('alter table public.ff_shipments add column if not exists %I date', c); end loop; end $$;
create table if not exists public.lifecycle_steps (id uuid primary key default gen_random_uuid(), tenant_id uuid, direction text, code text, name text);
create table if not exists public.ff_lifecycle_ticks (id uuid primary key default gen_random_uuid(), tenant_id uuid, ff_shipment_id uuid, step_id uuid, done_on date, unticked_at timestamptz, skipped boolean default false);
create or replace function public.ff_keydate_code(p_type text, p_col text) returns text language sql immutable as $$
  select case when p_type = 'Import' then case p_col when 'dsr_on_board' then 'imp_on_board' when 'dsr_actual_arrival' then 'imp_discharged' end
              when p_type = 'Export' then case p_col when 'dsr_on_board' then 'exp_sailed' when 'dsr_bl_confirm' then 'exp_bl_approved' end end $$;
-- a tick guard like guard_key_edit: refuses staff unless lifecycle_apply is on
create or replace function public.guard_tick_test() returns trigger language plpgsql as $$
begin if auth.uid() is not null and coalesce(current_setting('app.lifecycle_apply', true), '') <> '1' and tg_op = 'UPDATE' then raise exception 'guard: tick'; end if; return new; end $$;
create trigger a0_guard_tick_test before update on public.ff_lifecycle_ticks for each row execute function public.guard_tick_test();
