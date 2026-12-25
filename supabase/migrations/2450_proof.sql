-- 2450 checks. Every row should say ok. Gives no number (reads only).
select 'check_1 columns there' as check, case when count(*) = 2 then 'ok' else 'FAIL' end as result
  from information_schema.columns where table_schema = 'public' and table_name = 'company_settings' and column_name in ('bl_lane_start', 'bl_lane_per_lane')
union all
select 'check_2 functions there', case when count(*) = 5 then 'ok' else 'FAIL' end
  from pg_proc where proname in ('kl_bl_counter_key', 'kl_bl_number_taken', 'next_kl_bl_number', 'kl_bl_number_settings', 'set_kl_bl_numbering')
union all
select 'check_3 Kinetic starts at 000000, one series', case when bool_and(s.bl_lane_start = 0 and not s.bl_lane_per_lane) then 'ok' else 'FAIL' end
  from public.company_settings s where public.kl_tenant(s.tenant_id)
union all
select 'check_4 old numbers on bookings are seen as taken', case when public.kl_bl_number_taken(b.tenant_id, 'KLSOHNSA000542') then 'ok' else 'FAIL' end
  from public.bookings b where b.hbl_no = 'KLSOHNSA000542' limit 1;
