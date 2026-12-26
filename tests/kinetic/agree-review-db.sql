-- Agreement and SOA: what the review of 26 Dec tried to break (moved bookings, ended agreements, two people, sums). Rolled back.
-- (TREV-2 goes to Kandla: an outside agent at Mundra counts no more, see own-ports-db.sql)
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/agree-review-db.sql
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

insert into public.agents (id, tenant_id, name, code, country, status) values
  ('00000000-0000-4000-8000-0000000000a1', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Gulf Agency', 'TGA', 'United Arab Emirates', 'Active'),
  ('00000000-0000-4000-8000-0000000000a2', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Other Agency', 'TOA', 'Oman', 'Active');
insert into public.bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, freight_terms, container_type, container_qty, pod_agent_id, origin_agent_id)
values ('00000000-0000-4000-8000-0000000000b1', '346b813c-572d-487a-ba55-e800f04753fd', 'TREV-1', 'nvocc', 'Export', 'MUNDRA', 'JEBEL ALI', '2026-10-05', 'Collect', '20GP', 2, '00000000-0000-4000-8000-0000000000a1', null),
       ('00000000-0000-4000-8000-0000000000b2', '346b813c-572d-487a-ba55-e800f04753fd', 'TREV-2', 'nvocc', 'Import', 'JEBEL ALI', 'KANDLA', '2026-10-06', null, '20GP', 1, '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1'),
       ('00000000-0000-4000-8000-0000000000b3', '346b813c-572d-487a-ba55-e800f04753fd', 'TREV-3', 'nvocc', 'Export', 'MUNDRA', 'JEBEL ALI', '2026-11-06', 'Collect', '40HC', 1, '00000000-0000-4000-8000-0000000000a1', null);
insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) select '346b813c-572d-487a-ba55-e800f04753fd', x::uuid, 'Ocean freight', 'sell', 1000, 'USD' from unnest(array['00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000b3']) x;
create temp table k (name text primary key, id uuid); grant all on k to authenticated;
create or replace function pg_temp.id(n text) returns uuid language sql as $$ select id from k where name = n $$;
create or replace function pg_temp.lines(n text) returns text language sql as $$ select string_agg(b.booking_ref || ' ' || l.charge || ' ' || coalesce(l.kinetic_due::text, l.agent_due::text, 'red'), ', ' order by b.booking_ref, l.charge) from public.kl_settlement_lines l join public.bookings b on b.id = l.booking_id where l.settlement_id = pg_temp.id(n) and not l.removed $$;

select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
insert into k select 'a1', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"JEBEL ALI","valid_from":"2026-01-01","charges":[{"direction":"Export","charge_name":"DO fee","rate_20":10,"rate_bl":40,"kinetic_share_pct":50,"agent_share_pct":50}]}');
insert into k select 'a2', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a2","port":"JEBEL ALI","valid_from":"2026-01-01","charges":[{"direction":"Export","charge_name":"DO fee","rate_bl":80,"kinetic_share_pct":50,"agent_share_pct":50}]}');

-- 1. two people on one draft: the second does not wipe what the first saved
create temp table seen as select updated_at at from public.kl_agency_agreements where id = pg_temp.id('a1');
select pg_temp.back(); update public.kl_agency_agreements set updated_at = now() + interval '1 second' where id = pg_temp.id('a1'); select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.no(format($q$select public.kl_agreement_save('{"id":"%s","seen":"%s","agent_id":"00000000-0000-4000-8000-0000000000a1","port":"JEBEL ALI","valid_from":"2026-01-01"}')$q$, pg_temp.id('a1'), (select at from seen)), 'while you had it open');
select public.kl_agreement_activate(pg_temp.id('a1')); select public.kl_agreement_activate(pg_temp.id('a2'));

-- 2. ended early: bookings before the last day keep it, later ones find none
select public.kl_agreement_end(pg_temp.id('a1'), '2026-10-31', 'Test');
insert into k select 'oct1', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', '2026-10-01'); select public.kl_settlement_build(pg_temp.id('oct1'));
select pg_temp.eq('October keeps the agreement that ended on the 31st', pg_temp.lines('oct1'), 'TREV-1 DO fee 30.00, TREV-1 Freight 1000.00, TREV-2 Freight red');
select pg_temp.back(); select pg_temp.eq('nothing on it after the last day', public.kl_agreement_on('00000000-0000-4000-8000-0000000000a1', 'JEBEL ALI', '2026-11-01'), null::uuid); select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.no($q$select public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', (current_date + interval '2 months')::date)$q$, 'not started yet');

-- 3. terms set later, and the agent of a booking changed while the first draft stands: the lines go to the right statement
insert into k select 'oct2', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a2', '2026-10-01'); select public.kl_settlement_build(pg_temp.id('oct2'));
select pg_temp.eq('terms not set: asked once, of the agent who may collect it', pg_temp.lines('oct2'), 'TREV-2 Local charges red');
select pg_temp.back(); update public.bookings set freight_terms = 'Prepaid' where booking_ref = 'TREV-2'; update public.bookings set pod_agent_id = '00000000-0000-4000-8000-0000000000a2' where booking_ref = 'TREV-1'; select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select public.kl_settlement_build(pg_temp.id('oct2'));
select pg_temp.eq('the new agent has the booking', pg_temp.lines('oct2'), 'TREV-1 DO fee 40.00, TREV-1 Freight 1000.00, TREV-2 Local charges red');
select pg_temp.no(format('select public.kl_settlement_send(%L)', pg_temp.id('oct1')), 'has changed since');
select public.kl_settlement_build(pg_temp.id('oct1'));
select pg_temp.eq('the old agent has it no more', pg_temp.lines('oct1'), 'TREV-2 Freight 1000.00');
select public.kl_settlement_send(pg_temp.id('oct1'));
select public.kl_settlement_agent_answer((select id from public.kl_settlement_lines where settlement_id = pg_temp.id('oct1')), false, 'Test');
select pg_temp.no(format('select public.kl_settlement_accept_dispute(%L, 100, 200, null, null)', (select id from public.kl_settlement_lines where settlement_id = pg_temp.id('oct1'))), 'more than what the agent collected');
select pg_temp.no(format('select public.kl_settlement_accept_dispute(%L, 100, -5, null, null)', (select id from public.kl_settlement_lines where settlement_id = pg_temp.id('oct1'))), 'below zero');
select public.kl_settlement_agent_answer((select id from public.kl_settlement_lines where settlement_id = pg_temp.id('oct1')), true, null);
select public.kl_settlement_finalise(pg_temp.id('oct1'));

-- 4. moved after a statement went: not billed again, and said on the open one
select pg_temp.back(); update public.bookings set origin_agent_id = '00000000-0000-4000-8000-0000000000a2' where booking_ref = 'TREV-2'; select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select public.kl_settlement_build(pg_temp.id('oct2'));
select pg_temp.eq('said: it stands on the other statement', (select string_agg(x ->> 'ref' || ' on ' || (x ->> 'on'), ', ') from jsonb_array_elements(public.kl_settlement_sheet(pg_temp.id('oct2')) -> 'elsewhere') x), 'TREV-2 on TGA-SOA-2610');

-- 5. a rate per container missing for one size is red, also when a per BL rate is there
insert into k select 'v2', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"JEBEL ALI","valid_from":"2026-11-01","charges":[{"direction":"Export","charge_name":"DO fee","rate_20":10,"rate_bl":40,"kinetic_share_pct":50,"agent_share_pct":50}]}');
select public.kl_agreement_activate(pg_temp.id('v2'));
insert into k select 'nov1', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', '2026-11-01'); select public.kl_settlement_build(pg_temp.id('nov1'));
select pg_temp.eq('40 foot without a rate is red', pg_temp.lines('nov1'), 'TREV-3 DO fee red, TREV-3 Freight 1000.00');
select public.kl_settlement_set_line((select id from public.kl_settlement_lines where settlement_id = pg_temp.id('nov1') and flagged_no_rate), null, null, null, true);
select public.kl_settlement_send(pg_temp.id('nov1')); select public.kl_settlement_finalise(pg_temp.id('nov1'));

-- 6. every statement adds up at every step: net + brought - paid = left
create or replace function pg_temp.adds(w text) returns void language plpgsql as $$ declare n text; b jsonb; begin
  foreach n in array array['oct1', 'nov1'] loop b := public.kl_settlement_balance(pg_temp.id(n));
    perform pg_temp.eq(w || ', ' || n || ' adds up', (b ->> 'net')::numeric + (b ->> 'brought_total')::numeric - (b ->> 'paid')::numeric, (b ->> 'left')::numeric);
    perform pg_temp.eq(w || ', ' || n || ' payments shown are the paid figure', (select coalesce(sum((x ->> 'amount')::numeric), 0) from jsonb_array_elements(b -> 'payments') x), (b ->> 'paid')::numeric); end loop; end $$;
select pg_temp.adds('open');
select public.kl_settlement_record_payment(pg_temp.id('nov1'), 1300, current_date, 'P1');
select pg_temp.adds('part paid');
select pg_temp.eq('October settled, 700 left', (public.kl_settlement_balance(pg_temp.id('nov1')) ->> 'left')::numeric, 700.00);
select public.kl_settlement_record_payment(pg_temp.id('nov1'), 700, current_date, 'P2');
select pg_temp.adds('settled');
select public.kl_settlement_payment_undo((select group_id from public.kl_settlement_payments where ref = 'P1' limit 1), 'Test');
select pg_temp.adds('first payment taken off');
select pg_temp.eq('1300 is open again', (public.kl_settlement_balance(pg_temp.id('nov1')) ->> 'left')::numeric, 1300.00);
select public.kl_settlement_record_payment(pg_temp.id('nov1'), 1300, current_date, 'P3');
select pg_temp.eq('both settled', (select string_agg(status, ' ') from public.kl_settlements where agent_id = '00000000-0000-4000-8000-0000000000a1'), 'settled settled');

-- 7. the company on agent papers: a stale form cannot put old bank details back
select public.agent_papers_company_set('{"legal_name":"Test LLC","iban":"AE070331234567890123456"}');
select pg_temp.no($q$select public.agent_papers_company_set('{"legal_name":"Test LLC","seen":"2020-01-01T00:00:00+00:00"}')$q$, 'while you had it open');
select pg_temp.no($q$select public.agent_papers_company_set('{"legal_name":"Test LLC","seen":""}')$q$, 'while you had it open');
select public.agent_papers_company_set(jsonb_build_object('legal_name', 'Test 2 LLC', 'seen', public.agent_papers_company() -> 'company' ->> 'updated_at'));

-- 8. the same port invoice with the vendor's name written longer is the same invoice
select pg_temp.back();
insert into public.kl_port_invoices (tenant_id, vendor, invoice_no, inv_date, taxable, total, our_taxable, our_gst, our_total, split_method) values ('346b813c-572d-487a-ba55-e800f04753fd', 'Sample Surveyors', 'SS/77', '2026-12-01', 100, 100, 50, 0, 50, 'equal');
select pg_temp.become('be7d3715-3883-4584-82d2-323e96d64cc8');
select pg_temp.eq('refused as the same', (public.kl_port_invoice_check('SAMPLE SURVEYORS PVT. LTD.', 'ss-77') ->> 'stop') is not null, true);
select pg_temp.eq('another vendor may have that number', (public.kl_port_invoice_check('Other Port Services', 'ss-77') ->> 'stop') is null, true);
select pg_temp.back();
rollback;
\echo 'agreement review: all passed'
