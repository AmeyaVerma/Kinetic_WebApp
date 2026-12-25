/* 24 Dec: the "DO expired ... the containers are not returned yet" alert stood on a booking whose empties were all returned. It shows only while a container is still out (or none is entered). */
do $m$ declare d text := pg_get_functiondef('public.rks_alerts()'::regprocedure); o text := 'f.do_valid_upto <= ((now() at time zone ''Asia/Kolkata'')::date) + 2'; begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception 'not found once'; end if;
  execute replace(d, o, o || '
       and (not exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id) or exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id and coalesce(c.empty_dropoff_on, c.empty_return_on) is null))');
end $m$;
