-- RKS Phase 3 (Bookings). One migration for the phase. RKS only in behaviour; Kinetic's NVOCC tables are not touched.
--  A. Lines master (per company), seeded for both companies.
--  B. Agents become per company: a company reads only its own agents; RKS is seeded with five names marked Needs review.
--  C. New booking columns on ff_shipments (Import/Export, Port of Loading, POL/POD dates, line and its booking number,
--     agent and contact, HBL/MBL freight terms, soft delete) and the migration of the existing dummy bookings. Nothing is deleted.
--  D. Rates: sell-only charge lines per booking.
--  E. A new RKS booking needs Import/Export and cargo (server side).
--  F. Edit permission: booking details can be changed only by Admin and Documentation (server side).
--  G. Delete a booking: Admin only, soft, reason required, refused with a Tax Invoice; deleted bookings leave every list.
--  H. The master-change approval rule now covers ports, vessels, agents, lines, package types, container types, currencies,
--     so "Add to master" from a booking by a non-Admin becomes a pending approval.

------------------------------------------------------------ A. Lines master
create table if not exists public.lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  name text not null,
  code text,
  website text,
  active boolean not null default true,
  review_status text not null default 'Ready',
  created_at timestamptz not null default now()
);
create unique index if not exists lines_tenant_name_uq on public.lines (tenant_id, lower(name));
alter table public.lines enable row level security;
drop policy if exists "read lines" on public.lines;
create policy "read lines" on public.lines for select using (tenant_id = public.auth_tenant_id() and (select public.is_member_of_any()));
drop policy if exists "write lines" on public.lines;
create policy "write lines" on public.lines for all using (tenant_id = public.auth_tenant_id() and (select public.can_write_masters()))
  with check (tenant_id = public.auth_tenant_id() and (select public.can_write_masters()));

insert into public.lines (tenant_id, name, code)
select t.id, l.name, l.code
  from public.tenants t
  cross join (values
    ('MSC','MSC'),('Maersk','MAEU'),('CMA CGM','CMDU'),('Hapag-Lloyd','HLCU'),('Evergreen','EGLV'),('ONE','ONEY'),('COSCO','COSU'),
    ('OOCL','OOLU'),('Yang Ming','YMLU'),('HMM','HDMU'),('ZIM','ZIMU'),('PIL','PCIU'),('Wan Hai','WHLC'),
    ('Emirates Shipping Line','ESPU'),('X-Press Feeders','XPRS'),('Unifeeder','UNFD'),('RCL','RCLU'),('KMTC','KMTU'),
    ('SM Line','SMLM'),('TS Lines','TSLU')
  ) as l(name, code)
on conflict do nothing;

------------------------------------------------------------ B. Agents per company
drop policy if exists "shared master readable" on public.agents;
create policy "read agents own company" on public.agents for select
  using (tenant_id = public.auth_tenant_id() and (select public.is_member_of_any()));
-- children have no company column of their own: they follow their agent
drop policy if exists "read agent branches" on public.agent_branches;
create policy "read agent branches" on public.agent_branches for select
  using (exists (select 1 from public.agents a where a.id = agent_id and a.tenant_id = public.auth_tenant_id()));
drop policy if exists "read agent contacts" on public.agent_contacts;
create policy "read agent contacts" on public.agent_contacts for select
  using (exists (select 1 from public.agents a where a.id = agent_id and a.tenant_id = public.auth_tenant_id()));
drop policy if exists "read agent documents" on public.agent_documents;
create policy "read agent documents" on public.agent_documents for select
  using (exists (select 1 from public.agents a where a.id = agent_id and a.tenant_id = public.auth_tenant_id()));

insert into public.agents (tenant_id, name, review_status, review_note, created_by)
select t.id, n.name, 'Needs review', 'Name only; details to be added by staff', 'RKS Phase 3 seed'
  from public.tenants t
  cross join (values ('GNW'),('VGL'),('Gemline'),('Arkas'),('Tirrena')) as n(name)
 where t.name ilike 'rks%'
   and not exists (select 1 from public.agents a where a.tenant_id = t.id and lower(a.name) = lower(n.name));

------------------------------------------------------------ C. New booking columns
alter table public.ff_shipments
  add column if not exists booking_type text,
  add column if not exists port_of_loading_id uuid,
  add column if not exists port_of_loading text,
  add column if not exists pol_eta timestamptz,
  add column if not exists pol_etd timestamptz,
  add column if not exists pod_eta timestamptz,
  add column if not exists line_id uuid references public.lines(id),
  add column if not exists line_name text,
  add column if not exists line_booking_no text,
  add column if not exists agent_ref uuid references public.agents(id),
  add column if not exists agent_name text,
  add column if not exists agent_contact text,
  add column if not exists hbl_freight_terms text,
  add column if not exists mbl_freight_terms text,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add column if not exists deleted_reason text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ff_shipments_booking_type_chk') then
    alter table public.ff_shipments add constraint ff_shipments_booking_type_chk check (booking_type is null or booking_type in ('Import','Export'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ff_shipments_terms_chk') then
    alter table public.ff_shipments add constraint ff_shipments_terms_chk
      check ((hbl_freight_terms is null or hbl_freight_terms in ('Prepaid','Collect')) and (mbl_freight_terms is null or mbl_freight_terms in ('Prepaid','Collect')));
  end if;
end $$;

-- Existing dummy bookings are migrated, never deleted: origin becomes Port of Receipt AND Port of Loading, destination stays
-- Port of Destination, the old ETD/ETA become POL ETD / POD ETA, the carrier becomes the line, freight terms go to HBL terms.
update public.ff_shipments set
  port_of_loading_id = coalesce(port_of_loading_id, origin_port_id),
  port_of_loading    = coalesce(port_of_loading, origin),
  pol_etd            = coalesce(pol_etd, etd),
  pod_eta            = coalesce(pod_eta, eta),
  line_name          = coalesce(line_name, nullif(carrier_name, '')),
  line_booking_no    = coalesce(line_booking_no, nullif(carrier_booking_ref, '')),
  hbl_freight_terms  = coalesce(hbl_freight_terms, case when freight_terms in ('Prepaid','Collect') then freight_terms end),
  agent_name         = coalesce(agent_name, nullif(destination_agent_name, ''))
where deleted_at is null;

------------------------------------------------------------ D. Rates (sell only: there is no buy column)
create table if not exists public.ff_rate_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  item_id uuid,
  item_name text not null,
  sac_hsn text,
  quantity numeric not null default 1 check (quantity > 0),
  unit text not null default 'NOS',
  currency text not null check (currency in ('INR','USD')),
  sell_rate numeric not null check (sell_rate >= 0),
  amount numeric generated always as (round(quantity * sell_rate, 2)) stored,
  created_at timestamptz not null default now()
);
create index if not exists ff_rate_lines_shipment_idx on public.ff_rate_lines (ff_shipment_id);
alter table public.ff_rate_lines enable row level security;
drop policy if exists "read ff rate lines" on public.ff_rate_lines;
create policy "read ff rate lines" on public.ff_rate_lines for select using (tenant_id = public.auth_tenant_id() and (select public.can_read_ff()));
drop policy if exists "write ff rate lines" on public.ff_rate_lines;
create policy "write ff rate lines" on public.ff_rate_lines for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','ops','sales','documentation'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','ops','sales','documentation'));

------------------------------------------------------------ E. A new RKS booking needs Import/Export and cargo
create or replace function public.guard_ff_new_booking() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_rks boolean;
begin
  if auth.uid() is null then return new; end if;
  select exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') into v_rks;
  if not v_rks then return new; end if;
  if new.booking_type is null then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
  if not new.is_consol_parent and (
       coalesce(trim(new.commodity), '') = '' or coalesce(trim(new.packages), '') = ''
       or coalesce(trim(new.package_type), '') = '' or coalesce(trim(new.gross_weight_kg), '') = '') then
    raise exception 'Cargo is required: commodity, packages, package type and gross weight.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_new_booking on public.ff_shipments;
create trigger aa_guard_ff_new_booking before insert on public.ff_shipments for each row execute function public.guard_ff_new_booking();

------------------------------------------------------------ F. Edit permission (Admin and Documentation)
-- The booking's own details can be changed only by Admin and Documentation. Lifecycle, flags and money columns are not in this
-- list, so operations keep working the shipment; creating a booking is not an edit.
create or replace function public.guard_ff_booking_edit() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare o jsonb; n jsonb;
begin
  if auth.uid() is null or public.auth_role() in ('admin','documentation') then return new; end if;
  o := jsonb_build_object('customer_id',old.customer_id,'customer_name',old.customer_name,'booking_party_id',old.booking_party_id,
    'shipper',old.shipper,'shipper_party_id',old.shipper_party_id,'consignee',old.consignee,'consignee_party_id',old.consignee_party_id,
    'notify_party',old.notify_party,'notify_party_id',old.notify_party_id,'origin',old.origin,'origin_port_id',old.origin_port_id,
    'port_of_loading',old.port_of_loading,'port_of_loading_id',old.port_of_loading_id,'destination',old.destination,'destination_port_id',old.destination_port_id,
    'incoterm',old.incoterm,'booking_type',old.booking_type,'commodity',old.commodity,'hs_code',old.hs_code,'packages',old.packages,'package_type',old.package_type,
    'gross_weight_kg',old.gross_weight_kg,'volume_m3',old.volume_m3,'vessel_name',old.vessel_name,'voyage_no',old.voyage_no,
    'pol_eta',old.pol_eta,'pol_etd',old.pol_etd,'pod_eta',old.pod_eta,'line_id',old.line_id,'line_name',old.line_name,'line_booking_no',old.line_booking_no,
    'agent_ref',old.agent_ref,'agent_name',old.agent_name,'agent_contact',old.agent_contact,'hbl_freight_terms',old.hbl_freight_terms,'mbl_freight_terms',old.mbl_freight_terms,
    'mode',old.mode,'mbl_no',old.mbl_no,'carrier_booking_ref',old.carrier_booking_ref,'surveyor_name',old.surveyor_name,'empty_container_yard_origin',old.empty_container_yard_origin);
  n := jsonb_build_object('customer_id',new.customer_id,'customer_name',new.customer_name,'booking_party_id',new.booking_party_id,
    'shipper',new.shipper,'shipper_party_id',new.shipper_party_id,'consignee',new.consignee,'consignee_party_id',new.consignee_party_id,
    'notify_party',new.notify_party,'notify_party_id',new.notify_party_id,'origin',new.origin,'origin_port_id',new.origin_port_id,
    'port_of_loading',new.port_of_loading,'port_of_loading_id',new.port_of_loading_id,'destination',new.destination,'destination_port_id',new.destination_port_id,
    'incoterm',new.incoterm,'booking_type',new.booking_type,'commodity',new.commodity,'hs_code',new.hs_code,'packages',new.packages,'package_type',new.package_type,
    'gross_weight_kg',new.gross_weight_kg,'volume_m3',new.volume_m3,'vessel_name',new.vessel_name,'voyage_no',new.voyage_no,
    'pol_eta',new.pol_eta,'pol_etd',new.pol_etd,'pod_eta',new.pod_eta,'line_id',new.line_id,'line_name',new.line_name,'line_booking_no',new.line_booking_no,
    'agent_ref',new.agent_ref,'agent_name',new.agent_name,'agent_contact',new.agent_contact,'hbl_freight_terms',new.hbl_freight_terms,'mbl_freight_terms',new.mbl_freight_terms,
    'mode',new.mode,'mbl_no',new.mbl_no,'carrier_booking_ref',new.carrier_booking_ref,'surveyor_name',new.surveyor_name,'empty_container_yard_origin',new.empty_container_yard_origin);
  if o is distinct from n then
    raise exception 'Only Documentation and Admin can edit a booking.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_booking_edit on public.ff_shipments;
create trigger aa_guard_ff_booking_edit before update on public.ff_shipments for each row execute function public.guard_ff_booking_edit();

-- Documentation may write the booking (the trigger above limits it to the booking's own details plus whatever it already could).
create or replace function public.can_write_ff() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin', 'ops', 'sales', 'documentation')
$$;

------------------------------------------------------------ G. Delete a booking (soft)
-- Deleted bookings are hidden from every list, the Tracker, reports and search by the read rules themselves.
drop policy if exists "read ff_shipments" on public.ff_shipments;
create policy "read ff_shipments" on public.ff_shipments for select
  using (tenant_id = public.auth_tenant_id() and public.can_read_ff() and deleted_at is null);
drop policy if exists "write ff_shipments" on public.ff_shipments;
create policy "write ff_shipments" on public.ff_shipments for all
  using (tenant_id = public.auth_tenant_id() and public.can_write_ff() and deleted_at is null)
  with check (tenant_id = public.auth_tenant_id() and public.can_write_ff());

create or replace function public.delete_ff_booking(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can delete a booking.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to delete a booking.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = p_id and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') <> 'Cancelled') then
    raise exception 'This booking has a Tax Invoice. Cancel it with a Credit Note first; a booking with a Tax Invoice cannot be deleted.' using errcode = 'restrict_violation';
  end if;
  -- the update below is picked up by the booking's audit trigger, so the reason and who did it stay in the audit log
  update public.ff_shipments set deleted_at = now(), deleted_by = auth.uid(), deleted_reason = trim(p_reason) where id = p_id;
end $$;
revoke all on function public.delete_ff_booking(uuid, text) from public, anon;
grant execute on function public.delete_ff_booking(uuid, text) to authenticated;

------------------------------------------------------------ H. Master-change approvals cover the masters a booking can add to
do $$
declare t text;
begin
  foreach t in array array['sea_ports','air_ports','icds','vessels','agents','lines','package_types','container_types','currencies'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists aa_route_master_change on public.%I', t);
      execute format('create trigger aa_route_master_change before insert or update or delete on public.%I for each row execute function public.route_master_change()', t);
    end if;
  end loop;
end $$;

create or replace function public.apply_master_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  a public.approvals%rowtype; v_me text; v_tbl text; v_op text; v_new jsonb; v_cols text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_change';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then
    raise exception 'That request does not exist.' using errcode = 'no_data_found';
  end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can approve this.' using errcode = 'insufficient_privilege';
  end if;
  if lower(coalesce(v_me, '')) = lower(a.requested_by) then
    raise exception 'You raised this request; somebody else has to approve it.' using errcode = 'restrict_violation';
  end if;
  v_tbl := a.payload ->> 'table'; v_op := a.payload ->> 'op'; v_new := a.payload -> 'new';
  if v_tbl not in ('empty_depots','cfs','surveyors','chas','vendors',
                   'cfs_branches','cfs_contacts','cfs_documents','empty_depot_branches','empty_depot_contacts','empty_depot_documents',
                   'surveyor_branches','surveyor_contacts','surveyor_documents',
                   'sea_ports','air_ports','icds','vessels','agents','lines','package_types','container_types','currencies') then
    raise exception 'Unknown record type.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.master_change_apply', '1', true);
  if v_op = 'INSERT' then
    execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', v_tbl, v_tbl) using v_new;
  elsif v_op = 'UPDATE' then
    select string_agg(format('%I = r.%I', column_name, column_name), ', ') into v_cols
      from information_schema.columns
     where table_schema = 'public' and table_name = v_tbl and column_name not in ('id', 'tenant_id', 'created_at');
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = ($2)::uuid', v_tbl, v_cols, v_tbl) using v_new, a.entity_id;
  elsif v_op = 'DELETE' then
    execute format('delete from public.%I where id = ($1)::uuid', v_tbl) using a.entity_id;
  end if;
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;
