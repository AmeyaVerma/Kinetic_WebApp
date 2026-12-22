-- undo 2740: rks_today_items reads warnings in place again; rks_booking_volumes goes back to booking by booking.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.rks_today_items()'::regprocedure);
  d := replace(d, 'from wr w', 'from public.rks_warnings() w');
  d := replace(d, '  with wr as materialized (select * from public.rks_warnings()),' || chr(10) || '  items as (', '  with items as (');
  execute d;
end $$;
create or replace function public.rks_booking_volumes(p_ids uuid[] default null::uuid[])
returns table(ff_id uuid, boxes integer, teu integer, n20 integer, n40 integer, unsized integer, from_rows boolean)
language sql stable set search_path to 'public' as $function$
  select s.id,
         coalesce(sum(x.n), 0)::int,
         coalesce(sum(x.n * public.rks_teu_factor(x.size_type)), 0)::int,
         coalesce(sum(x.n) filter (where public.rks_teu_factor(x.size_type) = 1), 0)::int,
         coalesce(sum(x.n) filter (where public.rks_teu_factor(x.size_type) = 2), 0)::int,
         coalesce(sum(x.n) filter (where public.rks_teu_factor(x.size_type) = 0), 0)::int,
         coalesce(bool_and(x.from_rows), false)
    from public.ff_shipments s
    left join lateral public.rks_booking_box_types(s.id) x on true
   where public._rks_ok() and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null
     and (p_ids is null or s.id = any (p_ids))
   group by s.id
$function$;
