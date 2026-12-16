-- 1241 proof: read-only checks after applying 1241_mnr_all_bookings.sql. Every row should say true.
select 'function exists, open to logins, closed to anon' as check,
  to_regprocedure('public.rks_mnr_boxes()') is not null
  and has_function_privilege('authenticated', 'public.rks_mnr_boxes()', 'execute')
  and not has_function_privilege('anon', 'public.rks_mnr_boxes()', 'execute') as ok
union all select 'returns the booking container columns',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) ~ 'booking_containers text, booking_size text, booking_ctype text'
union all select 'containers are a left join (bookings with none still come back)',
  (select prosrc ~* 'left join public\.ff_containers' from pg_proc where oid = 'public.rks_mnr_boxes()'::regprocedure)
union all select 'no amount column returned',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) !~* '(expected|amount|currency|rate|sell|buy|profit)';

-- For a look (not a pass/fail): open RKS bookings by type, and how many have no container rows yet.
-- On 16 Dec this read Import 46 (35 with none), Export 7 (3 with none).
select f.booking_type, count(*) as open_bookings,
       count(*) filter (where not exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id)) as no_container_rows
  from public.ff_shipments f
 where public.is_rks_tenant(f.tenant_id) and f.deleted_at is null and not coalesce(f.is_test, false) and f.parent_id is null
   and not coalesce(f.lc_closed, false) and f.booking_type in ('Import', 'Export')
 group by 1 order by 1;
