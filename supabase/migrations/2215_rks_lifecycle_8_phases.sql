-- 2215 (Ameya, 20 Dec 2026, lifecycle task): "1. containers discharged at POD then itll be arrived at FPOD, correct it 2. keep it
-- 3. fix the groups in exports 4. no owner 5. fix this / you can proceed witb the 8 phases thingy, just dont remive any steps,
-- / keep stuffing in imports and temove empty return from exports".
--
-- RKS only (tenant 1aca8f16), Sea FCL and Sea LCL lists. Kinetic's steps get no phase, so its screens and its next step stay as they are.
-- 1) lifecycle_steps.phase (1 to 8). Every RKS step gets a phase and a new seq (phase * 100 + 5 per step), so the list is in time order:
--    Import: 1 Booking, 2 Documents, 3 Sailing, 4 Arrival, 5 DO and CHA, 6 Containers out, 7 Billing, 8 Close.
--    Export: 1 Booking, 2 Containers, 3 Documents, 4 Customs and gate-in, 5 Sailing, 6 BL release, 7 Billing, 8 Close.
--    Billing (7) runs alongside the others. The switched-off coded steps get a phase too, so a booking that ticked one still shows it in place.
--    Order fixes: import "Stuffing done" closes Booking (stuffing at origin comes before the BL drafts in the bookings' own dates);
--    import "On board / sailed" after "POL ETA confirmed"; "Containers discharged at POD" and "Arrived at FPOD" come before
--    the DO and CHA steps; export "Shipping bill received" joins "Gate-in at POL" and "LEO received"; "ETA at destination confirmed"
--    before "Arrived at FPOD". "Stuffing done" stays on imports.
-- 2) The import step "Containers discharged at FPOD" is named "Containers discharged at POD".
-- 3) Switched off (no step is deleted, ticks are kept): export "Empty return of container", and the 24 old steps with no mode
--    (the first list, used only by bookings that are not on the new lists: none at RKS, 0 ticks).
--    The 16 Air steps stay on, for an Air booking.
-- 4) The next step: the furthest phase reached (Billing and Close left out), then its first open required step or a later one;
--    then Billing; then Close shipment; then any step left open in an earlier phase. A booking that has arrived no longer shows
--    "Booking request received" as its next step. ff_recompute_lifecycle writes it to lc_next (Bookings list, DSR, Home read it).
--    A company whose steps have no phase keeps the old rule (first open required step).
-- 5) tick_ff_step: "This date is earlier than the step before" now compares only with steps of the same phase.
-- 6) (Ameya 20 Dec, "Merge, exports close on payment") An RKS export closes once its invoices are paid: the containers' empty return
--    is no longer checked on exports (the export step is switched off). Imports still need every container's empty drop off.
--    Kinetic keeps both checks.
-- No owner is set or shown. Undo: 2215_undo.sql.
begin;

alter table public.lifecycle_steps add column if not exists phase smallint;

-- the rows as they were, for 2215_undo.sql
create table if not exists public.lifecycle_steps_bak_2215 as
  select id, name, seq, active, now() as saved_at from public.lifecycle_steps
   where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
     and ((mode in ('Sea FCL', 'Sea LCL') and code is not null) or (mode is null and code is null));
alter table public.lifecycle_steps_bak_2215 enable row level security;

-- 1 + 2) phases and order
with plan(direction, code, phase, k) as (values
  ('Import', 'imp_enquiry', 1, 1), ('Import', 'imp_quote', 1, 2), ('Import', 'imp_request', 1, 3), ('Import', 'imp_rates_set', 1, 4), ('Import', 'imp_booking_confirmed', 1, 5), ('Import', 'imp_stuffing', 1, 6),
  ('Import', 'imp_si_draft', 2, 1), ('Import', 'imp_si_confirmed', 2, 2), ('Import', 'imp_bl_draft', 2, 3), ('Import', 'imp_si_check', 2, 4),
  ('Import', 'imp_bl_confirm', 2, 5), ('Import', 'imp_bl_final', 2, 6), ('Import', 'imp_freight_cert', 2, 7),
  ('Import', 'imp_pol_eta', 3, 1), ('Import', 'imp_on_board', 3, 2),
  ('Import', 'imp_job_order', 4, 1), ('Import', 'imp_doc_checklist', 4, 2), ('Import', 'imp_arrival_notice', 4, 3), ('Import', 'imp_discharged', 4, 4), ('Import', 'imp_fpod_arrived', 4, 5),
  ('Import', 'imp_obl_received', 5, 1), ('Import', 'imp_agent_hold', 5, 2), ('Import', 'imp_odex', 5, 3), ('Import', 'imp_do_received', 5, 4), ('Import', 'imp_cha', 5, 5), ('Import', 'imp_do_release_cha', 5, 6),
  ('Import', 'imp_port_in', 6, 1), ('Import', 'imp_port_out', 6, 2), ('Import', 'imp_cfs_in', 6, 3), ('Import', 'imp_cfs_out', 6, 4), ('Import', 'imp_empty_drop', 6, 5),
  ('Import', 'imp_line_freight_inv', 7, 1), ('Import', 'imp_line_local_inv', 7, 2), ('Import', 'imp_cust_freight_inv', 7, 3), ('Import', 'imp_cust_local_inv', 7, 4),
  ('Import', 'imp_zoho_draft', 7, 5), ('Import', 'imp_payment', 7, 6), ('Import', 'imp_agent_soa', 7, 7),
  ('Import', 'imp_close', 8, 1),
  ('Export', 'exp_enquiry', 1, 1), ('Export', 'exp_quote', 1, 2), ('Export', 'exp_request', 1, 3), ('Export', 'exp_rates_set', 1, 4), ('Export', 'exp_line_confirmed', 1, 5), ('Export', 'exp_etd_vessel', 1, 6),
  ('Export', 'exp_empty_pickup', 2, 1), ('Export', 'exp_stuffing', 2, 2),
  ('Export', 'exp_si', 3, 1), ('Export', 'exp_si_confirmed', 3, 2), ('Export', 'exp_vgm', 3, 3), ('Export', 'exp_bl_draft', 3, 4), ('Export', 'exp_si_check', 3, 5), ('Export', 'exp_bl_approved', 3, 6),
  ('Export', 'exp_sb', 4, 1), ('Export', 'exp_gate_in', 4, 2), ('Export', 'exp_leo', 4, 3),
  ('Export', 'exp_sailed', 5, 1), ('Export', 'exp_eta_confirmed', 5, 2), ('Export', 'exp_arrived_fpod', 5, 3),
  ('Export', 'exp_bl_released', 6, 1), ('Export', 'exp_pre_alert', 6, 2),
  ('Export', 'exp_line_freight_inv', 7, 1), ('Export', 'exp_line_local_inv', 7, 2), ('Export', 'exp_freight_invoice', 7, 3), ('Export', 'exp_local_invoice', 7, 4),
  ('Export', 'exp_zoho_draft', 7, 5), ('Export', 'exp_payment', 7, 6), ('Export', 'exp_agent_soa', 7, 7),
  ('Export', 'exp_empty_return', 8, 1), ('Export', 'exp_close', 8, 2))
update public.lifecycle_steps st
   set phase = p.phase, seq = p.phase * 100 + p.k * 5,
       name = case when st.code = 'imp_discharged' then 'Containers discharged at POD' else st.name end
  from plan p
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and st.mode in ('Sea FCL', 'Sea LCL') and st.direction = p.direction and st.code = p.code;

-- 3) switched off
update public.lifecycle_steps set active = false
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and active
   and ((mode in ('Sea FCL', 'Sea LCL') and code = 'exp_empty_return') or (mode is null and code is null));

-- 4) the next step
create or replace function public.ff_lc_next_step(p_ff uuid)
returns uuid
language sql stable security definer set search_path to 'public' as $$
  with st as (
    select x.id, x.seq, x.optional, x.is_closing, x.phase,
           coalesce(x.phase, max(x.phase) over (order by x.seq rows between unbounded preceding and current row)) as ph
      from public.ff_steps_raw(p_ff) x
  ),
  tk as (select t.step_id, t.skipped from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.unticked_at is null),
  cur as (
    select coalesce((select max(st.ph) from st join tk on tk.step_id = st.id and not tk.skipped where st.ph < 7),
                    (select min(st.ph) from st)) as p,
           exists (select 1 from st where st.phase is not null) as phased
  ),
  open_steps as (select st.* from st where not st.optional and not exists (select 1 from tk where tk.step_id = st.id))
  select o.id from open_steps o, cur
   order by case when not cur.phased then 0
                 when o.is_closing or o.ph >= 8 then 3
                 when o.ph = 7 then 2
                 when o.ph >= cur.p then 1
                 else 4 end,
            o.seq
   limit 1
$$;
revoke all on function public.ff_lc_next_step(uuid) from public, anon;
grant execute on function public.ff_lc_next_step(uuid) to authenticated, service_role;

create or replace function public.ff_recompute_lifecycle(p_ff uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare s public.ff_shipments%rowtype; v_total int; v_done int; v_last record; v_closed boolean; v_next text;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found then return; end if;
  perform set_config('app.lifecycle_apply', '1', true);
  if s.booking_type is null then
    update public.ff_shipments set lc_stage = 'Not started', lc_done = 0, lc_total = 0, lc_closed = false, lc_next = null,
           lc_last_step = null, lc_last_date = null, lc_last_at = null, lc_last_by = null where id = p_ff;
  else
    select count(*) into v_total from public.ff_steps_raw(p_ff) st
     where not st.optional
       and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null and t.skipped);
    select count(*) into v_done from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and not st.optional;
    select st.name, st.seq, st.is_closing, t.done_on, t.ticked_at, t.ticked_by_name into v_last
      from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped order by st.seq desc limit 1;
    select exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) into v_closed;
    -- 2215: the next step by phase (a company with no phases keeps the first open required step)
    select st.name into v_next from public.lifecycle_steps st where st.id = public.ff_lc_next_step(p_ff);
    update public.ff_shipments set lc_stage = coalesce(v_last.name, 'Not started'), lc_done = v_done, lc_total = v_total, lc_closed = v_closed, lc_next = v_next,
           lc_last_step = v_last.name, lc_last_date = v_last.done_on, lc_last_at = v_last.ticked_at, lc_last_by = v_last.ticked_by_name
     where id = p_ff;
  end if;
  perform set_config('app.lifecycle_apply', '', true);
end $function$;

-- 5) the earlier-date note compares within the phase
do $$
declare d text;
begin
  d := pg_get_functiondef('public.tick_ff_step(uuid, uuid, date, text)'::regprocedure);
  if position('x.phase is not distinct from st.phase' in d) = 0 then
    d := replace(d, 'and x.seq < st.seq order by x.seq desc limit 1', 'and x.seq < st.seq and x.phase is not distinct from st.phase order by x.seq desc limit 1');
    if position('x.phase is not distinct from st.phase' in d) = 0 then raise exception '2215: tick_ff_step is not as expected; nothing changed'; end if;
    execute d;
  end if;
end $$;

-- 6) RKS exports close on payment
do $$
declare d text;
begin
  d := pg_get_functiondef('public.rks_close_blockers(uuid)'::regprocedure);
  if position('2215: RKS exports' in d) = 0 then
    d := replace(d, '  if not v_step and (v_n = 0 or v_back < v_n) then',
                    '  -- 2215: RKS exports close on payment (no empty return check)' || chr(10) ||
                    '  if not (s.booking_type = ''Export'' and public.is_rks_tenant(s.tenant_id)) and not v_step and (v_n = 0 or v_back < v_n) then');
    if position('2215: RKS exports' in d) = 0 then raise exception '2215: rks_close_blockers is not as expected; nothing changed'; end if;
    execute d;
  end if;
end $$;

-- every RKS booking's counts and next step again (the step updates above already did this through the master trigger; once more after the new rule)
select public.ff_recompute_lifecycle(s.id) from public.ff_shipments s
 where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.deleted_at is null;

commit;
