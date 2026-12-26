-- Undo 3324
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.do_check(uuid,text,text,text[])', $b$public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)$b$, $a$public.ff_fpod_differs(s.fpod, s.destination)$a$],
    array['public._detention_rows(uuid,boolean)', $b$public.ff_fpod_differs(f.fpod, f.destination, f.fpod_port_id, f.destination_port_id)$b$, $a$public.ff_fpod_differs(f.fpod, f.destination)$a$],
    array['public.ff_etd_step_trg()', $b$public.ff_fpod_differs(new.fpod, new.destination, new.fpod_port_id, new.destination_port_id)$b$, $a$public.ff_fpod_differs(new.fpod, new.destination)$a$],
    array['public.ff_steps_raw(uuid)', $b$public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)$b$, $a$public.ff_fpod_differs(s.fpod, s.destination)$a$],
    array['public.ff_free_days(uuid)', $b$public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)$b$, $a$public.ff_fpod_differs(s.fpod, s.destination)$a$],
    array['public.rks_booking_stages(uuid[])', $b$and x.fact_n < 1 and x.etd is not null and x.etd < (select d from today) and not (x.booking_type = 'Export' and x.by_date)),$b$, $a$and x.fact_n < 1 and x.etd is not null and x.etd < (select d from today)),$a$],
    array['public.rks_booking_stages(uuid[])', $b$           (not f.closed and f.fact_n = 0 and f.etd is not null and (f.booking_type = 'Import' and f.etd <= (select d from today)
              or f.booking_type = 'Export' and f.etd < (select d from today) and public.is_rks_tenant(public.auth_tenant_id()) and not f.on_hold and f.workflow_status is distinct from 'Cancelled')) as by_date$b$, $a$           (not f.closed and f.booking_type = 'Import' and f.fact_n = 0 and f.etd is not null and f.etd <= (select d from today)) as by_date$a$],
    array['public.rks_booking_stages(uuid[])', $b$             when f.booking_type = 'Export' and f.fact_n = 0 and f.etd < (select d from today) and public.is_rks_tenant(public.auth_tenant_id()) and not f.on_hold and f.workflow_status is distinct from 'Cancelled' then case when f.eta <= (select d from today) then 3 else 1 end -- 3324
             when f.booking_type = 'Export' and f.fact_n between 1 and 2 and f.eta is not null$b$, $a$             when f.booking_type = 'Export' and f.fact_n between 1 and 2 and f.eta is not null$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3324: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public.rks_auto_on_board();
drop function if exists public.ff_fpod_differs(text, text, uuid, uuid);
