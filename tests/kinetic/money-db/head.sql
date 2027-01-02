-- The shared start of the money tests: people, made-up money, switches. Everything is rolled back.
\ir ../release-rule-db/head.sql
begin;
\ir seed.sql
create or replace function pg_temp.is(what text, got text, want text) returns text language sql as $$ select case when got is not distinct from want then 'PASS ' else 'FAIL ' end || what || ' [' || coalesce(got, 'nothing') || case when got is distinct from want then ', wanted ' || coalesce(want, 'nothing') else '' end || ']' $$;
create or replace function pg_temp.sw(k text, v boolean) returns void language plpgsql as $$ begin perform pg_temp.pg(); update public.kl_settings set value = to_jsonb(v) where key = k; end $$;
create or replace function pg_temp.rks(n text) returns void language sql as $$ select pg_temp.become(case n when 'sud' then 'be7d3715-3883-4584-82d2-323e96d64cc8' when 'chi' then '0137b53c-1264-43df-82ca-938a564fc977' when 'sid' then '594349ec-eea9-40e1-82c9-3cf75ec36ac2' end, '1aca8f16-a17c-4a99-96a9-a67302d0a430') $$;
insert into pg_temp.t values ('x1', '00000000-0000-4000-8000-0000000003b1'), ('m1', '00000000-0000-4000-8000-0000000003b2');
select pg_temp.pg();
-- 4083: profit counts only once the booking is closed. The four bookings closed on 25 March 2031, and the sell typed on the import (USD 1,000, what the agent collected). By hand, dollar rate 80:
--   X1 freight 200,000 - slot 80,000 = 120,000, local 56,400 - 33,800 = 22,600: 142,600.  M1 freight 80,000 - slot typed 48,000 = 32,000, local 33,000 - 22,200 = 10,800: 42,800
--   F1 freight USD 600 = 48,000, local 100,000 - 40,000 = 60,000: 108,000.  F2 freight 2 x USD 200 = 32,000, local 60,000 - 25,000 = 35,000: 67,000
create or replace function pg_temp.shut() returns void language plpgsql as $$ begin
  perform pg_temp.pg(); set local session_replication_role = replica;
  insert into public.booking_milestones (booking_id, tenant_id, key, completed_at) select b.id, b.tenant_id, 'lc_close', '2031-03-25 12:00+05:30' from public.bookings b where b.booking_ref in ('TM-X1', 'TM-M1');
  insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) select b.tenant_id, b.id, 'Ocean freight', 'sell', 1000, 'USD' from public.bookings b where b.booking_ref = 'TM-M1';
  update public.ff_shipments set closed_at = '2031-03-25 12:00+05:30' where ref in ('TM-F1', 'TM-F2'); set local session_replication_role = origin; end $$;
