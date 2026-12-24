-- 3345 (F51, F144): the customer portal's "free until" of an RKS shipment is the same last day as on MNR (the container still out with the least time
-- left), not free days counted from the planned arrival. Before a last day is known the planned date stays. Kinetic unchanged.
insert into public._functions_before (migration, signature, body)
select 3345, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'rks_portal_shipment' on conflict do nothing;
do $x$
declare d text; a text := $a$    'free_until', case when f.free_days > 0$a$; b text := $b$    'free_until', case when public.is_rks_tenant(f.tenant_id) and exists (select 1 from public._container_days(f.tenant_id, true, f.id) x where x.last_day is not null and x.returned_on is null)
                       then (select min(x.last_day) from public._container_days(f.tenant_id, true, f.id) x where x.returned_on is null)
                       when f.free_days > 0$b$; n int := 0; r record;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'rks_portal_shipment' loop
    d := pg_get_functiondef(r.oid); n := n + 1;
    if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3345: rks_portal_shipment is not as expected'; end if;
    execute replace(d, a, b);
  end loop;
  if n <> 1 then raise exception '3345: expected one rks_portal_shipment, found %', n; end if;
end $x$;
