-- 3431 DATA (decision 2 of 25 Dec 2026, F76). RKS only. Run after 3430. The stage, steps done, steps in all and next step kept on each booking that goes to an ICD are
-- worked out again without "Job order sent to CFS". Worked-out figures only (lc_*): no tick, date, file or typed value changes, and nothing is deleted.
-- On the copy of 25 Dec these are 22 bookings: RKSF2627 000008, 010, 011, 012, 013, 015, 020, 021, 022, 025, 026, 027, 028, 029, 030, 034, 035, 048, 049, 058, 059, 062.
--   8 of them had the job order ticked (008, 010, 011, 012, 013, 015, 020, 022) and keep that tick in the history.
-- What was there before comes back by itself with 3430_undo.
do $x$ declare r record; begin
  if position('3430' in pg_get_functiondef('public.ff_steps_raw(uuid)'::regprocedure)) = 0 then raise exception '3431: run 3430 first'; end if;
  for r in select s.id from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.booking_type = 'Import' and s.deleted_at is null
            and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id) order by s.ref loop perform public.ff_recompute_lifecycle(r.id); end loop;
end $x$;
