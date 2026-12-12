-- Rolled-back proof for 1009 (run from supabase/migrations with psql). Made-up agents, bookings and a staff member; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql
\i 1004_kl_booking_boxes_cro_status.sql
\i 1009_kl_agency_agreements_settlement.sql

-- proof only: a Kinetic ops staff member (NVOCC reader, no money)
insert into auth.users (id, email, raw_user_meta_data) values ('33333333-3333-3333-3333-333333333333', 'ops9@kl.test', '{"name": "Proof Ops"}');
update public.profiles set status = 'Active', role = 'staff', tenant_id = '346b813c-572d-487a-ba55-e800f04753fd', active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id = '33333333-3333-3333-3333-333333333333';
insert into public.memberships (user_id, tenant_id, role) values ('33333333-3333-3333-3333-333333333333', '346b813c-572d-487a-ba55-e800f04753fd', 'staff');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd', '33333333-3333-3333-3333-333333333333', k, 'proof 1009'
  from unnest(array['kbookings.nvocc_list.view', 'kb.shipment.view', 'kb.shipment.use', 'agents.list.view', 'soa.page.view', 'kl.amounts.view']) k on conflict do nothing;

-- Agents, boxes and bookings (proof only)
insert into public.agents (tenant_id, code, name, country, ports_covered, status)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'GS', 'Proof Gulf Star', 'AE', array['Jebel Ali'], 'Active'),
       ('346b813c-572d-487a-ba55-e800f04753fd', 'RS', 'Proof Red Sea', 'SA', array['Jeddah'], 'Active');
insert into public.containers (tenant_id, container_no, size, container_type, current_port)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNU1000015', '20 FT', 'GP', 'Jebel Ali'),
       ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNU1000020', '20 FT', 'GP', 'Jebel Ali');
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, is_test, pol, pod, etd, eta, freight_terms, canvassed_by_agent_id, pod_agent_id)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOPROOF1', 'nvocc', 'Export', 'Proof canvassed', 1, true, 'Nhava Sheva', 'Jebel Ali', '2026-11-05', '2026-11-12', 'Prepaid',
        (select id from public.agents where code = 'GS' and name = 'Proof Gulf Star'), null);
insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_name, container_qty, is_test, pol, pod, etd, eta, freight_terms, pod_agent_id)
values ('346b813c-572d-487a-ba55-e800f04753fd', 'KLNVOPROOF2', 'nvocc', 'Export', 'Proof own collect', 2, true, 'Nhava Sheva', 'Jebel Ali', '2026-11-02', '2026-11-09', 'Collect',
        (select id from public.agents where code = 'GS' and name = 'Proof Gulf Star'));
insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency)
select tenant_id, id, 'Ocean Freight', 'sell', case when booking_party_name = 'Proof canvassed' then 7400 else 2100 end, 'USD'
  from public.bookings where booking_party_name in ('Proof canvassed', 'Proof own collect');
insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at)
select b.tenant_id, b.id, c.id, '20GP', now() from public.bookings b, public.containers c
 where b.booking_party_name = 'Proof own collect' and c.container_no in ('KLNU1000015', 'KLNU1000020');

-- ── Admin ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true) as acting_as_admin;
select public.kl_agreement_save(jsonb_build_object(
  'agent_id', (select id from public.agents where name = 'Proof Gulf Star'), 'port', 'Jebel Ali', 'valid_from', '2026-01-01', 'valid_to', '2026-12-31',
  'currency', 'USD', 'commission_basis', 'pct_ocean_freight', 'commission_value', 5, 'commission_scope', 'canvassed_only',
  'own_handling_per_box', 15, 'dnd_kinetic_share_pct', 70, 'free_days_dry', 5, 'free_days_special', 3, 'payment_terms_days', 30,
  'charges', '[{"charge_name":"DO fee","rate_20":450,"rate_40":450,"currency":"AED","collected_by":"agent","kinetic_share_pct":50},
               {"charge_name":"Import THC","rate_20":650,"rate_40":950,"currency":"AED","collected_by":"agent","kinetic_share_pct":0},
               {"charge_name":"Seal fee","rate_20":10,"rate_40":10,"currency":"USD","collected_by":"agent","kinetic_share_pct":100},
               {"charge_name":"Destination detention","rate_text":"CRO tariff","currency":"USD","collected_by":"agent","kinetic_share_pct":70}]'::jsonb)) is not null as saved;
select 'agreement ref and status (expect KL-AA-001 draft, 4 charges)' as check,
  ref || ' ' || status || ', ' || (select count(*) from public.kl_agency_agreement_charges c where c.agreement_id = a.id) || ' charges' as result
  from public.kl_agency_agreements a;
select public.kl_agreement_activate(id) from public.kl_agency_agreements where ref = 'KL-AA-001';
select 'activated (expect active)' as check, status as result from public.kl_agency_agreements where ref = 'KL-AA-001';
-- an overlapping second agreement for the same agent and port
select public.kl_agreement_save(jsonb_build_object('agent_id', (select id from public.agents where name = 'Proof Gulf Star'), 'port', 'jebel ali',
  'valid_from', '2026-03-01')) is not null as second_draft;
do $$ begin
  update public.kl_agency_agreements set status = 'active' where ref = 'KL-AA-002';
  raise notice 'FAIL: direct write allowed';
exception when others then raise notice 'direct write refused (expect refused): %', sqlerrm; end $$;
-- the version flow: a new version from 01 Dec ends the first one on 30 Nov
select public.kl_agreement_new_version((select id from public.kl_agency_agreements where ref = 'KL-AA-001'), '2026-12-01') is not null as new_version;
select public.kl_agreement_activate((select id from public.kl_agency_agreements where ref = 'KL-AA-003'));
select 'versions (expect 001 active to 2026-11-30, 003 active from 2026-12-01 with 4 charges)' as check,
  string_agg(ref || ' ' || status || ' ' || valid_from || '..' || coalesce(valid_to::text, 'open') || ' ' ||
             (select count(*) from public.kl_agency_agreement_charges c where c.agreement_id = a.id), '; ' order by ref) as result
  from public.kl_agency_agreements a where status = 'active';
do $$ begin
  perform public.kl_agreement_activate((select id from public.kl_agency_agreements where ref = 'KL-AA-002'));
  raise notice 'FAIL: overlapping agreement activated';
exception when others then raise notice 'overlap refused (expect refused): %', sqlerrm; end $$;
select public.kl_agreement_end((select id from public.kl_agency_agreements where ref = 'KL-AA-002'), null, null);
select 'draft thrown away (expect 0)' as check, count(*)::text as result from public.kl_agency_agreements where ref = 'KL-AA-002';

-- November statement
select public.kl_settlement_open((select id from public.agents where name = 'Proof Gulf Star'), '2026-11-17') is not null as opened;
select 'statement (expect GS-SOA-2611 draft USD)' as check, ref || ' ' || status || ' ' || currency as result from public.kl_settlements;
select 'built lines (expect 6)' as check, public.kl_settlement_build((select id from public.kl_settlements where ref = 'GS-SOA-2611'))::text as result;
select 'built again (expect 0 added)' as check, public.kl_settlement_build((select id from public.kl_settlements where ref = 'GS-SOA-2611'))::text as result;
select 'lines' as check, string_agg(kind || ' | ' || side || ' | ' || what || ' | ' || coalesce(agent_collected::text, '-') || ' / ' ||
       coalesce(kinetic_due::text, '-') || ' / ' || coalesce(agent_due::text, '-') || case when flagged_no_rate then ' | RED' else '' end, E'\n' order by kind, what) as result
  from public.kl_settlement_lines;
do $$ begin
  perform public.kl_settlement_send((select id from public.kl_settlements where ref = 'GS-SOA-2611'));
  raise notice 'FAIL: sent with red lines';
exception when others then raise notice 'send with red lines refused (expect refused): %', sqlerrm; end $$;
-- price the DO fee in USD, take off the tariff line, add destination detention from the agent's report
select public.kl_settlement_set_line(id, 245.10, 122.55, null) from public.kl_settlement_lines where what like 'DO fee%';
select public.kl_settlement_set_line(id, null, null, null, true) from public.kl_settlement_lines where what like 'Destination detention%';
select 'rebuild after a line was taken off (expect 0 added)' as check, public.kl_settlement_build((select id from public.kl_settlements where ref = 'GS-SOA-2611'))::text as result;
select public.kl_settlement_add_line((select id from public.kl_settlements where ref = 'GS-SOA-2611'),
  (select id from public.bookings where booking_party_name = 'Proof own collect'), 'dnd_share', 'Import', 'Detention 4 days × 2 boxes, 70% share', 240, null, null) is not null as dnd_added;
select 'totals (expect kinetic 2410.55, agent 400, net 2010.55, 6 lines)' as check, row_to_json(t)::text as result
  from public.kl_settlement_totals((select id from public.kl_settlements where ref = 'GS-SOA-2611')) t;
select public.kl_settlement_send((select id from public.kl_settlements where ref = 'GS-SOA-2611'));
do $$ begin
  perform public.kl_settlement_set_line((select id from public.kl_settlement_lines where kind = 'handling'), null, null, 99);
  raise notice 'FAIL: line changed after sending';
exception when others then raise notice 'change after send refused (expect refused): %', sqlerrm; end $$;
select public.kl_settlement_agent_answer(id, false, 'Consignee returned 2 boxes on day 6, not day 9') from public.kl_settlement_lines where kind = 'dnd_share';
select public.kl_settlement_agent_answer(id, true, null) from public.kl_settlement_lines where kind <> 'dnd_share' and not removed;
do $$ begin
  perform public.kl_settlement_finalise((select id from public.kl_settlements where ref = 'GS-SOA-2611'));
  raise notice 'FAIL: finalised with a dispute open';
exception when others then raise notice 'finalise with a dispute refused (expect refused): %', sqlerrm; end $$;
select public.kl_settlement_reply(id, 'Depot moves shows gate in empty on 01 Nov, day 9') from public.kl_settlement_lines where kind = 'dnd_share';
select public.kl_settlement_accept_dispute(id, 160, 112, null, 'Accepted: 6 days') from public.kl_settlement_lines where kind = 'dnd_share';
select 'after accept (expect pending 112.00)' as check, agent_says || ' ' || kinetic_due as result from public.kl_settlement_lines where kind = 'dnd_share';
select public.kl_settlement_agent_answer(id, true, null) from public.kl_settlement_lines where kind = 'dnd_share';
select public.kl_settlement_finalise((select id from public.kl_settlements where ref = 'GS-SOA-2611'));
select public.kl_settlement_record_payment((select id from public.kl_settlements where ref = 'GS-SOA-2611'), 1954.55, '2026-12-10', 'UTR 1234');
select 'list (expect settled, net 1954.55)' as check, row_to_json(l)::text as result from public.kl_settlement_list() l;
select public.kl_set_agent_role((select id from public.agents where name = 'Proof Gulf Star'), 'nvocc');
select 'admin overview (expect nvocc KL-AA-003 or 001, 2 boxes, open soa null once settled)' as check,
  o.kl_role || ' ' || coalesce(agreement_ref, '-') || ' ' || coalesce(agreement_status, '-') || ' boxes ' || boxes_at_port || ' soa ' || coalesce(open_soa::text, 'null') as result
  from public.kl_agents_overview() o join public.agents a on a.id = o.agent_id where a.name = 'Proof Gulf Star';
reset role;

-- ── Staff (NVOCC reader with the amounts tick: still no SOA, no agreement terms) ─────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '33333333-3333-3333-3333-333333333333', 'role', 'authenticated')::text, true) as acting_as_staff;
select 'staff reads agreements / charges / statements / lines (expect 0 0 0 0)' as check,
  (select count(*) from public.kl_agency_agreements) || ' ' || (select count(*) from public.kl_agency_agreement_charges) || ' ' ||
  (select count(*) from public.kl_settlements) || ' ' || (select count(*) from public.kl_settlement_lines) as result;
select 'staff overview (expect ref shown, open soa null)' as check,
  coalesce(agreement_ref, '-') || ' ' || coalesce(agreement_status, '-') || ' soa ' || coalesce(open_soa::text, 'null') as result
  from public.kl_agents_overview() o join public.agents a on a.id = o.agent_id where a.name = 'Proof Gulf Star';
do $$ begin
  perform public.kl_settlement_list();
  raise notice 'FAIL: staff read the settlement list';
exception when others then raise notice 'staff settlement list refused (expect refused): %', sqlerrm; end $$;
do $$ begin
  perform public.kl_agreement_save('{"agent_id":null}'::jsonb);
  raise notice 'FAIL: staff saved an agreement';
exception when others then raise notice 'staff agreement save refused (expect refused): %', sqlerrm; end $$;
reset role;
select set_config('app.proof_settlement', (select id::text from public.kl_settlements where ref = 'GS-SOA-2611'), true) is not null as kept_id;
set local role authenticated;
select 'staff totals of a real statement (expect 0 lines, 0)' as check, lines || ' lines, ' || net as result
  from public.kl_settlement_totals(current_setting('app.proof_settlement')::uuid);
select public.kl_set_canvassed_by((select id from public.bookings where booking_party_name = 'Proof own collect'), (select id from public.agents where name = 'Proof Red Sea'));
select 'staff set the canvassing agent (expect Proof Red Sea)' as check, a.name as result
  from public.bookings b join public.agents a on a.id = b.canvassed_by_agent_id where b.booking_party_name = 'Proof own collect';
reset role;

rollback;
