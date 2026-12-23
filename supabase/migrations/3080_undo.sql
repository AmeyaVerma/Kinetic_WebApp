-- Undo 3080
do $u$ declare d text := pg_get_functiondef('public.rks_alerts()'::regprocedure); begin execute replace(d, '
       and (not exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id) or exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id and coalesce(c.empty_dropoff_on, c.empty_return_on) is null))', ''); end $u$;
