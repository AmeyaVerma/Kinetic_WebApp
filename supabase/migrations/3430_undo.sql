-- Undo 3430: the three functions as they were, then the stage and next step of the ICD bookings worked out again (which also undoes 3431).
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3430 loop execute r.body; end loop;
  for r in select s.id from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.booking_type = 'Import' and s.deleted_at is null
            and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id) loop perform public.ff_recompute_lifecycle(r.id); end loop;
end $u$;
delete from public._functions_before where migration = 3430;
