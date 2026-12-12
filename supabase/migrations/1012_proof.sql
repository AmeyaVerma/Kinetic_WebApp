-- Rolled-back proof for 1012 (run from supabase/migrations with psql). Made-up bookings, boxes, charges and a staff member; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql
\i 1012_kl_home_approvals_reports.sql

-- Live already has bookings.msds_path (0185); the local harness may not. Inside this transaction only.
alter table public.bookings add column if not exists msds_path text;

-- proof only: a Kinetic staff member with the fleet tick and no money ticks
insert into auth.users (id, email, raw_user_meta_data) values ('78787878-7878-7878-7878-787878787878', 'ops12@kl.test', '{"name": "Proof Home Ops"}');
update public.profiles set status = 'Active', role = 'staff', tenant_id = '346b813c-572d-487a-ba55-e800f04753fd', active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id = '78787878-7878-7878-7878-787878787878';
insert into public.memberships (user_id, tenant_id, role) values ('78787878-7878-7878-7878-787878787878', '346b813c-572d-487a-ba55-e800f04753fd', 'staff');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '78787878-7878-7878-7878-787878787878', k, 'proof 1012'
  from unnest(array['kl.fleet.view', 'kbookings.nvocc_list.view', 'kb.overview.view', 'bookings.list.view']) k on conflict do nothing;

-- Boxes: three at Mundra (two available, one damaged), one at Jebel Ali out with a customer (proof only)
insert into public.containers (tenant_id, container_no, size, container_type, current_port)
select '346b813c-572d-487a-ba55-e800f04753fd', n, '20 FT', 'GP', case when n = 'KLNU1000186' then 'Jebel Ali' else 'Mundra' end
  from unnest(array['KLNU1000139', 'KLNU1000144', 'KLNU1000170', 'KLNU1000186']) n;
-- Bookings: a hazardous export, an export loading 3 boxes at Mundra next week, an import arriving in 3 days
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, container_type, is_test, pol, pod, etd, eta,
                             commodity, hazmat_status, hazmat_details, msds_path, depot_id)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOHAZ12', 'nvocc', 'Export', 'Proof hazard', 1, '20GP', false, 'Mundra', 'Jebel Ali',
        current_date + 9, current_date + 16, 'Paint', 'Haz', '{"unNo": "1263", "imoClass": "3"}', 'proof/msds.pdf',
        (select id from public.empty_depots where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' order by name limit 1)),
       ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVONEED12', 'nvocc', 'Export', 'Proof need', 3, '20GP', false, 'Mundra', 'Hamad',
        current_date + 6, current_date + 14, 'Tiles', null, null, null, null),
       ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOIMP12', 'nvocc', 'Import', 'Proof import', 1, '20GP', false, 'Jebel Ali', 'Nhava Sheva',
        current_date - 4, current_date + 3, 'Glass', null, null, null, null);
insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency)
select b.tenant_id, b.id, x.n, x.t, x.a, 'USD' from public.bookings b,
  (values ('Ocean freight', 'sell', 900), ('Slot cost', 'buy', 600), ('Shipper rebate', 'buy', 50)) x(n, t, a)
 where b.booking_ref = 'KLNVONEED12';

-- ── Admin ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_admin;
do $$ declare r record; begin
  for r in select id, container_no from public.containers where container_no in ('KLNU1000139', 'KLNU1000144', 'KLNU1000170', 'KLNU1000186') loop
    insert into public.container_events (container_id, event, event_at) values (r.id, 'on_hire', now() - interval '10 days');
  end loop;
end $$;
-- KLNU1000170 is shown damaged and KLNU1000186 out with a customer at Jebel Ali; written straight on the rows, proof only
reset role;
update public.containers set fleet_status = 'damaged' where container_no = 'KLNU1000170';
update public.containers set fleet_status = 'empty_out' where container_no = 'KLNU1000186';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_admin;

select 'hazardous approval raised with its booking linked (expect 1 Pending, booking_id set, no amount in payload)' as check,
  count(*) || ' ' || string_agg(status, ',') || ', linked ' || bool_and(booking_id is not null) || ', payload keys ' || string_agg((select string_agg(k, '/') from jsonb_object_keys(payload) k), ',') as result
  from public.approvals where entity_type = 'hazardous_cargo' and entity_ref = 'KLNVOHAZ12';

do $$ begin
  insert into public.cro_documents (tenant_id, booking_id, status, qty, depot_id)
  select tenant_id, id, 'Issued', 1, depot_id from public.bookings where booking_ref = 'KLNVOHAZ12';
  raise notice 'FAIL: CRO issued on a hazardous booking before approval';
exception when others then raise notice 'CRO before hazardous approval refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  insert into public.bls (tenant_id, booking_id, role, lifecycle)
  select tenant_id, id, 'House', 'Approved' from public.bookings where booking_ref = 'KLNVOHAZ12';
  raise notice 'FAIL: HBL approved on a hazardous booking before approval';
exception when others then raise notice 'HBL before hazardous approval refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform public.kl_request_haz_approval(id) from public.bookings where booking_ref = 'KLNVOHAZ12';
  raise notice 'FAIL: a second hazardous approval while one waits';
exception when others then raise notice 'second ask while one waits refused (expect refused): %', sqlerrm; end $$;

update public.approvals set status = 'Approved', decided_by = 'Proof Admin', decided_at = now()
 where entity_type = 'hazardous_cargo' and entity_ref = 'KLNVOHAZ12';
select 'after Admin approval the gate opens (expect null problem)' as check,
  coalesce(public.kl_haz_problem(id), 'null') as result from public.bookings where booking_ref = 'KLNVOHAZ12';
insert into public.cro_documents (tenant_id, booking_id, status, qty, depot_id)
select tenant_id, id, 'Issued', 1, depot_id from public.bookings where booking_ref = 'KLNVOHAZ12';
select 'CRO issued after approval (expect 1)' as check, count(*)::text as result
  from public.cro_documents c join public.bookings b on b.id = c.booking_id where b.booking_ref = 'KLNVOHAZ12' and c.status = 'Issued';

select 'fleet by port, Admin (expect Mundra 2 available / 0 out / 1 M&R / need 4; Jebel Ali 0 / 1 / 0 / 0)' as check,
  string_agg(port || ' ' || available || '/' || out_or_loaded || '/' || mnr || '/' || need, '; ' order by port) as result
  from public.kl_home_fleet(14) where port in ('Mundra', 'Jebel Ali');

select 'next steps (expect KLNVOHAZ12 vgm, its CRO is out; KLNVONEED12 cro; KLNVOIMP12 arrival)' as check,
  string_agg(booking_ref || ' ' || step, '; ' order by booking_ref) as result
  from public.kl_home_steps() where booking_ref in ('KLNVOHAZ12', 'KLNVONEED12', 'KLNVOIMP12');

select 'this month money, Admin (expect USD sell 900, buy 600, rebate 50, profit 250 when the ETD falls this month)' as check,
  coalesce(string_agg(line || ' ' || currency || ' ' || amount, '; '), 'no rows: ETD is next month') as result
  from public.kl_home_money(date_trunc('month', current_date + 6)::date) where section = 'month';

-- ── Staff with the fleet tick, no money ──────────────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '78787878-7878-7878-7878-787878787878', 'role', 'authenticated')::text, true) as acting_as_staff;
select 'staff fleet by port (expect the same counts)' as check,
  string_agg(port || ' ' || available || '/' || out_or_loaded || '/' || mnr || '/' || need, '; ' order by port) as result
  from public.kl_home_fleet(14) where port in ('Mundra', 'Jebel Ali');
select 'staff next steps (expect the same 3 bookings)' as check, count(*)::text as result
  from public.kl_home_steps() where booking_ref in ('KLNVOHAZ12', 'KLNVONEED12', 'KLNVOIMP12');
do $$ begin
  perform * from public.kl_home_money();
  raise notice 'FAIL: staff read the month money';
exception when others then raise notice 'staff money refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform public.kl_request_haz_approval(id) from public.bookings where booking_ref = 'KLNVONEED12';
  raise notice 'FAIL: hazardous approval on a non-hazardous booking';
exception when others then raise notice 'non-hazardous ask refused (expect refused): %', sqlerrm; end $$;

-- ── RKS is untouched ─────────────────────────────────────────────────────────────────────────────────────────────────
reset role;
select 'RKS tenant: Kinetic switch off (expect false)' as check, public.kl_tenant(id)::text as result
  from public.tenants where id <> '346b813c-572d-487a-ba55-e800f04753fd' and name ilike '%rks%' limit 1;

rollback;
