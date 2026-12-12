-- Rolled-back proof for 1010 (run from supabase/migrations with psql). Made-up party, agent, portal users, boxes and
-- bookings; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql
\i 1005_kl_dnd.sql
\i 1006_kl_bl_do_release.sql
\i 1009_kl_agency_agreements_settlement.sql
\i 1010_kl_portal_rpcs.sql

-- proof only: a customer portal user, an agent portal user and a staff member without the portal tick
insert into auth.users (id, email, raw_user_meta_data) values
 ('44444444-4444-4444-4444-444444444444', 'cust@kl.test', '{"name": "Proof Kavita"}'),
 ('55555555-5555-5555-5555-555555555555', 'agent@kl.test', '{"name": "Proof Faisal"}'),
 ('66666666-6666-6666-6666-666666666666', 'ops10@kl.test', '{"name": "Proof Ops Ten"}');
update public.profiles set status = 'Active', role = case when id = '66666666-6666-6666-6666-666666666666' then 'staff' else 'customer' end,
       tenant_id = '346b813c-572d-487a-ba55-e800f04753fd', active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id in ('44444444-4444-4444-4444-444444444444', '55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666');
update public.profiles set role = 'agent' where id = '55555555-5555-5555-5555-555555555555';
insert into public.memberships (user_id, tenant_id, role) values ('66666666-6666-6666-6666-666666666666', '346b813c-572d-487a-ba55-e800f04753fd', 'staff');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '66666666-6666-6666-6666-666666666666', k, 'proof 1010'
  from unnest(array['kbookings.nvocc_list.view', 'kb.shipment.view']) k on conflict do nothing;

insert into public.parties (tenant_id, display_name, legal_name, party_type) values
 ('346b813c-572d-487a-ba55-e800f04753fd', 'Proof Meridian Tiles', 'Proof Meridian Tiles Ltd', 'Local'),
 ('346b813c-572d-487a-ba55-e800f04753fd', 'Proof Other Customer', 'Proof Other Customer Ltd', 'Local');
insert into public.agents (tenant_id, code, name, country, ports_covered, status)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'GS', 'Proof Gulf Star', 'AE', array['Jebel Ali'], 'Active');
insert into public.portal_accounts (user_id, tenant_id, kind, party_id, agent_id) values
 ('44444444-4444-4444-4444-444444444444', '346b813c-572d-487a-ba55-e800f04753fd', 'customer', (select id from public.parties where display_name = 'Proof Meridian Tiles'), null),
 ('55555555-5555-5555-5555-555555555555', '346b813c-572d-487a-ba55-e800f04753fd', 'agent', null,
  (select id from public.agents where name = 'Proof Gulf Star'));

insert into public.containers (tenant_id, container_no, size, container_type, current_port)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNU1000015', '20 FT', 'GP', 'Nhava Sheva'),
       ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNU1000020', '20 FT', 'GP', 'Nhava Sheva');
-- PORT1: the customer's import (Jebel Ali to Nhava Sheva). PORT2: another customer's export to Jebel Ali, Gulf Star is POD agent.
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_id, booking_party_name, consignee, container_qty, is_test, pol, pod, etd, eta, pod_agent_id)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOPORT1', 'nvocc', 'Import', (select id::text from public.parties where display_name = 'Proof Meridian Tiles'),
        'Proof Meridian Tiles', 'Proof Meridian Tiles Ltd', 1, false, 'Jebel Ali', 'Nhava Sheva', now() - interval '12 days', now() - interval '4 days', null),
       ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOPORT2', 'nvocc', 'Export', (select id::text from public.parties where display_name = 'Proof Other Customer'),
        'Proof Other Customer', E'Proof Arvind Ceramics\nDubai', 1, false, 'Nhava Sheva', 'Jebel Ali', now() - interval '10 days', now() - interval '3 days',
        (select id from public.agents where name = 'Proof Gulf Star'));
insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at)
select b.tenant_id, b.id, c.id, '20GP', now() - interval '10 days' from public.bookings b, public.containers c
 where (b.booking_ref, c.container_no) in (('KLNVOPORT1', 'KLNU1000015'), ('KLNVOPORT2', 'KLNU1000020'));
insert into public.bls (tenant_id, booking_id, role, bl_type, status, lifecycle)
select tenant_id, id, 'House', 'Draft', 'Draft', 'Awaiting approval' from public.bookings where booking_ref = 'KLNVOPORT1';
insert into public.invoices (tenant_id, series, booking_id, type, doc_kind, status, invoice_no, invoice_date, currency, grand_total, locked_at, party_id)
select tenant_id, 'KLINV', id, 'AR', 'Tax Invoice', 'Issued', 'KLINVPROOF1', current_date - 2, 'INR', 184620, now(), booking_party_id::uuid
  from public.bookings where booking_ref = 'KLNVOPORT1';
insert into public.invoices (tenant_id, series, booking_id, type, doc_kind, status, invoice_no, invoice_date, currency, grand_total, party_id)
select tenant_id, 'KLINV', id, 'AR', 'Tax Invoice', 'Draft', 'KLINVPROOFDRAFT', current_date, 'INR', 999, booking_party_id::uuid
  from public.bookings where booking_ref = 'KLNVOPORT1';

-- ── Admin moves both boxes to discharge ──────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_admin;
do $$
declare e record; c record;
begin
  for c in select x.id, bc.booking_id from public.containers x join public.booking_containers bc on bc.container_id = x.id
            where x.container_no in ('KLNU1000015', 'KLNU1000020') loop
    for e in select * from (values ('on_hire', 11, null), ('gate_out_depot', 10, null), ('gate_in_port', 9, null), ('load', 8, null), ('discharge', 4, 'POD')) v(ev, d, port) order by d desc loop
      insert into public.container_events (container_id, event, event_at, booking_id, port)
      values (c.id, e.ev, now() - (e.d || ' days')::interval, case when e.ev <> 'on_hire' then c.booking_id end, e.port);
    end loop;
  end loop;
end $$;
update public.containers set current_port = 'Jebel Ali' where container_no = 'KLNU1000020' and current_port = 'POD';
select container_no, fleet_status, current_port from public.containers where container_no like 'KLNU10000%' order by 1;

-- agent statement GS-SOA-2611, already sent (made up, as the 1009 proof built one)
reset role;
insert into public.kl_settlements (tenant_id, agent_id, month, ref, currency, status, sent_at)
values ('346b813c-572d-487a-ba55-e800f04753fd', (select id from public.agents where name = 'Proof Gulf Star'), '2026-11-01', 'GS-SOA-2611', 'USD', 'sent', now());
insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, what, agent_collected, kinetic_due, agent_due, event_key)
select '346b813c-572d-487a-ba55-e800f04753fd', s.id, (select id from public.bookings where booking_ref = 'KLNVOPORT2'), x.k, 'Import', x.w, x.c, x.kd, x.ad, 'proof:' || x.k
  from public.kl_settlements s, (values ('freight_collect', 'Freight collect', 2100, 2100, null), ('handling', 'Handling 2 x USD 15', null, null, 30),
                                        ('dnd_share', 'Detention 4 days', 240, 168, null)) x(k, w, c, kd, ad)
 where s.ref = 'GS-SOA-2611';
insert into public.kl_settlements (tenant_id, agent_id, month, ref, currency, status)
values ('346b813c-572d-487a-ba55-e800f04753fd', (select id from public.agents where name = 'Proof Gulf Star'), '2026-12-01', 'GS-SOA-2612', 'USD', 'draft');
select set_config('app.dnd_line', (select id::text from public.kl_settlement_lines where kind = 'dnd_share'), true) is not null as line_noted,
       set_config('app.soa_sent', (select id::text from public.kl_settlements where ref = 'GS-SOA-2611'), true) is not null,
       set_config('app.soa_draft', (select id::text from public.kl_settlements where ref = 'GS-SOA-2612'), true) is not null;
set local role authenticated;

-- ── Customer portal ──────────────────────────────────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'role', 'authenticated')::text, true) as acting_as_customer;
select kind, party_name from public.kl_portal_me();
select booking_ref, direction, status, boxes, next_step from public.kl_customer_my_bookings();
select public.kl_portal_request('bl_approve', (select id from public.bookings where booking_ref = 'KLNVOPORT1'), '{"note": "HBL draft looks right"}') is not null as hbl_approved_by_customer;
select booking_ref, next_step from public.kl_customer_my_bookings();
select number, status, total from public.kl_customer_invoices(null);          -- the locked invoice only, not the draft
select container_no, days_used, free_days, free_left from public.kl_customer_box_clock((select id from public.bookings where booking_ref = 'KLNVOPORT1'));
select count(*) as boxes_with_me from public.kl_customer_boxes_with_me();
select (public.kl_customer_booking((select id from public.bookings where booking_ref = 'KLNVOPORT1')))->>'status' as p02_status;
do $$ begin
  perform public.kl_customer_booking((select id from public.bookings where booking_ref = 'KLNVOPORT2'));
  raise exception 'FAIL: customer read another customer''s booking';
exception when insufficient_privilege then raise notice 'ok: other customer''s booking refused';
end $$;
do $$ begin
  perform * from public.kl_agent_boxes_at_my_port();
  raise exception 'FAIL: customer read the agent list';
exception when insufficient_privilege then raise notice 'ok: agent screens refused to a customer';
end $$;
-- payment proof: the amount key is dropped
select public.kl_portal_request('payment_proof', (select id from public.bookings where booking_ref = 'KLNVOPORT1'),
       '{"reference": "NEFT 1234", "file_name": "receipt.pdf", "amount": 184620, "note": "Paid today"}') is not null as payment_proof_sent;
select type, payload ? 'amount' as has_amount, payload->>'reference' from public.kl_portal_my_requests() where type = 'payment_proof';
select public.kl_portal_request('do_request', (select id from public.bookings where booking_ref = 'KLNVOPORT1'), '{"note": "CHA Om Sai Clearing"}') is not null as do_requested;
do $$ begin
  perform public.kl_portal_request('do_request', (select id from public.bookings where booking_ref = 'KLNVOPORT1'), '{}');
  raise exception 'FAIL: second DO request accepted';
exception when raise_exception then raise notice 'ok: %', sqlerrm;
end $$;
do $$ begin
  perform public.kl_portal_request('gate_event', null, '{}');
  raise exception 'FAIL: customer raised an agent request';
exception when raise_exception then raise notice 'ok: %', sqlerrm;
end $$;
select public.kl_portal_request_booking('{"direction": "Export", "pol": "Nhava Sheva", "pod": "Jebel Ali", "containerQty": "2", "containerType": "20GP",
       "commodity": "Ceramic floor tiles", "readyDate": "2026-12-16", "weightPerBoxKg": "24000", "sellRate": "900"}') is not null as booking_requested;
select payload ? 'sellRate' as rate_kept from public.booking_requests order by created_at desc limit 1;

-- ── Agent portal ─────────────────────────────────────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '55555555-5555-5555-5555-555555555555', 'role', 'authenticated')::text, true) as acting_as_agent;
select kind, agent_name, ports from public.kl_portal_me();
select container_no, fleet_status, booking_ref, consignee, last_event, free_left from public.kl_agent_boxes_at_my_port();
select booking_ref, status from public.kl_agent_my_bookings();
select public.kl_agent_report_gate_move('KLNU 100002 0', 'gate_out_port', now() - interval '1 day', null, null, 'EIR_out.pdf', 'Delivered to consignee') is not null as move_sent;
select public.kl_agent_report_gate_move('KLNU1000020', 'gate_in_port', now() - interval '2 hours', null, null, null, 'wrong') is not null as clash_sent;
select payload->>'event' ev, payload->>'not_matched' not_matched from public.kl_portal_my_requests() where type = 'gate_event' order by requested_at;
do $$ begin
  perform public.kl_agent_report_gate_move('KLNU1000015', 'gate_out_port', now(), null, null, 'x.pdf', null);
  raise exception 'FAIL: agent reported a box not at their port';
exception when insufficient_privilege then raise notice 'ok: %', sqlerrm;
end $$;
select ref, status, lines, kinetic_due, agent_due from public.kl_agent_statements();   -- the sent one only
select public.kl_agent_answer_line(current_setting('app.dnd_line')::uuid, false, 'Returned on day 6, not day 9');
select agent_says from public.kl_agent_statement_lines(current_setting('app.soa_sent')::uuid) where kind = 'dnd_share';
select count(*) as dispute_requests from public.kl_portal_my_requests() where type = 'soa_dispute' and status = 'Pending';
select public.kl_agent_answer_line(current_setting('app.dnd_line')::uuid, true, null);   -- withdraw
select status, reject_reason from public.kl_portal_my_requests() where type = 'soa_dispute';
select public.kl_agent_answer_line(current_setting('app.dnd_line')::uuid, false, 'Returned on day 6');
select public.kl_agent_dispute_note(current_setting('app.dnd_line')::uuid, 'Gate-in EIR attached');
select public.kl_agent_confirm_statement(current_setting('app.soa_sent')::uuid);
select kind, agent_says, dispute_note from public.kl_agent_statement_lines(current_setting('app.soa_sent')::uuid) order by kind;
do $$ begin
  perform * from public.kl_agent_statement_lines(current_setting('app.soa_draft')::uuid);
  raise exception 'FAIL: agent read a draft statement';
exception when insufficient_privilege then raise notice 'ok: draft statement hidden from the agent';
end $$;

-- ── Staff without the portal tick ────────────────────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '66666666-6666-6666-6666-666666666666', 'role', 'authenticated')::text, true) as acting_as_staff;
do $$ begin
  perform public.kl_decide_portal_request((select id from public.approvals where entity_type = 'portal_gate_event' and status = 'Pending' order by requested_at limit 1), true, null);
  raise exception 'FAIL: staff without the tick decided a portal request';
exception when insufficient_privilege then raise notice 'ok: staff without kl.portal_requests.use refused';
end $$;
do $$ begin
  perform * from public.kl_customer_my_bookings();
  raise exception 'FAIL: staff used the customer portal';
exception when insufficient_privilege then raise notice 'ok: portal functions refuse staff';
end $$;

-- ── Admin decides on K21 ─────────────────────────────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_admin;
select public.kl_decide_portal_request((select id from public.approvals where entity_type = 'portal_gate_event' and payload->>'event' = 'gate_out_port'), true, null);
select container_no, fleet_status from public.containers where container_no = 'KLNU1000020';
select public.kl_decide_portal_request((select id from public.approvals where entity_type = 'portal_bl_approve'), true, null);
select lifecycle from public.bls;
select public.kl_decide_portal_request((select id from public.approvals where entity_type = 'portal_gate_event' and payload->>'event' = 'gate_in_port'), false, 'Box is with the consignee');
do $$ begin
  perform public.kl_decide_portal_request((select id from public.approvals where entity_type = 'portal_do_request'), false, '');
  raise exception 'FAIL: reject without a reason';
exception when raise_exception then raise notice 'ok: %', sqlerrm;
end $$;
select public.kl_decide_portal_request((select id from public.approvals where entity_type = 'portal_soa_dispute' and status = 'Pending'), false, 'Depot EIR shows day 9');
select admin_reply from public.kl_settlement_lines where kind = 'dnd_share';
select public.kl_decide_portal_request((select id from public.approvals where entity_type = 'booking_request' and status = 'Pending'), true, null);
reset role;
select r.status, b.module, b.pol, b.pod, b.container_qty, b.gross_weight_kg from public.booking_requests r join public.bookings b on b.id = r.booking_id;
set local role authenticated;
select entity_type, status from public.approvals where entity_type in ('booking_request', 'portal_gate_event', 'portal_soa_dispute', 'portal_soa_confirm') order by entity_type, requested_at;

-- the agent's not-matched flag, and the customer's next steps
select set_config('request.jwt.claims', json_build_object('sub', '55555555-5555-5555-5555-555555555555', 'role', 'authenticated')::text, true) as acting_as_agent;
select container_no, fleet_status, move_not_matched from public.kl_agent_boxes_at_my_port();
select set_config('request.jwt.claims', json_build_object('sub', '44444444-4444-4444-4444-444444444444', 'role', 'authenticated')::text, true) as acting_as_customer;
select booking_ref, next_step from public.kl_customer_my_bookings();

rollback;
