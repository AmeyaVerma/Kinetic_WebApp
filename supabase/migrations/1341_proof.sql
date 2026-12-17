-- 1341 proof (read-only). Run after 1340, before and after 1341_kl_booking_party_ticks_data.sql.
-- Live on 17 Dec 2026: 5 bookings, all Kinetic; 0 say To order, 5 say Same as consignee.
with kl as (select * from public.bookings where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd')
select 1 as check_no, 'Kinetic bookings saying To order without the tick' as what,
       (select count(*) from kl where consignee ~* '^\s*to\s+order\s*$' and not consignee_to_order) as got, 'before 0, after 0' as expect
union all
select 2, 'Kinetic bookings saying Same as consignee without the tick',
       (select count(*) from kl where notify_party ~* '^\s*same\s+as\s+consignee\s*$' and not notify_same_as_consignee), 'before 5, after 0'
union all
select 3, 'Kinetic bookings with Same as consignee ticked',
       (select count(*) from kl where notify_same_as_consignee), 'before 0, after 5'
union all
select 4, 'other companies'' bookings with either tick on',
       (select count(*) from public.bookings where tenant_id <> '346b813c-572d-487a-ba55-e800f04753fd' and (consignee_to_order or notify_same_as_consignee)),
       'before 0, after 0'
union all
select 5, 'rows recorded for undo (_fix_1341)',
       case when to_regclass('public._fix_1341') is null then null else (select count(*) from public._fix_1341) end,
       'before: null (no table), after 5';
