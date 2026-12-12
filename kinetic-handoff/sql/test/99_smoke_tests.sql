-- TEST ONLY. Smoke tests for drafts 001-008 + sample 010 on a local Postgres with test/00 loaded.
-- Run with run_local.sh. Every check raises on failure, so a clean run ends with "ALL SMOKE TESTS PASSED".

\set ON_ERROR_STOP on
set client_min_messages = notice;

create schema if not exists t;
create or replace function t.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('test.uid', coalesce(p::text, ''), false);
  if p is null then execute 'reset role'; else execute 'set role authenticated'; end if;
end $$;
create or replace function t.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FAIL: %', p_label; end if; raise notice 'ok  %', p_label; end $$;
create or replace function t.fails(p_sql text, p_expect text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm ilike '%' || p_expect || '%' then raise notice 'ok  % (refused: %)', p_label, sqlerrm; return; end if;
    raise exception 'FAIL: % raised "%" not "%"', p_label, sqlerrm, p_expect;
  end;
  raise exception 'FAIL: % was not refused', p_label;
end $$;
grant usage on schema t to authenticated; grant execute on all functions in schema t to authenticated;
create table t.ids (k text primary key, v uuid); grant all on t.ids to authenticated;

-- ids from the sample data
insert into t.ids select 'exp', id from public.bookings where direction = 'Export';
insert into t.ids select 'imp', id from public.bookings where direction = 'Import';
insert into t.ids select 'agent', id from public.agents where code = 'GSS';
insert into t.ids select 'party', id from public.parties where code = 'MERT';
insert into t.ids select 'depot', id from public.empty_depots where code = 'SPDY';

-- portal accounts and ticks
insert into public.portal_accounts (user_id, tenant_id, kind, party_id)
values ('00000000-0000-0000-0000-00000000000d','346b813c-572d-487a-ba55-e800f04753fd','customer',(select v from t.ids where k='party'));
insert into public.portal_accounts (user_id, tenant_id, kind, agent_id)
values ('00000000-0000-0000-0000-00000000000e','346b813c-572d-487a-ba55-e800f04753fd','agent',(select v from t.ids where k='agent'));
insert into public.access_grants (tenant_id, user_id, key)
select '346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-0000-0000-00000000000b', k
  from unnest(array['kbookings.nvocc_list.view','kbookings.nvocc_new.use','kl.fleet.view','kl.equipment.use','mnr.jobs.view','mnr.jobs.use',
                    'soa.page.view']) k;   -- soa.page.view ticked on purpose: the restrictive policy must still hide SOA
insert into public.access_grants (tenant_id, user_id, key)
select '346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-0000-0000-00000000000c', k
  from unnest(array['kbookings.nvocc_list.view','kl.amounts.view']) k;

-- ============ 1. Numbering ============
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select booking_ref from public.bookings where id = (select v from t.ids where k='exp')) ~ '^KLNVO2627\d{6}$', 'booking number filled as KLNVO + FY + 6 digits');
select t.ok(public.kl_next_no('KLF') = 'KLF2627000001', 'first KLF number is KLF2627000001');
select t.ok(public.kl_next_no('KLF') = 'KLF2627000002', 'second KLF number is KLF2627000002');
select t.fails($$select public.kl_next_no('XYZ')$$, 'unknown Kinetic prefix', 'unknown prefix refused');
insert into public.bls (tenant_id, booking_id, role, bl_number) values ('346b813c-572d-487a-ba55-e800f04753fd', (select v from t.ids where k='exp'), 'House', null);
select t.ok((select bl_number from public.bls where role='House') ~ '^KLMTD2627\d{6}$', 'HBL number from its own KLMTD series (decision 9)');
select t.ok((select bl_number from public.bls where role='House') <> (select booking_ref from public.bookings where id = (select v from t.ids where k='exp')), 'HBL number is not the booking number');
insert into public.bls (tenant_id, booking_id, role, bl_number) values ('346b813c-572d-487a-ba55-e800f04753fd', (select v from t.ids where k='imp'), 'House', 'KLMTD2627000019');
select t.ok((select bl_number from public.bls where booking_id = (select v from t.ids where k='imp')) = 'KLMTD2627000019', 'an HBL number already set is kept');
delete from public.bls where booking_id = (select v from t.ids where k='imp');
select t.as_user(null);
select t.fails($$update public.bookings set booking_type = 'empty_repo' where id = (select v from t.ids where k='exp')$$, 'bookings_booking_type_chk', 'no empty repositioning booking type (decision 4)');
select t.as_user('00000000-0000-0000-0000-00000000000a');

-- ============ 2. Pickup and moves ============
select t.as_user('00000000-0000-0000-0000-00000000000c');   -- Accounts has no equipment tick
select t.fails($$select public.kl_pickup_box((select v from t.ids where k='exp'), 'CSQU3054383', null, now() - interval '12 days')$$, 'Not allowed', 'Accounts cannot pick up a box');
select t.as_user('00000000-0000-0000-0000-00000000000b');   -- Ops
select t.ok(public.kl_pickup_box((select v from t.ids where k='exp'), 'CSQU 305438 3', null, now() - interval '12 days') is not null, 'Ops picks up CSQU3054383 (spaces ignored)');
select t.fails($$select public.kl_pickup_box((select v from t.ids where k='exp'), 'CSQU3054383', null, now())$$, 'not available', 'same box cannot be picked twice');
select t.ok(public.kl_pickup_box((select v from t.ids where k='exp'), 'MSKU9070323', null, now() - interval '2 days') is not null, 'second box picked');
select t.fails($$select public.kl_pickup_box((select v from t.ids where k='exp'), 'KLNU2001361', null, now())$$, 'already picked up', 'third box refused: CRO is for 2');
select t.ok(public.kl_booking_status((select v from t.ids where k='exp')) = 'Empty out', 'booking status derived: Empty out');
select t.fails($$insert into public.container_events (container_id, event, event_at) select id, 'load', now() from public.containers where container_no='KLNU2001417'$$,
               'not allowed while', 'load on an available box refused');
insert into public.container_events (container_id, event, event_at, port)
select id, 'gate_in_port', now() - interval '1 day', 'INNSA' from public.containers where container_no = 'CSQU3054383';
select t.fails($$insert into public.container_events (container_id, event, event_at) select id, 'load', now() - interval '5 days' from public.containers where container_no='CSQU3054383'$$,
               'before the last recorded move', 'back-dated move before the last one refused');
select t.fails($$insert into public.container_events (container_id, event, event_at) select id, 'off_hire', now() from public.containers where container_no='KLNU2001417'$$,
               'Only Admin', 'off-hire is Admin only');
select t.ok((select fleet_status from public.containers where container_no='CSQU3054383') = 'full_in', 'fleet status follows the event (full_in)');
select t.ok((select status from public.containers where container_no='CSQU3054383') = 'Gate In Full', 'legacy status kept in step');

-- cancel last move
select public.kl_cancel_last_event((select e.id from public.container_events e join public.containers c on c.id = e.container_id
                                    where c.container_no='MSKU9070323' order by e.event_at desc limit 1), 'wrong box picked');
select t.ok((select fleet_status from public.containers where container_no='MSKU9070323') = 'available', 'cancelled pickup puts the box back to available');
select t.fails($$select public.kl_cancel_last_event((select e.id from public.container_events e join public.containers c on c.id=e.container_id
               where c.container_no='CSQU3054383' and e.event='gate_out_depot'), 'x')$$, 'Only the latest', 'only the latest move can be cancelled');

-- hold and release (Admin only, flow doc)
select t.fails($$insert into public.container_events (container_id, event, event_at) select id, 'hold', now() from public.containers where container_no='KLNU2001417'$$, 'Only Admin', 'staff cannot put a box on hold');
select t.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.container_events (container_id, event, event_at) select id, 'hold', now() from public.containers where container_no='KLNU2001417';
select t.fails($$insert into public.container_events (container_id, event, event_at) select id, 'hold', now() from public.containers where container_no='KLNU2001417'$$, 'not allowed', 'a held box cannot be held twice (would lose its earlier status)');
insert into public.container_events (container_id, event, event_at) select id, 'release_hold', now() from public.containers where container_no='KLNU2001417';
select t.ok((select fleet_status from public.containers where container_no='KLNU2001417') = 'available', 'release hold returns to the status before the hold');
select t.ok(public.kl_booking_status((select v from t.ids where k='exp')) = 'Gated in', 'booking status: Gated in once every box is in');

-- ============ 3. Detention ============
select t.as_user('00000000-0000-0000-0000-00000000000b');
select t.ok((select days_used from public.kl_box_clock((select v from t.ids where k='exp')) where container_no='CSQU3054383') = 12, 'export clock: 12 days, start day counted');
select t.ok((select chargeable_days from public.kl_box_clock((select v from t.ids where k='exp')) where container_no='CSQU3054383') = 5, 'export clock: 5 days over 7 free');
select t.fails($$select public.kl_dnd_amount((select v from t.ids where k='exp'), (select id from public.containers where container_no='CSQU3054383'), current_date - 30, current_date)$$,
               'Not allowed', 'Ops cannot see the detention amount');
select t.ok((select count(*) from public.dnd_tariffs) = 0, 'Ops reads no D&D rates (RLS)');
select t.as_user('00000000-0000-0000-0000-00000000000c');   -- Accounts
select t.ok(public.kl_dnd_amount((select v from t.ids where k='exp'), (select id from public.containers where container_no='CSQU3054383'), current_date - 30, current_date) = 150,
            'Accounts sees amount: 5 days x USD 30 = 150');
select t.ok((select count(*) from public.dnd_tariffs) = 4, 'Accounts reads the 4 default tariffs');
select t.ok(public.kl_raise_detention((select v from t.ids where k='exp'), (select id from public.containers where container_no='CSQU3054383')) is not null, 'detention raised once');
select t.fails($$select public.kl_raise_detention((select v from t.ids where k='exp'), (select id from public.containers where container_no='CSQU3054383'))$$,
               'Nothing new to bill', 'second raise refused: no day billed twice');
select t.as_user(null);   -- as the table owner, so only the constraint can stop it
select t.fails($$insert into public.dnd_billing (tenant_id, booking_id, container_id, billed_from, billed_to, chargeable_days, amount)
                 select '346b813c-572d-487a-ba55-e800f04753fd', (select v from t.ids where k='exp'), id, current_date - 3, current_date, 1, 1 from public.containers where container_no='CSQU3054383'$$,
               'dnd_billing_no_double', 'overlapping billed range refused by the database constraint');

-- import clock (decision 2: from discharge)
select t.as_user(null);
update public.containers set fleet_status = 'on_vessel', status = 'Loaded Full' where container_no = 'TGHU1234567';
select t.as_user('00000000-0000-0000-0000-00000000000a');
select public.kl_attach_import_box((select v from t.ids where k='imp'), 'TGHU1234567');
insert into public.container_events (container_id, event, event_at, port) select id, 'discharge', now() - interval '10 days', 'INNSA' from public.containers where container_no='TGHU1234567';
select t.ok((select days_used from public.kl_box_clock((select v from t.ids where k='imp')) where container_no='TGHU1234567') = 11, 'import clock from discharge: 11 days');
select t.ok((select first_charge_date from public.kl_box_clock((select v from t.ids where k='imp')) where container_no='TGHU1234567') = current_date - 3, 'import: first chargeable day = discharge + 7');

-- ============ 4. Money is hidden from staff at database level ============
select t.as_user('00000000-0000-0000-0000-00000000000b');   -- Ops, with soa.page.view ticked on purpose
select t.ok((select count(*) from public.soa_agreements) = 0, 'Ops sees no agency agreement even with the SOA tick');
select t.ok((select count(*) from public.soa_agreement_rates) = 0, 'Ops sees no agreement rates');
select t.ok((select count(*) from public.booking_charges) = 0, 'Ops sees no booking charges');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select count(*) from public.soa_agreements) = 1, 'Admin sees the agreement');

-- ============ 5. Agent SOA ============
insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency)
values ('346b813c-572d-487a-ba55-e800f04753fd', (select v from t.ids where k='exp'), 'Ocean Freight', 'sell', 1000, 'USD');
select t.as_user(null);
update public.bookings set canvassed_by_agent_id = (select v from t.ids where k='agent') where id = (select v from t.ids where k='exp');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok(public.kl_post_commission((select v from t.ids where k='exp')) is not null, 'commission line posted');
select t.ok((select agreed_usd from public.soa_lines where kind='commission') = 25.00, 'commission = 2.5% of USD 1,000 ocean freight');
select t.ok(public.kl_post_commission((select v from t.ids where k='exp')) is null, 'posting again does nothing (event key)');

-- ============ 6. Portals ============
select t.as_user('00000000-0000-0000-0000-00000000000d');   -- customer
select t.ok((select count(*) from public.kl_customer_my_bookings()) = 2, 'customer sees their 2 bookings');
select t.ok((select free_days from public.kl_customer_box_clock((select v from t.ids where k='imp')) limit 1) = 7, 'customer sees free days on their import');
select t.fails($$select * from public.kl_dnd_amount((select v from t.ids where k='exp'), (select id from public.containers limit 1), current_date, current_date)$$, 'Not allowed', 'customer cannot call the amount function');
select t.fails($$select public.kl_portal_request('gate_event', null, '{}'::jsonb)$$, 'not open to customer', 'customer cannot report a gate move');
select t.ok(public.kl_portal_request('waiver', (select v from t.ids where k='imp'), '{"days":3,"reason":"port congestion"}') is not null, 'customer raises a waiver request');
select t.ok((select count(*) from public.soa_lines) = 0, 'customer reads no SOA lines');

select t.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.container_events (container_id, event, event_at, port) select id, 'load', now() - interval '20 hours', 'INNSA' from public.containers where container_no='CSQU3054383';
insert into public.container_events (container_id, event, event_at, port, agent_id) select id, 'discharge', now() - interval '2 hours', 'AEJEA', (select v from t.ids where k='agent') from public.containers where container_no='CSQU3054383';
select t.as_user('00000000-0000-0000-0000-00000000000e');   -- agent
select t.ok(exists (select 1 from public.kl_agent_boxes_at_my_port() where container_no='CSQU3054383'), 'agent sees the box discharged at their port');
select t.ok(not exists (select 1 from public.kl_agent_boxes_at_my_port() where container_no='KLNU2001417'), 'agent does not see a box in Mumbai');
select t.ok((select count(*) from public.kl_agent_my_statement(current_date)) = 0, 'agent sees no statement before Admin publishes');
select t.ok(public.kl_agent_report_gate_move('CSQU3054383', 'gate_out_port', now() - interval '1 hour', 'Jebel Ali T2', 'eir/123.pdf') is not null, 'agent reports gate-out');
select t.ok((select count(*) from public.containers) = 0, 'agent cannot read the containers table directly');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select fleet_status from public.containers where container_no='CSQU3054383') = 'discharged', 'a portal report does not change the box by itself');
select public.kl_decide_portal_request((select id from public.approvals where entity_type='portal_gate_event'), true);
select t.ok((select fleet_status from public.containers where container_no='CSQU3054383') = 'full_out', 'staff accept applies the gate move');
select t.as_user(null);
update public.soa_months set published_to_agent_at = now();
select t.as_user('00000000-0000-0000-0000-00000000000e');
select t.ok((select count(*) from public.kl_agent_my_statement(current_date)) = 1, 'agent sees the published statement line');
select t.ok(public.kl_agent_dispute_soa_line((select line_id from public.kl_agent_my_statement(current_date) limit 1), 'rate should be 2%') is not null, 'agent disputes a line');

-- ============ 7. M&R ============
select t.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.mnr_jobs (id, tenant_id, container_no, stage) values ('J1', '346b813c-572d-487a-ba55-e800f04753fd', 'KLNU2002882', 'estimate');
insert into public.mnr_estimates (tenant_id, job_id, container_id, estimate_ref)
select '346b813c-572d-487a-ba55-e800f04753fd', 'J1', id, 'SPDY-881' from public.containers where container_no='KLNU2002882';
insert into public.mnr_estimate_lines (estimate_id, line_no, location_code, component, damage_code, repair_code, labour_hours, responsibility)
select id, 1, 'DB1N', 'PAA', 'DT', 'RP', 2, 'user' from public.mnr_estimates;
insert into public.mnr_estimate_line_costs (line_id, tenant_id, labour_amount, material_amount)
select id, '346b813c-572d-487a-ba55-e800f04753fd', 1200, 3400 from public.mnr_estimate_lines;
select t.as_user('00000000-0000-0000-0000-00000000000b');   -- Ops with M&R ticks
select t.ok((select count(*) from public.mnr_estimate_lines) = 1, 'M&R staff see repair lines');
select t.ok((select count(*) from public.mnr_estimate_line_costs) = 0, 'M&R staff see no amounts');
select t.ok(public.kl_mnr_send_for_approval((select id from public.mnr_estimates)) is not null, 'MNR sends the estimate to Admin');
select t.fails($$select public.kl_mnr_decide((select id from public.mnr_estimates), true)$$, 'Only Admin', 'staff cannot approve an estimate');
select t.ok((select payload::text from public.approvals where entity_type='mnr_estimate') !~ '4600|3400|1200', 'no amount copied into the approval');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select public.kl_mnr_decide((select id from public.mnr_estimates), true);
select t.ok((select stage from public.mnr_estimates) = 'in_repair', 'Admin approves: estimate goes to repair');

-- ============ 8. Import slabs on the standard free days (decision 2) ============
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok(public.kl_dnd_amount((select v from t.ids where k='imp'), (select id from public.containers where container_no='TGHU1234567'), current_date - 30, current_date) = 120,
            'import, 7 free days: days 8 to 11 billed at the 1st week rate (4 x 30)');
select t.as_user(null);
insert into public.approvals (id, tenant_id, entity_type, entity_id, summary, requested_by, status)
values ('00000000-0000-0000-0000-0000000000f1', '346b813c-572d-487a-ba55-e800f04753fd', 'dnd_override', 'MERT', '14 free days on imports', 'test', 'Approved');
insert into public.dnd_customer_overrides (tenant_id, party_id, direction, free_days, valid_from, approval_id)
values ('346b813c-572d-487a-ba55-e800f04753fd', (select v from t.ids where k='party'), 'Import', 14, date '2026-01-01', '00000000-0000-0000-0000-0000000000f1');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select free_days from public.kl_box_clock((select v from t.ids where k='imp')) where container_no='TGHU1234567') = 14, 'import override: 14 free days');
select t.ok((select slab_base_days from public.kl_box_clock((select v from t.ids where k='imp')) where container_no='TGHU1234567') = 7, 'import slabs still count on the 7 standard free days');
select t.ok(public.kl_dnd_amount((select v from t.ids where k='imp'), (select id from public.containers where container_no='TGHU1234567'), current_date - 30, current_date) = 0,
            'import override: nothing billed inside 14 free days');
select t.as_user('00000000-0000-0000-0000-00000000000d');
select t.ok((select rate_from_first_charge from public.kl_customer_box_clock((select v from t.ids where k='imp')) limit 1) = 40,
            'import, 14 free days: first billed day is at the 2nd week rate (40)');
select t.as_user('00000000-0000-0000-0000-00000000000a');
select t.ok((select chargeable_days from public.kl_box_clock((select v from t.ids where k='exp')) where container_no='CSQU3054383') = 5, 'export unchanged: slabs after the free days');

select t.as_user(null);
select 'ALL SMOKE TESTS PASSED' as result;
