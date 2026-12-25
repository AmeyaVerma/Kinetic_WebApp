-- 2470 proof. Every row should say ok.
select 'check_1 bookings.voyage_id exists' as check, case when count(*) = 1 then 'ok' else 'FAIL' end as result
  from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name = 'voyage_id'
union all
select 'check_2 four triggers in place', case when count(*) = 4 then 'ok' else 'FAIL' end
  from pg_trigger where not tgisinternal and tgname in ('ab_kl_booking_voyage_sync', 'zz_kl_booking_voyage_push', 'zz_kl_voyage_to_bookings', 'zz_sync_vessel_name')
union all
select 'check_3 staff cannot call kl_voyage_for', case when not has_function_privilege('authenticated', 'public.kl_voyage_for(uuid, text, text, text, date, date, text, text)', 'execute') then 'ok' else 'FAIL' end
union all
-- after 2479: every open booking with a voyage number is linked, and its dates equal its voyage's
select 'check_4 open bookings with a voyage are linked (after 2479)', case when count(*) = 0 then 'ok' else 'FAIL' end
  from public.bookings where voyage_id is null and nullif(btrim(coalesce(voyage_no, '')), '') is not null and not cancelled and not coalesce(voided, false)
union all
select 'check_5 linked open bookings show their voyage dates', case when count(*) = 0 then 'ok' else 'FAIL' end
  from public.bookings b join public.vessel_voyages v on v.id = b.voyage_id
 where not b.cancelled and not coalesce(b.voided, false)
   and ((v.pol_etd is not null and (b.etd at time zone 'UTC')::date is distinct from v.pol_etd)
     or (v.pod_eta is not null and (b.eta at time zone 'UTC')::date is distinct from v.pod_eta));
