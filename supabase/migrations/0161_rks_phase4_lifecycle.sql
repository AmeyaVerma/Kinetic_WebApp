-- RKS Phase 4: the lifecycle (Import and Export) is filled ONLY by ticked, dated activities.
-- Before: a booking's progress came from `stage`, which started at "Carrier & Pickup" and was advanced by workflow buttons
-- (pickup, document release, departure, POD, financial close), so it moved with nobody ticking an activity.
-- Now: RKS shows lc_* columns that only tick_ff_step / untick_ff_step (and a step-list change) can write. The old `stage` is left
-- untouched for the freight workflow panels and for Kinetic; it is no longer what RKS shows as the lifecycle.
--  A. Step lists per company and direction (Admin edits them; seeded for RKS).
--  B. Ticks (one row per tick, kept as history when unticked), audited.
--  C. Recompute, tick and untick functions, with the date, role and "Closed" rules.
--  D. Lifecycle columns on ff_shipments, protected from direct writes; existing bookings start at 0%.
--  E. The Tracker shows the lifecycle stage and last activity for RKS.
--  F. Quotation conversion keeps working (a converted booking is a draft that still needs Import/Export and cargo).

------------------------------------------------------------ A. Step lists
create table if not exists public.lifecycle_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  direction text not null check (direction in ('Import','Export')),
  seq integer not null,
  name text not null,
  active boolean not null default true,
  is_closing boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists lifecycle_steps_list_idx on public.lifecycle_steps (tenant_id, direction, seq);
alter table public.lifecycle_steps enable row level security;
drop policy if exists "read lifecycle steps" on public.lifecycle_steps;
create policy "read lifecycle steps" on public.lifecycle_steps for select using (tenant_id = public.auth_tenant_id() and (select public.is_member_of_any()));
drop policy if exists "write lifecycle steps" on public.lifecycle_steps;
create policy "write lifecycle steps" on public.lifecycle_steps for all
  using (tenant_id = public.auth_tenant_id() and (select public.can_write_masters()))
  with check (tenant_id = public.auth_tenant_id() and (select public.can_write_masters()));

insert into public.lifecycle_steps (tenant_id, direction, seq, name, is_closing)
select t.id, s.direction, s.seq, s.name, s.name = 'Closed'
  from public.tenants t
  cross join (values
    ('Export',1,'Booking confirmed'),('Export',2,'Empty container picked up'),('Export',3,'Stuffing done'),('Export',4,'Shipping bill filed'),
    ('Export',5,'VGM submitted'),('Export',6,'SI submitted'),('Export',7,'Gate-in at port'),('Export',8,'BL draft approved'),
    ('Export',9,'Sailed (on board)'),('Export',10,'BL released'),('Export',11,'Arrived at destination'),('Export',12,'Delivered'),('Export',13,'Closed'),
    ('Import',1,'Pre-alert received'),('Import',2,'Vessel sailed from origin'),('Import',3,'IGM filed'),('Import',4,'Arrived at POD'),
    ('Import',5,'CAN sent'),('Import',6,'DO issued'),('Import',7,'Bill of entry filed'),('Import',8,'Customs cleared'),
    ('Import',9,'Delivered'),('Import',10,'Empty returned'),('Import',11,'Closed')
  ) as s(direction, seq, name)
 where t.name ilike 'rks%'
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = t.id and x.direction = s.direction);

------------------------------------------------------------ B. Ticks
create table if not exists public.ff_lifecycle_ticks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  step_id uuid not null references public.lifecycle_steps(id),
  step_name text not null,
  direction text not null,
  done_on date not null,
  note text,
  ticked_by uuid,
  ticked_by_name text,
  ticked_at timestamptz not null default now(),
  unticked_at timestamptz,
  unticked_by uuid,
  unticked_by_name text,
  untick_reason text
);
create unique index if not exists ff_lifecycle_ticks_active_uq on public.ff_lifecycle_ticks (ff_shipment_id, step_id) where unticked_at is null;
create index if not exists ff_lifecycle_ticks_ship_idx on public.ff_lifecycle_ticks (ff_shipment_id);
alter table public.ff_lifecycle_ticks enable row level security;
-- Read only. There is deliberately no insert/update/delete rule: ticks are written by the functions below and nowhere else.
drop policy if exists "read lifecycle ticks" on public.ff_lifecycle_ticks;
create policy "read lifecycle ticks" on public.ff_lifecycle_ticks for select using (tenant_id = public.auth_tenant_id() and (select public.can_read_ff()));
drop trigger if exists ff_lifecycle_ticks_audit on public.ff_lifecycle_ticks;
create trigger ff_lifecycle_ticks_audit after insert or update on public.ff_lifecycle_ticks for each row execute function public.audit_row_change();

------------------------------------------------------------ D. Lifecycle columns on the booking
alter table public.ff_shipments
  add column if not exists lc_stage text,
  add column if not exists lc_done integer not null default 0,
  add column if not exists lc_total integer not null default 0,
  add column if not exists lc_closed boolean not null default false,
  add column if not exists lc_last_step text,
  add column if not exists lc_last_date date,
  add column if not exists lc_last_at timestamptz,
  add column if not exists lc_last_by text;

------------------------------------------------------------ C. Functions
create or replace function public.ff_recompute_lifecycle(p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_total int; v_done int; v_last record; v_closed boolean;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found then return; end if;
  perform set_config('app.lifecycle_apply', '1', true);
  if s.booking_type is null then
    update public.ff_shipments set lc_stage = 'Not started', lc_done = 0, lc_total = 0, lc_closed = false,
           lc_last_step = null, lc_last_date = null, lc_last_at = null, lc_last_by = null where id = p_ff;
  else
    select count(*) into v_total from public.lifecycle_steps st
     where st.tenant_id = s.tenant_id and st.direction = s.booking_type and st.active;
    -- ticks on a step that was switched off are kept, but only active steps count towards progress
    select count(*) into v_done from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and st.direction = s.booking_type and st.active;
    select st.name, st.seq, st.is_closing, t.done_on, t.ticked_at, t.ticked_by_name into v_last
      from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and st.direction = s.booking_type
     order by st.seq desc limit 1;
    select exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
                    where t.ff_shipment_id = p_ff and t.unticked_at is null and st.direction = s.booking_type and st.is_closing) into v_closed;
    update public.ff_shipments set lc_stage = coalesce(v_last.name, 'Not started'), lc_done = v_done, lc_total = v_total, lc_closed = v_closed,
           lc_last_step = v_last.name, lc_last_date = v_last.done_on, lc_last_at = v_last.ticked_at, lc_last_by = v_last.ticked_by_name
     where id = p_ff;
  end if;
  perform set_config('app.lifecycle_apply', '', true);
end $$;
revoke all on function public.ff_recompute_lifecycle(uuid) from public, anon, authenticated;

create or replace function public.tick_ff_step(p_ff uuid, p_step uuid, p_date date, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_me text;
        v_today date := (now() at time zone 'Asia/Kolkata')::date; v_date date; v_booked date; v_open int;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then
    raise exception 'Only Operations, Documentation and Admin can tick a lifecycle step.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.booking_type is null then raise exception 'Choose Import or Export on the booking first.' using errcode = 'restrict_violation'; end if;
  select * into st from public.lifecycle_steps where id = p_step and tenant_id = s.tenant_id and direction = s.booking_type and active;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and unticked_at is null) then
    raise exception 'That step is already ticked.' using errcode = 'restrict_violation';
  end if;
  v_date := coalesce(p_date, v_today);
  v_booked := (s.created_at at time zone 'Asia/Kolkata')::date;
  if v_date > v_today then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  if v_date < v_booked then raise exception 'The date cannot be before the booking date (%).', to_char(v_booked, 'DD-Mon-YYYY') using errcode = 'check_violation'; end if;
  if st.is_closing then
    select count(*) into v_open from public.lifecycle_steps x
     where x.tenant_id = s.tenant_id and x.direction = s.booking_type and x.active and not x.is_closing
       and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = x.id and t.unticked_at is null);
    if v_open > 0 then raise exception 'Closed can be ticked only when every other step is done (% still open).', v_open using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, ticked_by, ticked_by_name)
  values (s.tenant_id, p_ff, p_step, st.name, s.booking_type, v_date, nullif(trim(coalesce(p_note, '')), ''), auth.uid(), coalesce(v_me, 'Staff'));
  perform public.ff_recompute_lifecycle(p_ff);
end $$;
revoke all on function public.tick_ff_step(uuid, uuid, date, text) from public, anon;
grant execute on function public.tick_ff_step(uuid, uuid, date, text) to authenticated;

create or replace function public.untick_ff_step(p_tick uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t public.ff_lifecycle_ticks%rowtype; v_me text; v_closing boolean;
begin
  if public.auth_role() not in ('admin', 'documentation') then
    raise exception 'Only Documentation and Admin can untick a lifecycle step.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to untick a step.' using errcode = 'restrict_violation'; end if;
  select * into t from public.ff_lifecycle_ticks where id = p_tick and tenant_id = public.auth_tenant_id() and unticked_at is null;
  if not found then raise exception 'That tick does not exist or was already removed.' using errcode = 'no_data_found'; end if;
  select is_closing into v_closing from public.lifecycle_steps where id = t.step_id;
  if not coalesce(v_closing, false) and exists (
       select 1 from public.ff_lifecycle_ticks c join public.lifecycle_steps cs on cs.id = c.step_id
        where c.ff_shipment_id = t.ff_shipment_id and c.unticked_at is null and cs.is_closing) then
    raise exception 'Untick Closed first.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Staff'), untick_reason = trim(p_reason) where id = p_tick;
  perform public.ff_recompute_lifecycle(t.ff_shipment_id);
end $$;
revoke all on function public.untick_ff_step(uuid, text) from public, anon;
grant execute on function public.untick_ff_step(uuid, text) to authenticated;

-- Switching Import/Export recounts the booking (ticks of the other list stay as history and no longer count).
create or replace function public.ff_booking_type_changed() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.ff_recompute_lifecycle(new.id);
  return null;
end $$;
drop trigger if exists zz_ff_booking_type_changed on public.ff_shipments;
create trigger zz_ff_booking_type_changed after update of booking_type on public.ff_shipments for each row execute function public.ff_booking_type_changed();

-- A change to the step lists (rename, reorder, add, switch off) recounts the bookings of that list.
create or replace function public.lifecycle_steps_changed() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; v_tenant uuid := coalesce(new.tenant_id, old.tenant_id); v_dir text := coalesce(new.direction, old.direction);
begin
  for r in select id from public.ff_shipments where tenant_id = v_tenant and booking_type = v_dir and deleted_at is null loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
  return null;
end $$;
drop trigger if exists zz_lifecycle_steps_changed on public.lifecycle_steps;
create trigger zz_lifecycle_steps_changed after insert or update or delete on public.lifecycle_steps for each row execute function public.lifecycle_steps_changed();
-- Step-list changes by a non-Admin wait for approval, like other masters.
drop trigger if exists aa_route_master_change on public.lifecycle_steps;
create trigger aa_route_master_change before insert or update or delete on public.lifecycle_steps for each row execute function public.route_master_change();

------------------------------------------------------------ D (cont). The lifecycle columns are written by the functions only
create or replace function public.guard_ff_lifecycle_cols() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or coalesce(current_setting('app.lifecycle_apply', true), '') = '1' then return new; end if;
  if (new.lc_stage, new.lc_done, new.lc_total, new.lc_closed, new.lc_last_step, new.lc_last_date, new.lc_last_at, new.lc_last_by)
     is distinct from (old.lc_stage, old.lc_done, old.lc_total, old.lc_closed, old.lc_last_step, old.lc_last_date, old.lc_last_at, old.lc_last_by) then
    raise exception 'The lifecycle changes only when a step is ticked.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_lifecycle_cols on public.ff_shipments;
create trigger aa_guard_ff_lifecycle_cols before update on public.ff_shipments for each row execute function public.guard_ff_lifecycle_cols();

-- A new RKS booking starts "Not started" at 0%.
create or replace function public.ff_lifecycle_defaults() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.lc_stage is null and exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then
    new.lc_stage := 'Not started'; new.lc_done := 0; new.lc_total := 0; new.lc_closed := false;
  end if;
  return new;
end $$;
drop trigger if exists aa_ff_lifecycle_defaults on public.ff_shipments;
create trigger aa_ff_lifecycle_defaults before insert on public.ff_shipments for each row execute function public.ff_lifecycle_defaults();

-- Existing dummy RKS bookings: 0%, "Not started", no invented dates, nothing deleted.
do $$
declare r record;
begin
  for r in select f.id from public.ff_shipments f join public.tenants t on t.id = f.tenant_id where t.name ilike 'rks%' loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
end $$;

------------------------------------------------------------ F. Quotation conversion keeps working
create or replace function public.guard_ff_new_booking() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_rks boolean;
begin
  if auth.uid() is null then return new; end if;
  if coalesce(current_setting('app.allow_incomplete_booking', true), '') = '1' then return new; end if;
  if not (public.can_write_ff() or public.auth_role() = 'documentation') then return new; end if;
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

create or replace function public.convert_quotation(p_id uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare q public.quotations%rowtype; v_fy text := public.fy_code(); v_ref text; v_ff uuid; v_sell numeric; n int;
begin
  if not public.can_write_ff() then raise exception 'You cannot convert a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Accepted' then raise exception 'Only an accepted quotation can be converted.' using errcode = 'restrict_violation'; end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := 'RKSF' || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where ref = v_ref);
  end loop;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0) into v_sell from public.quotation_lines where quotation_id = q.id;
  -- a converted booking is a draft: Import/Export and the cargo are completed on the booking, so the new-booking rule is skipped here
  perform set_config('app.allow_incomplete_booking', '1', true);
  insert into public.ff_shipments (tenant_id, ref, mode, customer_id, customer_name, booking_party_id, origin, destination, incoterm, commodity, stage, sell_amount)
  values (q.tenant_id, v_ref, q.mode, q.customer_id::text, q.customer_name, q.customer_id, coalesce(q.origin, ''), coalesce(q.destination, ''), coalesce(q.incoterm, 'FOB'), q.commodity, 'Booking', v_sell)
  returning id into v_ff;
  perform set_config('app.allow_incomplete_booking', '', true);
  insert into public.ff_vendor_lines (tenant_id, ff_shipment_id, role, vendor_name, buy_amount)
  select q.tenant_id, v_ff, l.vendor_role, l.vendor_name, l.amount from public.quotation_lines l where l.quotation_id = q.id and l.kind = 'cost';
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Converted', converted_ff = v_ff where id = q.id;
  perform set_config('app.quotation_apply', '', true);
  return v_ref;
end $$;

------------------------------------------------------------ master-change approvals know the step lists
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
                   'sea_ports','air_ports','icds','vessels','agents','lines','package_types','container_types','currencies','lifecycle_steps') then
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

------------------------------------------------------------ E. The Tracker shows the RKS lifecycle stage and last activity
create or replace view public.tracker_view with (security_invoker = true) as
 SELECT b.tenant_id,
    'booking'::text AS kind,
    b.id,
    b.booking_ref AS ref,
    b.booking_party_name AS customer,
    b.direction AS mode_or_direction,
    b.pol,
    b.pod,
    NULLIF(concat_ws(' '::text, b.vessel_name, b.voyage_no), ''::text) AS carrier,
    NULLIF(array_to_string(b.container_nos, ', '::text), ''::text) AS cargo_ref,
    b.etd,
    b.eta,
    booking_stage(b.id, b.direction, b.cancelled, b.voided) AS stage,
    booking_next_action(b.id, b.direction, b.cancelled, b.voided) AS next_action,
    la.changed_at AS last_update_at,
    la.actor_name AS last_update_by,
    COALESCE(b.cancelled, false) AS cancelled,
    COALESCE(b.voided, false) AS voided,
    ((NOT COALESCE(b.cancelled, false)) AND (NOT COALESCE(b.voided, false)) AND (EXISTS ( SELECT 1
           FROM unnest(ARRAY[b.planned_si_cutoff, b.planned_vgm_cutoff, b.planned_cy_cutoff]) c(c)
          WHERE ((c.c IS NOT NULL) AND (c.c >= now()) AND (c.c <= (now() + '3 days'::interval)))))) AS flag_cutoff,
    ((b.direction = 'Import'::text) AND (NOT COALESCE(b.cancelled, false)) AND (NOT COALESCE(b.voided, false)) AND (b.free_days_dest IS NOT NULL) AND ((COALESCE(b.arrival_date, (b.eta)::date) + b.free_days_dest) >= CURRENT_DATE) AND ((COALESCE(b.arrival_date, (b.eta)::date) + b.free_days_dest) <= (CURRENT_DATE + 3))) AS flag_free_days,
    COALESCE((b.workflow_status = 'Hold'::text), false) AS flag_credit_hold,
    lower(concat_ws(' '::text, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.vessel_name, b.voyage_no, b.hbl_no, b.mbl_no, array_to_string(b.container_nos, ' '::text), ( SELECT string_agg(((x.bl_number || ' '::text) || COALESCE(x.mbl_number, ''::text)), ' '::text) AS string_agg
           FROM bls x
          WHERE (x.booking_id = b.id)))) AS search_text,
    b.created_at,
    b.is_test,
    b.sales_owner_id,
    ( SELECT p.name
           FROM profiles p
          WHERE (p.id = b.sales_owner_id)) AS sales_owner_name,
    false AS flag_vendor_bill
   FROM (bookings b
     LEFT JOIN LATERAL last_update_of(b.id) la(changed_at, actor_name) ON (true))
  WHERE is_staff()
UNION ALL
 SELECT f.tenant_id,
    'ff'::text AS kind,
    f.id,
    f.ref,
    f.customer_name AS customer,
    f.mode AS mode_or_direction,
    COALESCE(f.port_of_loading, f.origin) AS pol,
    f.destination AS pod,
    NULLIF(COALESCE(f.line_name, f.carrier_name, concat_ws(' '::text, f.airline, f.flight_no)), ''::text) AS carrier,
    NULLIF(COALESCE(f.awb_no, f.lr_number, f.number_of_containers), ''::text) AS cargo_ref,
    COALESCE(f.pol_etd, f.etd) AS etd,
    COALESCE(f.pod_eta, f.eta) AS eta,
        CASE
            WHEN (f.workflow_status = 'Cancelled'::text) THEN 'Cancelled'::text
            WHEN (f.lc_stage IS NOT NULL) THEN f.lc_stage
            ELSE f.stage
        END AS stage,
        CASE
            WHEN ((f.workflow_status = 'Cancelled'::text) OR (f.stage = 'Closed'::text) OR f.lc_closed) THEN NULL::text
            WHEN (f.lc_stage IS NOT NULL) THEN ( SELECT s.name
               FROM lifecycle_steps s
              WHERE ((s.tenant_id = f.tenant_id) AND (s.direction = f.booking_type) AND s.active AND (NOT (EXISTS ( SELECT 1
                       FROM ff_lifecycle_ticks t
                      WHERE ((t.ff_shipment_id = f.id) AND (t.step_id = s.id) AND (t.unticked_at IS NULL))))))
              ORDER BY s.seq
             LIMIT 1)
            ELSE ( SELECT s.name
               FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s(ord, name)
              WHERE (s.ord = ( SELECT (s2.ord + 1)
                       FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s2(ord, name)
                      WHERE (s2.name = f.stage))))
        END AS next_action,
    COALESCE(f.lc_last_at, la.changed_at) AS last_update_at,
    COALESCE(f.lc_last_by, la.actor_name) AS last_update_by,
    COALESCE((f.workflow_status = 'Cancelled'::text), false) AS cancelled,
    false AS voided,
    false AS flag_cutoff,
    false AS flag_free_days,
    COALESCE(f.credit_hold, false) AS flag_credit_hold,
    lower(concat_ws(' '::text, f.ref, f.customer_name, f.origin, f.port_of_loading, f.destination, f.carrier_name, f.line_name, f.mbl_no, f.awb_no, f.lr_number, f.vessel_name, f.voyage_no)) AS search_text,
    f.created_at,
    f.is_test,
    f.sales_owner_id,
    ( SELECT p.name
           FROM profiles p
          WHERE (p.id = f.sales_owner_id)) AS sales_owner_name,
    (EXISTS ( SELECT 1
           FROM vendor_bills vb
          WHERE ((vb.ff_shipment_id = f.id) AND (vb.status = 'Variance'::text)))) AS flag_vendor_bill
   FROM (ff_shipments f
     LEFT JOIN LATERAL last_update_of(f.id) la(changed_at, actor_name) ON (true))
  WHERE is_staff();
