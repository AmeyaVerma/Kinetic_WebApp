-- 1122 (Part B, final decisions 14 Dec, Siddharth): the lifecycle's planned dates fill from the booking and follow it.
-- "Planned dates fill from the booking: On board from ETD, POL ETA confirmed from POL ETA, Discharged at POD from POD ETA,
--  Arrived at FPOD from FPOD ETA. They also update whenever those dates change anywhere else."
--
-- Import:  imp_on_board <- pol_etd, imp_pol_eta <- pol_eta, imp_discharged <- pod_eta, imp_fpod_arrived <- fpod_eta (only when FPOD differs from POD)
-- Export:  exp_etd_vessel <- pol_etd (as today), exp_sailed ("On board / sailed") <- pol_etd
--
-- Built on today's trigger zz_ff_etd_step (0274, swapped to ff_rules_tenant in 0306), which already did POL ETA (import) and ETD (export).
-- Rules:
--   * A change of a booking date (from Shipment, the new booking form, an import, any screen or function that writes ff_shipments) rewrites
--     that step's planned date. Unchanged booking dates never overwrite a date someone picked on the lifecycle.
--   * A step that is already ticked keeps its tick date, except "POL ETA confirmed" (import) and "ETD / vessel confirmed" (export), whose tick
--     date already followed the booking date before this file (0274); that stays.
--   * When FPOD or POD changes, the booking's step count is recalculated, since "Arrived at FPOD" shows only when they differ (1121).
-- Backfill: open bookings get the planned dates they are missing (an empty planned date only; nothing typed is replaced).
-- Needs 1121 (ff_fpod_differs).
begin;
-- merge (15 Dec): pol_etd, pol_eta and pod_eta are timestamptz on live (stored at 00:00 UTC), so each is passed as ::date, as the old trigger's date variable did.

create or replace function public._ff_plan_step(p_ff uuid, p_tenant uuid, p_code text, p_date date, p_move_tick boolean, p_only_empty boolean default false)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_date is null or p_code is null then return; end if;
  -- the step must be on this booking's own list
  if not exists (select 1 from public.ff_steps_raw(p_ff) st where st.code = p_code) then return; end if;
  if not p_move_tick and exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
                                  where t.ff_shipment_id = p_ff and st.code = p_code and t.unticked_at is null) then return; end if;
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
  values (p_tenant, p_ff, p_code, p_date, 'Shipment details', 'Shipment details')
  on conflict (ff_shipment_id, step_code) do update
    set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = 'Shipment details'
    where public.ff_step_dates.step_date is distinct from excluded.step_date
      and (not p_only_empty or public.ff_step_dates.step_date is null);
  if p_move_tick then
    update public.ff_lifecycle_ticks t set done_on = p_date
      from public.lifecycle_steps st
     where t.ff_shipment_id = p_ff and t.step_id = st.id and st.code = p_code and t.unticked_at is null and not t.skipped and t.done_on is distinct from p_date;
  end if;
end $$;
revoke all on function public._ff_plan_step(uuid, uuid, text, date, boolean, boolean) from public, anon, authenticated;

create or replace function public.ff_etd_step_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ins boolean := tg_op = 'INSERT';
  c_etd boolean; c_eta boolean; c_pod boolean; c_fpod boolean; c_route boolean;
begin
  begin
    if new.booking_type is null or new.deleted_at is not null or not public.ff_rules_tenant(new.tenant_id) then return null; end if;
    if v_ins then
      c_etd := true; c_eta := true; c_pod := true; c_fpod := true; c_route := false;
    else
      c_etd := new.pol_etd is distinct from old.pol_etd or new.booking_type is distinct from old.booking_type;
      c_eta := new.pol_eta is distinct from old.pol_eta or new.booking_type is distinct from old.booking_type;
      c_pod := new.pod_eta is distinct from old.pod_eta or new.booking_type is distinct from old.booking_type;
      c_route := new.fpod is distinct from old.fpod or new.destination is distinct from old.destination;
      c_fpod := new.fpod_eta is distinct from old.fpod_eta or c_route or new.booking_type is distinct from old.booking_type;
    end if;
    if c_route then perform public.ff_recompute_lifecycle(new.id); end if;
    if new.booking_type = 'Export' then
      if c_etd then
        perform public._ff_plan_step(new.id, new.tenant_id, 'exp_etd_vessel', new.pol_etd::date, true);
        perform public._ff_plan_step(new.id, new.tenant_id, 'exp_sailed', new.pol_etd::date, false);
      end if;
    else
      if c_etd then perform public._ff_plan_step(new.id, new.tenant_id, 'imp_on_board', new.pol_etd::date, false); end if;
      if c_eta then perform public._ff_plan_step(new.id, new.tenant_id, 'imp_pol_eta', new.pol_eta::date, true); end if;
      if c_pod then perform public._ff_plan_step(new.id, new.tenant_id, 'imp_discharged', new.pod_eta::date, false); end if;
      if c_fpod and public.ff_fpod_differs(new.fpod, new.destination) then
        perform public._ff_plan_step(new.id, new.tenant_id, 'imp_fpod_arrived', new.fpod_eta::date, false);
      end if;
    end if;
  exception when others then null;   -- saving a booking must never fail because of the lifecycle
  end;
  return null;
end $$;

drop trigger if exists zz_ff_etd_step on public.ff_shipments;
create trigger zz_ff_etd_step after insert or update of pol_etd, pol_eta, pod_eta, fpod_eta, fpod, destination, booking_type on public.ff_shipments
  for each row execute function public.ff_etd_step_trg();

-- backfill: open bookings, empty planned dates only, ticked steps untouched
do $$ declare f record; begin
  for f in select s.* from public.ff_shipments s
            where s.booking_type is not null and s.deleted_at is null and public.ff_rules_tenant(s.tenant_id)
              and not coalesce(s.lc_closed, false) and coalesce(s.workflow_status, '') <> 'Cancelled' loop
    if f.booking_type = 'Export' then
      perform public._ff_plan_step(f.id, f.tenant_id, 'exp_etd_vessel', f.pol_etd::date, false, true);
      perform public._ff_plan_step(f.id, f.tenant_id, 'exp_sailed', f.pol_etd::date, false, true);
    else
      perform public._ff_plan_step(f.id, f.tenant_id, 'imp_on_board', f.pol_etd::date, false, true);
      perform public._ff_plan_step(f.id, f.tenant_id, 'imp_pol_eta', f.pol_eta::date, false, true);
      perform public._ff_plan_step(f.id, f.tenant_id, 'imp_discharged', f.pod_eta::date, false, true);
      if public.ff_fpod_differs(f.fpod, f.destination) then
        perform public._ff_plan_step(f.id, f.tenant_id, 'imp_fpod_arrived', f.fpod_eta::date, false, true);
      end if;
    end if;
  end loop;
end $$;
commit;
