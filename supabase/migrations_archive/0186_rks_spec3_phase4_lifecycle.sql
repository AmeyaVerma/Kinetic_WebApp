-- 0186 Spec v3 Phase 4: Lifecycle (RKS). Step lists per Import/Export and mode, a typed Date done per step, skip with a reason,
-- Next action from the lowest step not done, the sail / SI / DO gates, free days. Existing bookings keep the list they already have.

------------------------------------------------------------ 1. columns
alter table public.lifecycle_steps add column if not exists mode text check (mode is null or mode in ('Sea FCL', 'Sea LCL', 'Air'));
alter table public.ff_shipments add column if not exists lc_v3 boolean not null default false;  -- true = the spec v3 lists; false = the list the booking already had
alter table public.ff_shipments add column if not exists lc_next text;
alter table public.ff_lifecycle_ticks add column if not exists skipped boolean not null default false;
alter table public.ff_lifecycle_ticks add column if not exists skip_reason text;
alter table public.ff_lifecycle_ticks add column if not exists date_reason text;

-- the switched-off test step is removed from the list (it was never ticked)
delete from public.lifecycle_steps st where st.name like 'ZZTEST step%' and not exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);

------------------------------------------------------------ 2. the lists (A8)
insert into public.lifecycle_steps (tenant_id, direction, mode, seq, name, is_closing)
select t.id, v.direction, v.mode, v.seq, v.name, v.is_closing
  from public.tenants t
  cross join (values
    -- Export, Sea FCL (14)
    ('Export','Sea FCL',1,'Booking confirmed by customer',false),('Export','Sea FCL',2,'Booking placed with line or agent',false),('Export','Sea FCL',3,'Cargo ready and stuffing done',false),
    ('Export','Sea FCL',4,'Empty container picked up',false),('Export','Sea FCL',5,'Shipping bill filed',false),('Export','Sea FCL',6,'Shipping instructions received and HBL draft sent',false),
    ('Export','Sea FCL',7,'Gate-in at port, before the cut-off',false),('Export','Sea FCL',8,'HBL and MBL draft approved',false),('Export','Sea FCL',9,'Sailed on board',false),
    ('Export','Sea FCL',10,'Freight invoice raised, then paid',false),('Export','Sea FCL',11,'HBL and MBL released',false),('Export','Sea FCL',12,'Pre-alert sent to the destination agent',false),
    ('Export','Sea FCL',13,'Arrived and delivered (agent confirms)',false),('Export','Sea FCL',14,'Costing reviewed and job closed',true),
    -- Export, Sea LCL: steps 3 and 4 become the CFS steps, no empty-container steps
    ('Export','Sea LCL',1,'Booking confirmed by customer',false),('Export','Sea LCL',2,'Booking placed with line or agent',false),('Export','Sea LCL',3,'Cargo received at the CFS',false),
    ('Export','Sea LCL',4,'Cargo measured and consolidated',false),('Export','Sea LCL',5,'CFS in-date',false),('Export','Sea LCL',6,'Shipping bill filed',false),
    ('Export','Sea LCL',7,'Shipping instructions received and HBL draft sent',false),('Export','Sea LCL',8,'Gate-in at port, before the cut-off',false),('Export','Sea LCL',9,'HBL and MBL draft approved',false),
    ('Export','Sea LCL',10,'Sailed on board',false),('Export','Sea LCL',11,'Freight invoice raised, then paid',false),('Export','Sea LCL',12,'HBL and MBL released',false),
    ('Export','Sea LCL',13,'Pre-alert sent to the destination agent',false),('Export','Sea LCL',14,'Arrived and delivered (agent confirms)',false),('Export','Sea LCL',15,'Costing reviewed and job closed',true),
    -- Export, Air
    ('Export','Air',1,'Cargo received and weighed',false),('Export','Air',2,'House AWB prepared',false),('Export','Air',3,'Customs clearance',false),('Export','Air',4,'Master AWB handed to the airline',false),
    ('Export','Air',5,'Flight departed',false),('Export','Air',6,'Pre-alert sent',false),('Export','Air',7,'Flight arrived',false),('Export','Air',8,'Costing reviewed and job closed',true),
    -- Import, Sea FCL (14)
    ('Import','Sea FCL',1,'Pre-alert received from the overseas agent',false),('Import','Sea FCL',2,'MBL and HBL checked',false),('Import','Sea FCL',3,'ETA confirmed',false),
    ('Import','Sea FCL',4,'Arrival notice sent',false),('Import','Sea FCL',5,'Freight and local invoice raised',false),('Import','Sea FCL',6,'Job order sent',false),
    ('Import','Sea FCL',7,'Vessel arrived',false),('Import','Sea FCL',8,'Containers discharged',false),('Import','Sea FCL',9,'Invoice paid, or Admin approval for early release',false),
    ('Import','Sea FCL',10,'DO released to the CHA',false),('Import','Sea FCL',11,'DO released to customer',false),('Import','Sea FCL',12,'Containers delivered',false),
    ('Import','Sea FCL',13,'Empty container returned',false),('Import','Sea FCL',14,'Job closed',true),
    -- Import, Sea LCL: steps 12 and 13 change
    ('Import','Sea LCL',1,'Pre-alert received from the overseas agent',false),('Import','Sea LCL',2,'MBL and HBL checked',false),('Import','Sea LCL',3,'ETA confirmed',false),
    ('Import','Sea LCL',4,'Arrival notice sent',false),('Import','Sea LCL',5,'Freight and local invoice raised',false),('Import','Sea LCL',6,'Job order sent',false),
    ('Import','Sea LCL',7,'Vessel arrived',false),('Import','Sea LCL',8,'Containers discharged',false),('Import','Sea LCL',9,'Invoice paid, or Admin approval for early release',false),
    ('Import','Sea LCL',10,'DO released to the CHA',false),('Import','Sea LCL',11,'DO released to customer',false),('Import','Sea LCL',12,'Cargo de-stuffed at the CFS',false),
    ('Import','Sea LCL',13,'Delivered from the CFS',false),('Import','Sea LCL',14,'Job closed',true),
    -- Import, Air
    ('Import','Air',1,'Pre-alert and AWB checked',false),('Import','Air',2,'Flight arrived',false),('Import','Air',3,'Arrival notice sent',false),('Import','Air',4,'Invoice paid',false),
    ('Import','Air',5,'DO released',false),('Import','Air',6,'Customs clearance',false),('Import','Air',7,'Delivered',false),('Import','Air',8,'Costing reviewed and job closed',true)
  ) as v(direction, mode, seq, name, is_closing)
 where t.name ilike 'rks%'
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = t.id and x.direction = v.direction and x.mode = v.mode and x.seq = v.seq);

------------------------------------------------------------ 3. which steps a booking follows
-- no tenant check: for the functions below only (nobody is granted it)
create or replace function public.ff_steps_raw(p_ff uuid) returns setof public.lifecycle_steps
language sql stable security definer set search_path to 'public' as $$
  select st.* from public.lifecycle_steps st join public.ff_shipments s on s.id = p_ff
   where st.tenant_id = s.tenant_id and st.direction = s.booking_type and st.active
     and st.mode is not distinct from (case when s.lc_v3 then s.mode else null end)
   order by st.seq
$$;
revoke all on function public.ff_steps_raw(uuid) from public, anon, authenticated;

create or replace function public.ff_steps_for(p_ff uuid) returns setof public.lifecycle_steps
language sql stable security definer set search_path to 'public' as $$
  select st.* from public.ff_steps_raw(p_ff) st where exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id())
$$;
revoke all on function public.ff_steps_for(uuid) from public, anon;
grant execute on function public.ff_steps_for(uuid) to authenticated;

-- a new RKS booking follows the spec v3 list for its mode
create or replace function public.ff_lifecycle_defaults() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then
    if new.lc_stage is null then new.lc_stage := 'Not started'; new.lc_done := 0; new.lc_total := 0; new.lc_closed := false; end if;
    if tg_op = 'INSERT' and new.mode in ('Sea FCL', 'Sea LCL', 'Air') then new.lc_v3 := true; end if;
  end if;
  return new;
end $$;

create or replace function public.ff_recompute_lifecycle(p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_total int; v_done int; v_last record; v_closed boolean; v_next text;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found then return; end if;
  perform set_config('app.lifecycle_apply', '1', true);
  if s.booking_type is null then
    update public.ff_shipments set lc_stage = 'Not started', lc_done = 0, lc_total = 0, lc_closed = false, lc_next = null,
           lc_last_step = null, lc_last_date = null, lc_last_at = null, lc_last_by = null where id = p_ff;
  else
    select count(*) into v_total from public.ff_steps_raw(p_ff);
    select count(*) into v_done from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped;
    select st.name, st.seq, st.is_closing, t.done_on, t.ticked_at, t.ticked_by_name into v_last
      from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped order by st.seq desc limit 1;
    select exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) into v_closed;
    -- Next action: the lowest step not done (a skipped step counts as handled)
    select st.name into v_next from public.ff_steps_raw(p_ff) st
     where not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null)
     order by st.seq limit 1;
    update public.ff_shipments set lc_stage = coalesce(v_last.name, 'Not started'), lc_done = v_done, lc_total = v_total, lc_closed = v_closed, lc_next = v_next,
           lc_last_step = v_last.name, lc_last_date = v_last.done_on, lc_last_at = v_last.ticked_at, lc_last_by = v_last.ticked_by_name
     where id = p_ff;
  end if;
  perform set_config('app.lifecycle_apply', '', true);
end $$;

-- every existing RKS booking gets its Next action from the list it already follows
do $do$ declare r record; begin
  for r in select id from public.ff_shipments where booking_type is not null and tenant_id in (select id from public.tenants where name ilike 'rks%') loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
end $do$;

create or replace function public.lifecycle_steps_changed() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; v_tenant uuid := coalesce(new.tenant_id, old.tenant_id); v_dir text := coalesce(new.direction, old.direction); v_mode text := coalesce(new.mode, old.mode);
begin
  -- existing bookings keep the list they follow: only bookings on this list are recalculated
  for r in select id from public.ff_shipments where tenant_id = v_tenant and booking_type = v_dir and deleted_at is null
              and mode is not distinct from (case when v_mode is null then mode else v_mode end) and lc_v3 = (v_mode is not null) loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
  return null;
end $$;

------------------------------------------------------------ 4. tick, skip, untick
create or replace function public.tick_ff_step(p_ff uuid, p_step uuid, p_date date, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_me text; v_prev date; v_prev_name text;
        v_today date := (now() at time zone 'Asia/Kolkata')::date; v_date date; v_booked date; v_open int; v_paid boolean;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then
    raise exception 'Only Operations, Documentation and Admin can tick a lifecycle step.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.booking_type is null then raise exception 'Choose Import or Export on the booking first.' using errcode = 'restrict_violation'; end if;
  select * into st from public.ff_steps_for(p_ff) where id = p_step;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and unticked_at is null) then
    raise exception 'That step is already ticked or skipped.' using errcode = 'restrict_violation';
  end if;
  if p_date is null then raise exception 'Type the Date done. Nothing fills itself.' using errcode = 'check_violation'; end if;
  v_date := p_date;
  v_booked := (s.created_at at time zone 'Asia/Kolkata')::date;
  if v_date > v_today then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  if v_date < v_booked then raise exception 'The date cannot be before the booking date (%).', to_char(v_booked, 'DD-Mon-YYYY') using errcode = 'check_violation'; end if;
  -- not earlier than the previous ticked step, unless a reason is given
  select t.done_on, t.step_name into v_prev, v_prev_name from public.ff_lifecycle_ticks t join public.ff_steps_for(p_ff) x on x.id = t.step_id
   where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and x.seq < st.seq order by x.seq desc limit 1;
  if v_prev is not null and v_date < v_prev and coalesce(trim(p_note), '') = '' then
    raise exception 'This date is earlier than "%" (%). Write the reason in the note to continue.', v_prev_name, to_char(v_prev, 'DD-Mon-YYYY') using errcode = 'check_violation';
  end if;
  if st.is_closing then
    select count(*) into v_open from public.ff_steps_for(p_ff) x
     where not x.is_closing and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = x.id and t.unticked_at is null);
    if v_open > 0 then raise exception 'The last step can be ticked only when every other step is done or skipped (% still open).', v_open using errcode = 'restrict_violation'; end if;
  end if;
  -- gates (D2.9, A9, D2.8), matched on the step names of the v3 lists
  if st.name = 'Sailed on board' and (coalesce(trim(s.line_name), '') = '' or coalesce(trim(s.line_booking_no), '') = '' or coalesce(trim(s.mbl_no), '') = '') then
    raise exception 'A booking cannot sail without the Line, the Line''s booking no. and the MBL no.' using errcode = 'restrict_violation';
  end if;
  if st.name = 'HBL and MBL released' and s.booking_type = 'Export' and coalesce(trim(s.hbl_no), '') = '' then
    raise exception 'An Export cannot reach "HBL and MBL released" without an HBL no.' using errcode = 'restrict_violation';
  end if;
  if s.hazmat_status = 'Haz' and coalesce(trim(s.msds_path), '') = '' and (st.name = 'Booking confirmed by customer' or st.name like 'Shipping instructions%') then
    raise exception 'Hazardous cargo needs the MSDS PDF attached (with the UN number and IMO class) before this step.' using errcode = 'restrict_violation';
  end if;
  if st.name = 'DO released to customer' then
    select exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.paid_at is not null)
        or exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.entity_id = p_ff::text and a.status = 'Approved') into v_paid;
    if not v_paid then raise exception 'The invoice is not paid. Ask an Admin to approve the release, with a reason.' using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, date_reason, ticked_by, ticked_by_name)
  values (s.tenant_id, p_ff, p_step, st.name, s.booking_type, v_date, nullif(trim(coalesce(p_note, '')), ''), case when v_prev is not null and v_date < v_prev then trim(p_note) end, auth.uid(), coalesce(v_me, 'Staff'));
  perform public.ff_recompute_lifecycle(p_ff);
end $$;

create or replace function public.skip_ff_step(p_ff uuid, p_step uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_me text;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can skip a lifecycle step.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A written reason is required to skip a step.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select * into st from public.ff_steps_for(p_ff) where id = p_step;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if st.is_closing then raise exception 'The last step cannot be skipped.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and unticked_at is null) then raise exception 'That step is already ticked or skipped.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, skipped, skip_reason, ticked_by, ticked_by_name)
  values (s.tenant_id, p_ff, p_step, st.name, s.booking_type, (now() at time zone 'Asia/Kolkata')::date, null, true, trim(p_reason), auth.uid(), coalesce(v_me, 'Staff'));
  perform public.ff_recompute_lifecycle(p_ff);
end $$;
revoke all on function public.skip_ff_step(uuid, uuid, text) from public, anon;
grant execute on function public.skip_ff_step(uuid, uuid, text) to authenticated;

------------------------------------------------------------ 5. free days (D2.7): the clock runs from "Containers discharged" to "Empty container returned"
create or replace function public.ff_free_days(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_start date; v_end date; v_used int; v_left int;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found or s.free_days is null then return null; end if;
  select max(t.done_on) filter (where t.step_name = 'Containers discharged'), max(t.done_on) filter (where t.step_name = 'Empty container returned') into v_start, v_end
    from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped;
  if v_start is null then return jsonb_build_object('free_days', s.free_days, 'started', false); end if;
  v_used := coalesce(v_end, (now() at time zone 'Asia/Kolkata')::date) - v_start;
  v_left := s.free_days - v_used;
  return jsonb_build_object('free_days', s.free_days, 'started', true, 'start', v_start, 'end', v_end, 'used', v_used, 'left', v_left, 'warn', v_end is null and v_left in (1, 3), 'over', v_left < 0);
end $$;
revoke all on function public.ff_free_days(uuid) from public, anon;
grant execute on function public.ff_free_days(uuid) to authenticated;
