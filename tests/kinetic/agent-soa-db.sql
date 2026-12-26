-- Kinetic agent agreement and monthly SOA, run as real people on a database copy. Everything is rolled back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/agent-soa-db.sql
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create or replace function pg_temp.become(u uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true);
  update public.profiles set active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' where id = u;
  perform set_config('app.auth_tenant_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;
create or replace function pg_temp.no(q text, part text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then
    if sqlerrm ilike '%' || part || '%' then raise notice 'ok  refused: %', sqlerrm; return; end if; raise exception 'wrong refusal for [%]: %', q, sqlerrm; end;
  raise exception 'NOT REFUSED: %', q; end $$;
create or replace function pg_temp.eq(what text, got anyelement, want anyelement) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, wanted %', what, got, want; end if; raise notice 'ok  %: %', what, got; end $$;

-- made-up agent and bookings
insert into public.agents (id, tenant_id, name, code, country, status) values
  ('00000000-0000-4000-8000-0000000000a1', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Gulf Agency', 'TGA', 'United Arab Emirates', 'Active'),
  ('00000000-0000-4000-8000-0000000000a2', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Other Agency', 'TOA', 'Oman', 'Active');
insert into public.bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, freight_terms, container_type, container_qty, pod_agent_id, origin_agent_id)
values ('00000000-0000-4000-8000-0000000000b1', '346b813c-572d-487a-ba55-e800f04753fd', 'TSOA-EC', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', '2026-10-05', 'Collect', '20GP', 2, '00000000-0000-4000-8000-0000000000a1', null),
       ('00000000-0000-4000-8000-0000000000b2', '346b813c-572d-487a-ba55-e800f04753fd', 'TSOA-EP', 'nvocc', 'Export', 'NHAVA SHEVA', 'Jebel Ali ', '2026-10-06', 'Prepaid', '40HC', 1, '00000000-0000-4000-8000-0000000000a1', null),
       ('00000000-0000-4000-8000-0000000000b3', '346b813c-572d-487a-ba55-e800f04753fd', 'TSOA-IP', 'nvocc', 'Import', 'JEBEL ALI', 'MUNDRA', '2026-10-31', 'Prepaid', '20GP', 3, null, '00000000-0000-4000-8000-0000000000a1'),
       ('00000000-0000-4000-8000-0000000000b4', '346b813c-572d-487a-ba55-e800f04753fd', 'TSOA-IC', 'nvocc', 'Import', 'JEBEL ALI', 'MUNDRA', '2026-11-02', 'Collect', '20GP', 1, null, '00000000-0000-4000-8000-0000000000a1'),
       ('00000000-0000-4000-8000-0000000000b5', '346b813c-572d-487a-ba55-e800f04753fd', 'TSOA-NO', 'nvocc', 'Export', 'MUNDRA', 'JEBEL ALI', '2026-10-09', 'Collect', '20GP', 1, null, null);
insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values
  ('346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-0000000000b1', 'Ocean freight', 'sell', 1000, 'USD'),
  ('346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-0000000000b3', 'Ocean freight', 'sell', 600, 'USD');
create temp table k (name text primary key, id uuid); grant all on k to authenticated;

-- 1. the agreement: Siddharth types it
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.no($q$select public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"JEBEL ALI","valid_from":"2026-01-01","charges":[{"direction":"Export","charge_name":"THC","rate_20":100,"kinetic_share_pct":50,"agent_share_pct":30,"port_share_pct":10}]}')$q$, 'add up to 100');
select pg_temp.no($q$select public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"JEBEL ALI","valid_from":"2026-01-01","charges":[{"direction":"Export","charge_name":"THC"},{"direction":"Export","charge_name":"thc "}]}')$q$, 'typed twice');
insert into k select 'agr', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"JEBEL ALI","valid_from":"2026-01-01","currency":"USD","dnd_kinetic_share_pct":60,
  "charges":[{"direction":"Export","charge_name":"THC","rate_20":100,"rate_40":150,"currency":"USD","collected_by":"agent","kinetic_share_pct":20,"agent_share_pct":30,"port_share_pct":50},
             {"direction":"Export","charge_name":"DO fee","rate_bl":367.25,"currency":"AED","collected_by":"agent","kinetic_share_pct":50,"agent_share_pct":50,"port_share_pct":0},
             {"direction":"Import","charge_name":"THC","rate_20":80,"rate_40":120,"currency":"USD","collected_by":"kinetic","kinetic_share_pct":25,"agent_share_pct":25,"port_share_pct":50}]}');
select public.kl_agreement_activate((select id from k where name = 'agr'));
select pg_temp.no(format($q$select public.kl_agreement_new_version(%L, '2026-01-01')$q$, (select id from k where name = 'agr')), 'start after');
insert into k select 'agr2', public.kl_agreement_new_version((select id from k where name = 'agr'), '2026-11-01');
select pg_temp.eq('new version copies the charges', (select count(*) from public.kl_agency_agreement_charges where agreement_id = (select id from k where name = 'agr2')), 3::bigint);
select public.kl_agreement_save(jsonb_build_object('id', (select id from k where name = 'agr2'), 'agent_id', '00000000-0000-4000-8000-0000000000a1', 'port', 'JEBEL ALI', 'valid_from', '2026-11-01', 'currency', 'USD',
  'charges', '[{"direction":"Import","charge_name":"THC","rate_20":90,"rate_40":130,"currency":"USD","collected_by":"agent","kinetic_share_pct":100}]'::jsonb));
select public.kl_agreement_activate((select id from k where name = 'agr2'));
select pg_temp.eq('the old agreement ends the day before', (select valid_to from public.kl_agency_agreements where id = (select id from k where name = 'agr')), '2026-10-31'::date);

-- 2. October, by booking date, on the old agreement
insert into k select 'oct', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', '2026-10-15');
select public.kl_settlement_build((select id from k where name = 'oct'));
select pg_temp.eq('freight: only Export Collect and Import Prepaid', (select string_agg(b.booking_ref || ' ' || l.agent_collected || ' ' || l.kinetic_due, ', ' order by b.booking_ref) from public.kl_settlement_lines l join public.bookings b on b.id = l.booking_id
  where l.settlement_id = (select id from k where name = 'oct') and l.kind = 'freight_collect'), 'TSOA-EC 1000.00 1000.00, TSOA-IP 600.00 600.00');
select pg_temp.eq('THC 2x20 shares: collected, ours, agent, port', (select concat_ws(' ', agent_collected, kinetic_due, agent_share, port_share) from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and booking_id = '00000000-0000-4000-8000-0000000000b1' and charge = 'THC'), '200.00 40.00 60.00 100.00');
select pg_temp.eq('collected by us 3x20 at 80: the agent is due 75%', (select agent_due from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and booking_id = '00000000-0000-4000-8000-0000000000b3' and charge = 'THC'), 180.00);
select pg_temp.eq('AED lines are red until the rate is typed', (select count(*) from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and flagged_no_rate and needs_rate = 'AED'), 2::bigint);
select pg_temp.no(format('select public.kl_settlement_send(%L)', (select id from k where name = 'oct')), 'red');
select public.kl_settlement_set_fx((select id from k where name = 'oct'), 'aed', 3.6725);
select pg_temp.eq('DO fee AED 367.25 per BL is USD 100', (select agent_collected from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and booking_id = '00000000-0000-4000-8000-0000000000b2' and charge = 'DO fee'), 100.00);
select pg_temp.eq('a booking without an agent is shown', (select public.kl_settlement_sheet((select id from k where name = 'oct')) -> 'no_agent' -> 0 ->> 'ref'), 'TSOA-NO');
-- a corrected line stays corrected when it is worked out again; one taken off stays off
select public.kl_settlement_set_line((select id from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and booking_id = '00000000-0000-4000-8000-0000000000b2' and charge = 'THC'), 150, 50, null, false);
select public.kl_settlement_build((select id from k where name = 'oct'));
select pg_temp.eq('the correction is kept', (select concat_ws(' ', agent_collected, kinetic_due, agent_share, port_share) from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and booking_id = '00000000-0000-4000-8000-0000000000b2' and charge = 'THC'), '150 50 25.00 75.00');
select pg_temp.no(format('select public.kl_settlement_set_line(%L, 10, 20, null, false)', (select id from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and charge = 'DO fee' limit 1)), 'more than what the agent collected');
-- detention typed: our 60% from the agreement
select public.kl_settlement_add_line((select id from k where name = 'oct'), '00000000-0000-4000-8000-0000000000b1', 'dnd_share', null, 'Detention 4 days', 100, null, null);
select pg_temp.eq('detention share', (select kinetic_due from public.kl_settlement_lines where settlement_id = (select id from k where name = 'oct') and kind = 'dnd_share'), 60.00);
-- ours 1000+600+40+50+50+50+60 = 1850, agent 180
select pg_temp.eq('October net', (public.kl_settlement_balance((select id from k where name = 'oct')) ->> 'net')::numeric, 1670.00);

-- 3. November on the new agreement
insert into k select 'nov', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', '2026-11-01');
select public.kl_settlement_build((select id from k where name = 'nov'));
select pg_temp.eq('November uses the new agreement, no freight for Import Collect', (select string_agg(charge || ' ' || kinetic_due, ', ') from public.kl_settlement_lines where settlement_id = (select id from k where name = 'nov')), 'THC 90.00');
select pg_temp.no(format('select public.kl_settlement_send(%L)', (select id from k where name = 'nov')), 'first');
select public.kl_settlement_send((select id from k where name = 'oct'));
select pg_temp.no(format('select public.kl_settlement_build(%L)', (select id from k where name = 'oct')), 'draft');
select pg_temp.no(format('select public.kl_settlement_record_payment(%L, 10, current_date, null)', (select id from k where name = 'oct')), 'Finalise');
-- the forgotten booking gets its agent now: October has gone, so it lands in November
select public.kl_booking_agent_set('00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000a1', 'POD');
select pg_temp.no($q$select public.kl_booking_agent_set('00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000a2', 'POD')$q$, 'already has an agent');
select public.kl_settlement_build((select id from k where name = 'nov'));
select pg_temp.eq('late booking lands in the open month', (select count(*) from public.kl_settlement_lines l where settlement_id = (select id from k where name = 'nov') and booking_id = '00000000-0000-4000-8000-0000000000b5'), 3::bigint);
select pg_temp.eq('nothing is billed twice', (select count(*) from (select booking_id, charge, kind from public.kl_settlement_lines where not removed and tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' group by 1, 2, 3 having count(*) > 1) x), 0::bigint);
select public.kl_settlement_set_line(l.id, null, null, null, true) from public.kl_settlement_lines l where settlement_id = (select id from k where name = 'nov') and booking_id = '00000000-0000-4000-8000-0000000000b5';
select public.kl_settlement_send((select id from k where name = 'nov'));
select pg_temp.no(format('select public.kl_settlement_finalise(%L)', (select id from k where name = 'nov')), 'first');
select public.kl_settlement_finalise((select id from k where name = 'oct'));

-- 4. the balance: carried on, part paid, closed only when settled
select public.kl_settlement_finalise((select id from k where name = 'nov'));
select pg_temp.eq('October is carried into November', (public.kl_settlement_balance((select id from k where name = 'nov')) ->> 'left')::numeric, 1760.00);
select pg_temp.no(format('select public.kl_settlement_record_payment(%L, 100, current_date, null)', (select id from k where name = 'oct')), 'later statement');
select pg_temp.no(format('select public.kl_settlement_record_payment(%L, 1760.01, current_date - 1, null)', (select id from k where name = 'nov')), 'more than');
select pg_temp.no(format('select public.kl_settlement_record_payment(%L, 100, current_date + 5, null)', (select id from k where name = 'nov')), 'future');
select public.kl_settlement_record_payment((select id from k where name = 'nov'), 1700, current_date - 1, 'TT 1');
select pg_temp.eq('the oldest month closes first', (select string_agg(status, ' ' order by month) from public.kl_settlements where agent_id = '00000000-0000-4000-8000-0000000000a1'), 'settled finalised');
select pg_temp.eq('60 is left', (public.kl_settlement_balance((select id from k where name = 'nov')) ->> 'left')::numeric, 60.00);
select pg_temp.eq('red note for the admin', (select count(*) from public.kl_agents_unsettled('00000000-0000-4000-8000-0000000000a1')), 1::bigint);
select public.kl_settlement_payment_undo((select group_id from public.kl_settlement_payments limit 1), 'Wrong bank line');
select pg_temp.eq('undo opens both again', (select string_agg(status, ' ' order by month) from public.kl_settlements where agent_id = '00000000-0000-4000-8000-0000000000a1'), 'finalised finalised');
select public.kl_settlement_record_payment((select id from k where name = 'nov'), 1760, current_date - 1, 'TT 2');
select pg_temp.eq('all settled', (select string_agg(status, ' ' order by month) from public.kl_settlements where agent_id = '00000000-0000-4000-8000-0000000000a1'), 'settled settled');
select pg_temp.eq('no red note left', (select count(*) from public.kl_agents_unsettled('00000000-0000-4000-8000-0000000000a1')), 0::bigint);

-- 4b. the agent on the portal: his own statement and balance, nobody else's
select pg_temp.back();
create temp table pu as select m.user_id id from public.memberships m join public.profiles p on p.id = m.user_id where p.name = 'TEST ops' and m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'; grant all on pu to authenticated;
update public.memberships set role = 'agent' where user_id = (select id from pu); update public.profiles set role = 'agent', status = 'Active' where id = (select id from pu);
insert into public.portal_accounts (user_id, tenant_id, kind, agent_id) select id, '346b813c-572d-487a-ba55-e800f04753fd', 'agent', '00000000-0000-4000-8000-0000000000a1' from pu;
insert into public.kl_settlements (id, tenant_id, agent_id, month, ref, status) values ('00000000-0000-4000-8000-0000000000d2', '346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-0000000000a2', '2026-10-01', 'TOA-X', 'sent');
select pg_temp.become((select id from pu));
select pg_temp.eq('portal: his two statements', (select count(*) from public.kl_agent_statements()), 2::bigint);
select pg_temp.eq('portal: his balance', (public.kl_settlement_balance((select id from k where name = 'nov')) ->> 'left')::numeric, 0.00);
select pg_temp.no('select public.kl_settlement_balance(''00000000-0000-4000-8000-0000000000d2'')', 'not found');
select pg_temp.no(format('select public.kl_settlement_sheet(%L)', (select id from k where name = 'nov')), 'Admins only');
select pg_temp.eq('portal: company details only when complete', (select public.agent_papers_company() ->> 'ready'), 'false');
select pg_temp.eq('portal: no red notes', (select count(*) from public.kl_agents_unsettled()), 0::bigint);

-- 5. staff: nothing at all
do $$ declare u uuid; begin
  foreach u in array array['be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop
    perform pg_temp.become(u);
    perform pg_temp.eq('staff rows', (select count(*) from public.kl_agency_agreements) + (select count(*) from public.kl_agency_agreement_charges) + (select count(*) from public.kl_settlements) + (select count(*) from public.kl_settlement_lines) + (select count(*) from public.kl_settlement_payments) + (select count(*) from public.kl_agents_unsettled()), 0::bigint);
    perform pg_temp.no('select public.kl_settlement_list()', 'Admins only');
    perform pg_temp.no('select public.kl_settlement_sheet(''00000000-0000-4000-8000-0000000000a1'')', 'Admins only');
    perform pg_temp.no('select public.kl_settlement_balance(''00000000-0000-4000-8000-0000000000a1'')', 'not found');
    perform pg_temp.no('select public.kl_agreement_save(''{}'')', 'Admins only');
    perform pg_temp.no('select public._kl_settlement_open(''00000000-0000-4000-8000-0000000000a1'')', 'permission denied');
    perform pg_temp.no('insert into public.kl_settlement_payments (tenant_id) values (null)', 'permission denied');
  end loop; end $$;
select pg_temp.back();
rollback;
\echo 'agent SOA: all passed'
