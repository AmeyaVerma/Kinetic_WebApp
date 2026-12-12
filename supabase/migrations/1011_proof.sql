-- Rolled-back proof for 1011 (run from supabase/migrations with psql). Made-up boxes, bookings, leases and a staff member; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql
\i 1011_kl_box_balance_leasing.sql

-- proof only: a Kinetic staff member with the fleet tick (no money)
insert into auth.users (id, email, raw_user_meta_data) values ('77777777-7777-7777-7777-777777777777', 'ops11@kl.test', '{"name": "Proof Fleet Ops"}');
update public.profiles set status = 'Active', role = 'staff', tenant_id = '346b813c-572d-487a-ba55-e800f04753fd', active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id = '77777777-7777-7777-7777-777777777777';
insert into public.memberships (user_id, tenant_id, role) values ('77777777-7777-7777-7777-777777777777', '346b813c-572d-487a-ba55-e800f04753fd', 'staff');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '77777777-7777-7777-7777-777777777777', k, 'proof 1011'
  from unnest(array['kl.fleet.view', 'kl.equipment.use', 'kl.amounts.view']) k on conflict do nothing;

-- Eight own boxes at Nhava Sheva, two at Mundra, one export booking loading 4 x 20GP at Mundra next week (proof only)
insert into public.containers (tenant_id, container_no, size, container_type, current_port)
select '346b813c-572d-487a-ba55-e800f04753fd', n, '20 FT', 'GP', case when n in ('KLNU1000150', 'KLNU1000165') then 'Mundra' else 'Nhava Sheva' end
  from unnest(array['KLNU1000036', 'KLNU1000041', 'KLNU1000057', 'KLNU1000062', 'KLNU1000078', 'KLNU1000083', 'KLNU1000099', 'KLNU1000102',
                    'KLNU1000150', 'KLNU1000165']) n;
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, container_type, is_test, pol, pod, etd, eta)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOBAL1', 'nvocc', 'Export', 'Proof balance', 4, '20GP', true, 'Mundra', 'Jebel Ali',
        current_date + 5, current_date + 12);

-- ── Admin ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_admin;
do $$ declare r record; begin
  for r in select id from public.containers where container_no like 'KLNU1000%' and fleet_status is null loop
    insert into public.container_events (container_id, event, event_at) values (r.id, 'on_hire', now() - interval '10 days');
  end loop;
end $$;

select 'balance before the move (expect Mundra 20GP 2 / 0 / 4 / -2, Nhava Sheva 20GP 8 / 0 / 0 / 8)' as check,
  string_agg(port || ' ' || size_group || ' ' || available || ' / ' || due_back || ' / ' || booked_out || ' / ' || balance, '; ' order by port) as result
  from public.kl_box_balance(14) where port in ('Mundra', 'Nhava Sheva');

-- Empty move: three boxes Nhava Sheva → Mundra, slot USD 160 a box at 84.2, depot and haulage ₹27,000
select public.kl_empty_move_create('Nhava Sheva', 'Mundra', array['KLNU 100003 6', 'KLNU1000041', 'klnu1000057'], 'SSL', 'SSL BHARAT', '27',
       current_date, current_date + 3, 160, 'usd', 84.2, 27000, 'proof') is not null as move_created;
do $$ begin
  perform public.kl_empty_move_create('Nhava Sheva', 'Mundra', array['KLNU1000036'], null, null, null, null, null, null, null, null, null, null);
  raise notice 'FAIL: a box on a move went on a second one';
exception when others then raise notice 'box already on a move refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform public.kl_empty_move_create('Mundra', 'Mundra', array['KLNU1000150'], null, null, null, null, null, null, null, null, null, null);
  raise notice 'FAIL: same port allowed';
exception when others then raise notice 'same port refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform public.kl_empty_move_create('Mundra', 'Nhava Sheva', array['KLNU1000062'], null, null, null, null, null, null, null, null, null, null);
  raise notice 'FAIL: box at the wrong port allowed';
exception when others then raise notice 'box at another port refused (expect refused): %', sqlerrm; end $$;
select 'move cost (expect 3 boxes, 3 x 160 x 84.2 + 27000 = 67416.00, planned)' as check,
  boxes || ' boxes, ' || cost_inr || ', ' || status as result from public.kl_empty_moves_list() where from_port = 'Nhava Sheva';

select public.kl_empty_move_sail(id, now() - interval '2 days') from public.kl_empty_moves where from_port = 'Nhava Sheva' and status = 'planned';
select 'after sailing (expect 3 on_vessel, no booking)' as check,
  count(*) filter (where fleet_status = 'on_vessel' and current_booking_id is null) || ' on_vessel' as result
  from public.containers where container_no in ('KLNU1000036', 'KLNU1000041', 'KLNU1000057');
select 'balance while sailing (expect Mundra 2 / 3 / 4 / 1, Nhava Sheva 5 / 0 / 0 / 5)' as check,
  string_agg(port || ' ' || available || ' / ' || due_back || ' / ' || booked_out || ' / ' || balance, '; ' order by port) as result
  from public.kl_box_balance(14) where port in ('Mundra', 'Nhava Sheva');
do $$ begin
  insert into public.container_events (container_id, event, event_at)
  select id, 'repo_in', now() from public.containers where container_no = 'KLNU1000062';
  raise notice 'FAIL: repo_in on a box not on a move';
exception when others then raise notice 'repo_in off a move refused (expect refused): %', sqlerrm; end $$;

select public.kl_empty_move_arrive(id, now() - interval '1 hour', null) from public.kl_empty_moves where from_port = 'Nhava Sheva' and status = 'sailed';
select 'after arrival (expect 3 available at Mundra)' as check,
  count(*) filter (where fleet_status = 'available' and current_port = 'Mundra') || ' available at Mundra' as result
  from public.containers where container_no in ('KLNU1000036', 'KLNU1000041', 'KLNU1000057');
select 'box history (expect on_hire, repo_out, repo_in)' as check, string_agg(e.event, ', ' order by e.event_at) as result
  from public.container_events e join public.containers c on c.id = e.container_id where c.container_no = 'KLNU1000041';

-- Leases
select public.kl_lease_save(null, 'in', 'Proof Triton Box Leasing', '20GP', 2, 0.85, 'usd', current_date - 3, current_date + 90, 'Nhava Sheva', null) is not null as lease_in;
select public.kl_lease_save(null, 'out', 'Proof Sea Hawk Lines', '20GP', 1, 1.10, 'USD', current_date - 2, current_date + 7, 'Nhava Sheva', null) is not null as lease_out;
select 'lease refs (expect KL-LI-001 in, KL-LO-001 out)' as check, string_agg(ref || ' ' || direction, ', ' order by ref) as result from public.kl_leases;

select public.kl_lease_add_box((select id from public.kl_leases where ref = 'KL-LI-001'), 'TRIU 500001 1', now() - interval '3 days', '20 FT', 'GP', null);
do $$ begin
  perform public.kl_lease_add_box((select id from public.kl_leases where ref = 'KL-LI-001'), 'TRIU5000010', now(), '20 FT', 'GP', null);
  raise notice 'FAIL: bad check digit allowed';
exception when others then raise notice 'bad box number refused (expect refused): %', sqlerrm; end $$;
select public.kl_lease_add_box((select id from public.kl_leases where ref = 'KL-LI-001'), 'TRIU5000027', now() - interval '3 days', '20 FT', 'GP', null);
do $$ begin
  perform public.kl_lease_add_box((select id from public.kl_leases where ref = 'KL-LI-001'), 'TRIU5000032', now(), '20 FT', 'GP', null);
  raise notice 'FAIL: third box on a two-box lease';
exception when others then raise notice 'over the agreed boxes refused (expect refused): %', sqlerrm; end $$;
select 'leased-in boxes (expect 2 available, owner Proof Triton, hire cost 0.85 USD KL-LI-001)' as check,
  count(*) filter (where c.fleet_status = 'available') || ' available, ' || min(c.owner) || ', ' || min(h.per_diem) || ' ' || min(h.currency) || ' ' || min(h.lease_ref) as result
  from public.containers c join public.container_hire_costs h on h.container_id = c.id where c.container_no like 'TRIU%';

select public.kl_lease_add_box((select id from public.kl_leases where ref = 'KL-LO-001'), 'KLNU1000062', now() - interval '2 days', null, null, null);
select 'leased-out box (expect leased_out)' as check, fleet_status as result from public.containers where container_no = 'KLNU1000062';
select 'balance with a lease ending in the window (expect Nhava Sheva 6 / 1 / 0 / 7: 4 own + 2 leased in available, 1 due back)' as check,
  string_agg(port || ' ' || available || ' / ' || due_back || ' / ' || booked_out || ' / ' || balance, '; ') as result
  from public.kl_box_balance(14) where port = 'Nhava Sheva';
do $$ begin
  perform public.kl_lease_end((select id from public.kl_leases where ref = 'KL-LO-001'), 'done');
  raise notice 'FAIL: ended with a box still out';
exception when others then raise notice 'end with boxes on it refused (expect refused): %', sqlerrm; end $$;
select public.kl_lease_remove_box((select id from public.kl_leases where ref = 'KL-LO-001'), 'KLNU1000062', now() - interval '1 hour', null);
select public.kl_lease_end((select id from public.kl_leases where ref = 'KL-LO-001'), 'Returned');
select 'lease out ended, box back (expect ended, empty_returned)' as check,
  (select status from public.kl_leases where ref = 'KL-LO-001') || ', ' || (select fleet_status from public.containers where container_no = 'KLNU1000062') as result;

select public.kl_lease_remove_box((select id from public.kl_leases where ref = 'KL-LI-001'), 'TRIU5000011', now() - interval '1 hour', null);
select 'off-hired (expect off_hire, off-hire date set)' as check,
  c.fleet_status || ', ' || (h.off_hire_date is not null) as result
  from public.containers c join public.container_hire_costs h on h.container_id = c.id where c.container_no = 'TRIU5000011';
select 'lease list (expect KL-LI-001 1 box now, cost to date > 0)' as check, ref || ' ' || boxes_now || ' box now, cost ' || (cost_to_date > 0) as result
  from public.kl_leases_list() where ref = 'KL-LI-001';

-- ── Staff with fleet and amounts ticks: nothing here (lease rates and move cost are profit) ─────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '77777777-7777-7777-7777-777777777777', 'role', 'authenticated')::text, true) as acting_as_staff;
select 'staff read leases (expect 0 rows)' as check, count(*)::text as result from public.kl_leases;
select 'staff read empty moves (expect 0 rows)' as check, count(*)::text as result from public.kl_empty_moves;
do $$ begin
  perform * from public.kl_box_balance(14);
  raise notice 'FAIL: staff saw the balance';
exception when others then raise notice 'staff balance refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform * from public.kl_leases_list();
  raise notice 'FAIL: staff saw the leases';
exception when others then raise notice 'staff leases refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform public.kl_lease_save(null, 'in', 'X', null, null, 1, 'USD', current_date, null, null, null);
  raise notice 'FAIL: staff made a lease';
exception when others then raise notice 'staff lease refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  insert into public.container_events (container_id, event, event_at)
  select id, 'repo_out', now() from public.containers where container_no = 'KLNU1000150';
  raise notice 'FAIL: staff recorded an empty move';
exception when others then raise notice 'staff repo_out refused (expect refused): %', sqlerrm; end $$;

rollback;
