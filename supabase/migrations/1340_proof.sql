-- 1340 proof (read-only). Run before and after 1340_kl_booking_party_ticks.sql.
select 1 as check_no, 'bookings tick columns present' as what,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'bookings'
          and column_name in ('consignee_to_order', 'notify_same_as_consignee')) as got,
       'before 0, after 2' as expect
union all
select 2, 'tick columns that allow null',
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'bookings'
          and column_name in ('consignee_to_order', 'notify_same_as_consignee') and is_nullable = 'YES'),
       'before 0, after 0'
union all
select 3, 'bookings rows (any company), unchanged by this file',
       (select count(*) from public.bookings), 'before 5 on 17 Dec 2026, after the same';
