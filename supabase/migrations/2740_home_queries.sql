-- 2740: Home speed (Siddharth, 22 Dec: "5.9s is too much").
-- 1) rks_today_items read rks_warnings() three times; now once.
-- 2) rks_booking_volumes worked booking by booking (three reads each); now one pass over bookings and containers, same numbers.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.rks_today_items()'::regprocedure);
  if (length(d) - length(replace(d, 'from public.rks_warnings() w', ''))) / length('from public.rks_warnings() w') <> 3 then raise exception 'rks_today_items: expected 3 warnings reads'; end if;
  d := replace(d, 'from public.rks_warnings() w', 'from wr w');
  d := replace(d, '  with items as (', '  with wr as materialized (select * from public.rks_warnings()),' || chr(10) || '  items as (');
  if d !~ 'wr as materialized' then raise exception 'rks_today_items: with not matched'; end if;
  execute d;
end $$;

create or replace function public.rks_booking_volumes(p_ids uuid[] default null::uuid[])
returns table(ff_id uuid, boxes integer, teu integer, n20 integer, n40 integer, unsized integer, from_rows boolean)
language sql stable set search_path to 'public' as $function$
  -- same rule as rks_booking_box_types(): typed container rows count by their own type; the rest of the booked
  -- boxes (or untyped rows) count under the booking's own type, or 'Type not set'.
  with s as (
    select s.id, public.rks_lead_int(s.number_of_containers::text) as booked,
           public.rks_own_type(s.size_of_container::text, s.container_type::text) as own
      from public.ff_shipments s
     where public._rks_ok() and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null
       and (p_ids is null or s.id = any (p_ids))
  ),
  c as (
    select c.ff_shipment_id as id, nullif(btrim(coalesce(c.size_type, '')), '') as t
      from public.ff_containers c join s on s.id = c.ff_shipment_id
  ),
  rows_typed as (select id, t, count(*)::int as n from c where t is not null group by id, t),
  tot as (select id, count(*)::int as all_rows, count(t)::int as typed from c group by id),
  parts as (
    select r.id, r.t, r.n, true as from_rows from rows_typed r
    union all
    select s.id, coalesce(s.own, 'Type not set'), greatest(greatest(coalesce(tot.all_rows, 0), s.booked) - coalesce(tot.typed, 0), 0), false
      from s left join tot on tot.id = s.id
     where greatest(greatest(coalesce(tot.all_rows, 0), s.booked) - coalesce(tot.typed, 0), 0) > 0
  ),
  f as (select p.id, p.n, public.rks_teu_factor(p.t) as k, p.from_rows from parts p)
  select s.id,
         coalesce(sum(f.n), 0)::int,
         coalesce(sum(f.n * f.k), 0)::int,
         coalesce(sum(f.n) filter (where f.k = 1), 0)::int,
         coalesce(sum(f.n) filter (where f.k = 2), 0)::int,
         coalesce(sum(f.n) filter (where f.k = 0), 0)::int,
         coalesce(bool_and(f.from_rows), false)
    from s left join f on f.id = s.id
   group by s.id
$function$;
