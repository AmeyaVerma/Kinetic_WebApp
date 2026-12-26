-- 3430 (decision 2 of 25 Dec 2026, F76). RKS only. A booking that goes on to an ICD needs no job order, so "Job order sent to CFS" is not on its Lifecycle at all:
-- not counted, not next, not late, not asked about. "Goes to an ICD" is the one rule the booking already has, ff_fpod_differs with both port ids (F71, F76): the final
-- port is filled and is not the port of discharge. The step comes off in ff_steps_raw, the list every count, next step, tick, alert and screen is made from, so the
-- same test inside rks_alerts goes (it compared names only, so a CFS booking whose port is spelt two ways was never asked).
-- A job order ticked earlier stays in the history, and no longer says how far such a booking has come (rks_booking_stages).
-- CFS bookings, bookings discharged at Mundra or Hazira, and Kinetic do not change.
insert into public._functions_before (migration, signature, body)
select 3430, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.ff_steps_raw(uuid)', 'public.rks_alerts()', 'public.rks_booking_stages(uuid[])']) x on conflict do nothing;

do $x$
declare r text[]; d text; n int;
begin
  foreach r slice 1 in array array[
    ['public.ff_steps_raw(uuid)', '1', '   order by st.seq', '   and not (coalesce(st.code, '''') = ''imp_job_order'' and public.is_rks_tenant(s.tenant_id) and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)) -- 3430
   order by st.seq'],
    ['public.rks_alerts()', '4', ' or s.code = ''imp_job_order'' and public.ff_fpod_differs(f.fpod, f.destination)', ''],
    ['public.rks_booking_stages(uuid[])', '1', '       and t.direction is not distinct from b.booking_type
', '       and t.direction is not distinct from b.booking_type
       and (ls.code <> ''imp_job_order'' or not public.is_rks_tenant(t.tenant_id) or exists (select 1 from public.ff_steps_raw(b.id) x where x.id = ls.id)) -- 3430
']] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    n := (length(d) - length(replace(d, r[3], ''))) / length(r[3]);
    if n <> r[2]::int then raise exception '3430: % has changed (%)', r[1], n; end if;
    execute replace(d, r[3], r[4]);
  end loop;
end $x$;
