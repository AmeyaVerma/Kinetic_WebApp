-- 3324 (RKS audit F71, F72).
--  F72: an RKS export becomes Sailed by itself on the day after its ETD, and Arrived once its ETA has come, like imports already move by date. Nothing is written,
--       so changing the ETD moves it back. "ETD has passed but Sailed is not ticked" therefore no longer shows for an RKS export.
--       A booking on hold or cancelled stays where it is: a cancelled export never sailed.
--       On an RKS import "On board / sailed" is ticked by the ERP when the on-board date has come, and unticked if that date is taken out or moved ahead.
--  F71: the POD and FPOD are compared as ports, not as spellings: the same port written two ways is one place, so the free days start.
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.rks_booking_stages(uuid[])', $a$             when f.booking_type = 'Export' and f.fact_n between 1 and 2 and f.eta is not null$a$, $b$             when f.booking_type = 'Export' and f.fact_n = 0 and f.etd < (select d from today) and public.is_rks_tenant(public.auth_tenant_id()) and not f.on_hold and f.workflow_status is distinct from 'Cancelled' then case when f.eta <= (select d from today) then 3 else 1 end -- 3324
             when f.booking_type = 'Export' and f.fact_n between 1 and 2 and f.eta is not null$b$],
    array['public.rks_booking_stages(uuid[])', $a$           (not f.closed and f.booking_type = 'Import' and f.fact_n = 0 and f.etd is not null and f.etd <= (select d from today)) as by_date$a$,
      $b$           (not f.closed and f.fact_n = 0 and f.etd is not null and (f.booking_type = 'Import' and f.etd <= (select d from today)
              or f.booking_type = 'Export' and f.etd < (select d from today) and public.is_rks_tenant(public.auth_tenant_id()) and not f.on_hold and f.workflow_status is distinct from 'Cancelled')) as by_date$b$],
    array['public.rks_booking_stages(uuid[])', $a$and x.fact_n < 1 and x.etd is not null and x.etd < (select d from today)),$a$, $b$and x.fact_n < 1 and x.etd is not null and x.etd < (select d from today) and not (x.booking_type = 'Export' and x.by_date)),$b$],
    array['public.ff_free_days(uuid)', $a$public.ff_fpod_differs(s.fpod, s.destination)$a$, $b$public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)$b$],
    array['public.ff_steps_raw(uuid)', $a$public.ff_fpod_differs(s.fpod, s.destination)$a$, $b$public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)$b$],
    array['public.ff_etd_step_trg()', $a$public.ff_fpod_differs(new.fpod, new.destination)$a$, $b$public.ff_fpod_differs(new.fpod, new.destination, new.fpod_port_id, new.destination_port_id)$b$],
    array['public._detention_rows(uuid,boolean)', $a$public.ff_fpod_differs(f.fpod, f.destination)$a$, $b$public.ff_fpod_differs(f.fpod, f.destination, f.fpod_port_id, f.destination_port_id)$b$],
    array['public.do_check(uuid,text,text,text[])', $a$public.ff_fpod_differs(s.fpod, s.destination)$a$, $b$public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)$b$]
  ] loop
    if e[1] like '%ff_free_days%' then -- made just before its first use
      execute $f$create or replace function public.ff_fpod_differs(p_fpod text, p_pod text, p_fpod_id uuid, p_pod_id uuid) returns boolean language sql immutable as $g$
        select public.ff_fpod_differs(p_fpod, p_pod) and not coalesce(p_fpod_id = p_pod_id, false) $g$ $f$;
    end if;
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3324: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
grant execute on function public.ff_fpod_differs(text, text, uuid, uuid) to authenticated;
revoke all on function public.ff_fpod_differs(text, text, uuid, uuid) from public, anon;

create or replace function public.rks_auto_on_board() returns integer language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_by constant text := 'On-board date';
begin
  -- the date went away or moved ahead: only a tick this function made is taken back
  for r in select s.id, s.ref from public.ff_shipments s join public.ff_lifecycle_ticks t on t.ff_shipment_id = s.id and t.unticked_at is null and t.ticked_by_name = v_by and t.ticked_by is null
            where public.is_rks_tenant(s.tenant_id) and s.closed_at is null and (s.dsr_on_board is null or s.dsr_on_board > v_today) loop
    begin perform public.ff_auto_untick(r.id, 'imp_on_board', v_by, 'The on-board date was removed or moved ahead'); n := n + 1;
    exception when others then raise warning 'rks_auto_on_board %: %', r.ref, sqlerrm; end;
  end loop;
  -- a step someone unticked for this same date stays unticked
  for r in select s.id, s.ref, s.dsr_on_board from public.ff_shipments s
            where public.is_rks_tenant(s.tenant_id) and s.booking_type = 'Import' and s.deleted_at is null and s.closed_at is null and not coalesce(s.lc_closed, false) and not coalesce(s.on_hold, false) and not coalesce(s.is_test, false)
              and coalesce(s.workflow_status, '') <> 'Cancelled' and s.dsr_on_board <= v_today
              and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
                               where t.ff_shipment_id = s.id and st.code = 'imp_on_board' and (t.unticked_at is null or (t.unticked_by is not null and t.done_on = s.dsr_on_board))) loop
    begin perform public.ff_auto_tick(r.id, 'imp_on_board', r.dsr_on_board, v_by); n := n + 1;
    exception when others then raise warning 'rks_auto_on_board %: %', r.ref, sqlerrm; end;
  end loop;
  return n;
end $$;
revoke all on function public.rks_auto_on_board() from public, anon, authenticated;
