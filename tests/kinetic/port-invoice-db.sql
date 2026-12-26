-- Company on agent papers, the debit notes (RKS and Kinetic), the surveyor's port invoices and the month's money, as real people on a database copy. Rolled back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/port-invoice-db.sql
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
-- the month's figures checked here are the ones of before 3641, which stay while the switch nv_profit is off; the new ones are in nv-profit-db.sql
update public.kl_settings set value = 'false' where key = 'nv_profit';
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
  ('00000000-0000-4000-8000-0000000000a1', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Gulf Agency', 'TGA', null, 'Active'),
  ('00000000-0000-4000-8000-0000000000a3', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'Test RKS Agent', 'TRA', 'Turkey', 'Active');
create temp table k (name text primary key, id uuid, v text); grant all on k to authenticated;
create or replace function pg_temp.rks(u uuid) returns void language plpgsql as $$ begin perform pg_temp.become(u); perform set_config('role', 'postgres', true); update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = u;
  perform set_config('app.auth_tenant_c', '', true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;

-- 1. RKS: with the details empty the note is raised in RKS's name, with its LUT, as today
update public.company_settings set lut_number = 'TESTLUT1' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
insert into public.fx_rates (tenant_id, currency, rate_date, rate_inr) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'USD', (now() at time zone 'Asia/Kolkata')::date, 90) on conflict do nothing;
insert into public.soa_months (id, tenant_id, agent_id, month, status, sheet_snapshot) select x.id, '1aca8f16-a17c-4a99-96a9-a67302d0a430', '00000000-0000-4000-8000-0000000000a3', x.m, 'Finalised', '{"totals":{"to_invoice":500},"rows":[{"ref":"T1","to_invoice":500}],"charges":[]}'
  from (values ('00000000-0000-4000-8000-0000000000c1'::uuid, '2026-09-01'::date), ('00000000-0000-4000-8000-0000000000c2', '2026-10-01')) x(id, m);
select pg_temp.rks('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.eq('not in use yet', (select public.agent_papers_company() ->> 'ready'), 'false');
select public.rks_soa_raise_rebate_invoice('00000000-0000-4000-8000-0000000000c1');
select pg_temp.eq('RKS note, no other issuer', (select concat_ws(' ', lut_number, issuer is null) from public.soa_rebate_invoices where month_id = '00000000-0000-4000-8000-0000000000c1'), 'TESTLUT1 t');

-- 2. the details: half filled changes nothing, wrong codes are refused, staff cannot see or type them
select public.agent_papers_company_set('{"legal_name":"Test Dubai Shipping LLC","address":"Office 1, Dubai"}');
select pg_temp.eq('half filled is not in use', (select concat_ws(' ', public.agent_papers_company() ->> 'ready', public.agent_papers_company() ->> 'missing')), 'false ["tax number", "bank", "account number or IBAN", "SWIFT"]');
select pg_temp.no($q$select public.agent_papers_company_set('{"swift":"12"}')$q$, 'SWIFT code');
select pg_temp.no($q$select public.agent_papers_company_set('{"logo":"data:image/svg+xml;base64,xx"}')$q$, 'PNG or JPG');
select pg_temp.become('be7d3715-3883-4584-82d2-323e96d64cc8');
select pg_temp.no('select public.agent_papers_company()', 'Admins only');
select pg_temp.no('select public.agent_papers_company_set(''{}'')', 'Only an Admin');
select pg_temp.no('select * from public.agent_papers_company', 'permission denied');

-- 3. Kinetic: a finalised month
select pg_temp.back();
insert into public.kl_settlements (id, tenant_id, agent_id, month, ref, status) values ('00000000-0000-4000-8000-0000000000d1', '346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-0000000000a1', '2026-10-01', 'T-SOA', 'finalised');
insert into public.kl_settlement_lines (tenant_id, settlement_id, kind, side, charge, what, agent_collected, kinetic_due, agent_due) values ('346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-0000000000d1', 'manual', 'Import', 'Other', 'x', 100, 100, null), ('346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-0000000000d1', 'commission', 'Import', 'Commission', 'y', null, null, 30);
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.no('select public.kl_agent_note_raise(''00000000-0000-4000-8000-0000000000d1'')', 'not complete');
select public.agent_papers_company_set('{"legal_name":"Test Dubai Shipping LLC","address":"Office 1, Dubai","tax_no":"100000000000003","bank_name":"Test Bank","iban":"AE07 0331 2345 6789 0123 456","swift":"testaead"}');
select pg_temp.eq('in use from Kinetic too, one record', (select concat_ws(' ', public.agent_papers_company() ->> 'ready', public.agent_papers_company() -> 'company' ->> 'swift', public.agent_papers_company() -> 'company' ->> 'iban')), 'true TESTAEAD AE070331234567890123456');
select pg_temp.no('select public.kl_agent_note_raise(''00000000-0000-4000-8000-0000000000d1'')', 'country');
select pg_temp.back(); update public.agents set country = 'United Arab Emirates' where id = '00000000-0000-4000-8000-0000000000a1'; select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select public.kl_agent_note_raise('00000000-0000-4000-8000-0000000000d1');
select pg_temp.eq('Kinetic note: what he owes, in the Dubai name', (select concat_ws(' ', amount, issuer ->> 'legal_name', left(invoice_no, 7)) from public.kl_agent_notes), '100 Test Dubai Shipping LLC KD2627-');
select pg_temp.no('select public.kl_agent_note_raise(''00000000-0000-4000-8000-0000000000d1'')', 'already raised');
select pg_temp.no(format('select public.kl_agent_note_cancel(%L, '' '')', (select id from public.kl_agent_notes)), 'reason');
select public.kl_agent_note_cancel((select id from public.kl_agent_notes), 'Test');
select public.kl_agent_note_raise('00000000-0000-4000-8000-0000000000d1');
select pg_temp.eq('a cancelled note keeps its number', (select count(distinct invoice_no) from public.kl_agent_notes), 2::bigint);

-- 4. RKS again, now with the details in: no LUT asked, the old note keeps RKS's name
select pg_temp.back(); update public.company_settings set lut_number = null where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
select pg_temp.rks('75e73303-a118-4169-a636-e74549d5e03e');
select public.rks_soa_raise_rebate_invoice('00000000-0000-4000-8000-0000000000c2');
select pg_temp.eq('old note RKS, new note Dubai', (select string_agg(coalesce(issuer ->> 'legal_name', 'RKS'), ', ' order by created_at, invoice_no) from public.soa_rebate_invoices where agent_id = '00000000-0000-4000-8000-0000000000a3'), 'RKS, Test Dubai Shipping LLC');

-- 5. port invoice, typed by Sudarshan
select pg_temp.back();
insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'CSQU3054383', '20', 'GP') on conflict do nothing;
select set_config('app.kl_box_sync', '1', true);
insert into public.bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, freight_terms, container_type, container_qty, container_details) values
  ('00000000-0000-4000-8000-0000000000b1', '346b813c-572d-487a-ba55-e800f04753fd', 'TPORT-1', 'nvocc', 'Import', 'JEBEL ALI', 'MUNDRA', '2026-10-05', '2026-10-06', '2026-10-10', 'Collect', '20GP', 1, '[{"containerNo":"CSQU3054383","containerType":"20GP"}]'),
  ('00000000-0000-4000-8000-0000000000b2', '346b813c-572d-487a-ba55-e800f04753fd', 'TPORT-0', 'nvocc', 'Export', 'MUNDRA', 'JEBEL ALI', '2026-06-01', '2026-06-06', '2026-06-10', 'Prepaid', '20GP', 1, '[{"containerNo":"CSQU3054383","containerType":"20GP"}]');
insert into storage.buckets (id, name) values ('ff-doc-files', 'ff-doc-files') on conflict do nothing;
insert into storage.objects (bucket_id, name, owner_id) values ('ff-doc-files', '346b813c-572d-487a-ba55-e800f04753fd/purchase-bills/t1.pdf', 'be7d3715-3883-4584-82d2-323e96d64cc8'), ('ff-doc-files', '346b813c-572d-487a-ba55-e800f04753fd/purchase-bills/t2.pdf', 'be7d3715-3883-4584-82d2-323e96d64cc8');
select set_config('app.kl_box_sync', '', true);
select pg_temp.become('be7d3715-3883-4584-82d2-323e96d64cc8');
select pg_temp.eq('the booking closest to the invoice date comes first', (select string_agg(booking_ref, ' ') from public.kl_port_match(array['csqu3054383', 'MSCU0000000'], '2026-10-20')), 'TPORT-1 TPORT-0');
insert into k (name, v) values ('p', '{"vendor":"Test Surveyors","invoice_no":"SV/101","inv_date":"2026-10-20","taxable":"3000","gst":"540","currency":"INR","split_method":"teu","path":"346b813c-572d-487a-ba55-e800f04753fd/purchase-bills/t1.pdf","file_name":"t1.pdf",
  "lines":[{"container_no":"CSQU3054383","size":"20GP","charge":"Port additional","amount":"1000","booking_id":"00000000-0000-4000-8000-0000000000b1"},{"container_no":"MSCU1234566","size":"40HC","charge":"Port additional","amount":"2000"}]}');
select pg_temp.no(format('select public.kl_port_invoice_save(%L)', (select v::jsonb || '{"taxable":"3500"}' from k where name = 'p')), 'lines make');
select pg_temp.no(format('select public.kl_port_invoice_save(%L)', (select v::jsonb || '{"split_method":""}' from k where name = 'p')), 'how the amount is split');
select pg_temp.no(format('select public.kl_port_invoice_save(%L)', (select jsonb_set(v::jsonb, '{lines,1,booking_id}', '"00000000-0000-4000-8000-0000000000b1"') from k where name = 'p')), 'not on the booking');
insert into k (name, id) values ('inv', null); update k set id = public.kl_port_invoice_save((select v::jsonb from k where name = 'p')) where name = 'inv';
select pg_temp.eq('our third and its tax', (select concat_ws(' ', our_taxable, our_gst, our_total) from public.kl_port_invoices where id = (select id from k where name = 'inv')), '1000.00 180.00 1180.00');
select pg_temp.no(format('select public.kl_port_invoice_save(%L)', (select v::jsonb || '{"invoice_no":"sv 101"}' from k where name = 'p')), 'already saved');
select pg_temp.eq('told: same container, same charge', (select public.kl_port_invoice_check('Test Surveyors', 'SV/102', (select v::jsonb -> 'lines' from k where name = 'p')) -> 'warn' ->> 0), 'CSQU3054383 was already charged Port additional on SV/101 of 20/10/2026.');
select pg_temp.eq('it is a purchase of what we pay', (select x -> 'inv' ->> 'total' from jsonb_array_elements(public.purchase_docs_list(null, null, null, true) -> 'docs') x where x ->> 'vendor_invoice_no' = 'SV/101'), '1180.00');
select pg_temp.eq('the booking sees its cost', (select x -> 'bookings' -> 0 ->> 'amount' from jsonb_array_elements(public.kl_port_invoice_list(null, '00000000-0000-4000-8000-0000000000b1')) x), '1000.00');
-- a purchase uploaded the usual way stops the same number here
select public.purchase_doc_add(null, null, '00000000-0000-4000-8000-0000000000b1', '346b813c-572d-487a-ba55-e800f04753fd/purchase-bills/t2.pdf', 't2.pdf', 'Test Surveyors', 'SV-200');
select pg_temp.no(format('select public.kl_port_invoice_save(%L)', (select (v::jsonb - 'path') || '{"invoice_no":"SV/200"}' from k where name = 'p')), 'already in the purchase invoices');

select pg_temp.back(); update public.sales_purchase_docs set removed_at = now() where vendor_invoice_no = 'SV-200'; select pg_temp.become('be7d3715-3883-4584-82d2-323e96d64cc8');

-- 6. the month's money: admins only, port cost and agents counted
select pg_temp.no('select * from public.kl_home_money(''2026-10-01'')', 'Not allowed');
select pg_temp.become('2aee237f-6dc4-4a4a-8fc6-4d77839cd579');
select pg_temp.eq('port charges in October', (select amount from public.kl_home_money('2026-10-01') where line like 'Port charges%'), 1000.00);
select pg_temp.eq('agents: ours, theirs, commission, profit', (select string_agg(amount::text, ' ' order by line) from public.kl_home_money('2026-10-01') where currency = 'USD' and line in ('Our share of agents'' collections', 'Agency commission')), '30 100');
select pg_temp.eq('agents owe us today', (select amount from public.kl_home_money('2026-10-01') where line = 'Agents owe us'), 70.00);

-- 7. Dhananjay and Chitra: not theirs; taking off
do $$ declare u uuid; begin foreach u in array array['8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop perform pg_temp.become(u);
  perform pg_temp.no('select public.kl_port_invoice_list()', 'cannot see'); perform pg_temp.no('select public.kl_port_match(array[''CSQU3054383''], null)', 'cannot add'); perform pg_temp.eq('no rows', (select count(*) from public.kl_port_invoice_lines), 0::bigint); end loop; end $$;
select pg_temp.become('be7d3715-3883-4584-82d2-323e96d64cc8');
select pg_temp.no(format('select public.kl_port_invoice_remove(%L, '''')', (select id from k where name = 'inv')), 'reason');
select public.kl_port_invoice_remove((select id from k where name = 'inv'), 'Wrong split');
select pg_temp.eq('the purchase goes with it', (select count(*) from jsonb_array_elements(public.purchase_docs_list(null, null, null, true) -> 'docs') x where x ->> 'vendor_invoice_no' = 'SV/101'), 0::bigint);
select public.kl_port_invoice_save((select (v::jsonb - 'path') from k where name = 'p'));  -- and it can be typed again, without its file
-- 8. RKS cannot open the Kinetic screen's functions
select pg_temp.rks('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.no('select public.kl_port_invoice_list()', 'Kinetic feature');
select pg_temp.no('select public.kl_agent_note_state(''00000000-0000-4000-8000-0000000000d1'')', 'Kinetic feature');
select pg_temp.back();
rollback;
\echo 'papers, port invoices and money: all passed'
