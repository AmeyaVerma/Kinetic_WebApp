-- One rule for what customers owe (4032). Run on a LOCAL copy with 4032 applied; everything is rolled back.
--   psql -d <copy> -f tests/finance/owed-rule-db.sql
\ir ../kinetic/release-rule-db/head.sql
begin;
create or replace function pg_temp.is(what text, got text, want text) returns text language sql as $$ select case when got is not distinct from want then 'PASS ' else 'FAIL ' end || what || ' [' || coalesce(got, 'nothing') || ']' $$;
create or replace function pg_temp.rks(u text) returns void language sql as $$ select pg_temp.become(u, '1aca8f16-a17c-4a99-96a9-a67302d0a430') $$;
create or replace function pg_temp.admin() returns void language plpgsql as $$ declare u text; begin perform pg_temp.me('sid'); u := auth.uid()::text; perform pg_temp.rks(u); end $$;
create temp table was (inr numeric, n int, held int, heldinr numeric); grant all on was to public;
select pg_temp.admin();
insert into was select (o ->> 'inr')::numeric, (o ->> 'n')::int, (o #>> '{held,n}')::int, (o #>> '{held,inr}')::numeric from rks_customers_owe(false) o;
select pg_temp.pg();
set local session_replication_role = replica;
create or replace function pg_temp.cp(src text, no text, k text, amount numeric, o jsonb default '{}') returns uuid language plpgsql as $$ declare p uuid := gen_random_uuid(); begin
  insert into invoices select (jsonb_populate_record(i, jsonb_build_object('id', p, 'invoice_no', no, 'erp_ref', no, 'seq', null, 'zoho_invoice_id', null, 'zoho_status', null, 'zoho_invoice_number', null, 'doc_kind', k, 'party_id', (select id from tp), 'party_name', 'TEST-OWED LTD',
    'currency', 'INR', 'grand_total', amount, 'total_inr', amount, 'subtotal', amount, 'tax_total', 0, 'paid_at', null, 'paid_amount', null, 'status', case k when 'Proforma' then 'Draft' else 'Approved' end, 'locked_at', case when k <> 'Proforma' then now() end, 'due_date', (now() at time zone 'Asia/Kolkata')::date - 2) || o)).*
    from invoices i where i.invoice_no = src and i.deleted_at is null limit 1;
  return p; end $$;
create or replace function pg_temp.ap(p uuid, st text, at timestamptz default now()) returns void language sql as $$ insert into rks_invoice_approvals (tenant_id, invoice_id, doc_kind, status, fingerprint, sent_at) select tenant_id, id, 'Proforma', st, _rks_appr_fingerprint(id), at from invoices where id = p $$;
create temp table tp (id uuid); grant all on tp to public;
insert into tp select id from parties where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and not exists (select 1 from invoices i where i.party_id = parties.id) limit 1;
do $$ declare x uuid; begin
  x := pg_temp.cp('PF2627-0027', 'TW/WAIT', 'Proforma', 1000); perform pg_temp.ap(x, 'Waiting');
  x := pg_temp.cp('PF2627-0027', 'TW/REJ', 'Proforma', 2000); perform pg_temp.ap(x, 'Approved', now() - interval '1 hour'); perform pg_temp.ap(x, 'Rejected');
  x := pg_temp.cp('PF2627-0027', 'TW/NEVER', 'Proforma', 4000);
  x := pg_temp.cp('PF2627-0027', 'TW/CHANGED', 'Proforma', 8000); perform pg_temp.ap(x, 'Changed');
  x := pg_temp.cp('PF2627-0027', 'TW/OK', 'Proforma', 100); perform pg_temp.ap(x, 'Rejected', now() - interval '1 hour'); perform pg_temp.ap(x, 'Approved');
  x := pg_temp.cp('PF2627-0027', 'TW/DELETED', 'Proforma', 16000, jsonb_build_object('deleted_at', now())); perform pg_temp.ap(x, 'Approved');
  x := pg_temp.cp('PF2627-0027', 'TW/CANCELLED', 'Proforma', 32000, '{"status":"Cancelled"}'); perform pg_temp.ap(x, 'Approved');
  x := pg_temp.cp('RKS2627064', 'TW/TI', 'Tax Invoice', 500);
  perform pg_temp.cp('RKS2627064', 'TW/CN', 'Credit Note', 50, jsonb_build_object('against_invoice_id', x));
  insert into invoice_receipts (tenant_id, invoice_id, received_on, amount, tds_amount, round_off, currency, mode) select tenant_id, id, current_date, 90, 10, 0, 'INR', 'Bank transfer' from invoices where id = x;
  perform pg_temp.cp('RKS2627064', 'TW/PAID', 'Tax Invoice', 64000, jsonb_build_object('status', 'Paid', 'paid_at', now()));
  perform pg_temp.cp('RKS2627064', 'TW/DRAFT', 'Tax Invoice', 128000, '{"status":"Draft","locked_at":null}');
end $$;
set local session_replication_role = origin;
select pg_temp.admin();
\echo == RKS
select pg_temp.is('owed: the approved 100 and 350 left of the invoice (500 less credit 50, paid 90, TDS 10)', ((o ->> 'inr')::numeric - w.inr)::text, '450.00') from rks_customers_owe(false) o, was w;
select pg_temp.is('two documents more', ((o ->> 'n')::int - w.n)::text, '2') from rks_customers_owe(false) o, was w;
select pg_temp.is('left out, apart: waiting, rejected, never sent, changed', concat_ws(' ', (o #>> '{held,n}')::int - w.held, (o #>> '{held,inr}')::numeric - w.heldinr), '4 15000.00') from rks_customers_owe(false) o, was w;
select pg_temp.is('with its reason', (select string_agg(concat(r ->> 'no', ' ', r ->> 'state'), ', ' order by r ->> 'no') from jsonb_array_elements(rks_customers_owe(true) #> '{held,rows}') r where r ->> 'no' like 'TW/%'),
  'TW/CHANGED Not sent for approval, TW/NEVER Not sent for approval, TW/REJ Rejected, TW/WAIT Waiting for approval');
select pg_temp.is('Finance has the same total', (select round(sum(balance_inr), 2)::text from fin_staff_ar('open', null, null) a where a.party !~* '^(kinetic|fedrex)'), (select round((rks_customers_owe(false) ->> 'inr')::numeric, 2)::text));
select pg_temp.is('the customer check on a new booking', (select concat_ws(' ', c ->> 'outstanding', c ->> 'tax', c ->> 'proforma', c ->> 'held_n') from (select rks_customer_check((select id from tp)) c) x), '450.00 350.00 100.00 4');
select pg_temp.is('the report says why', (select string_agg(concat(invoice_ref, ' ', pay_status, ' ', days_past_due), ', ' order by invoice_ref) from rks_invoice_report(false) where invoice_ref in ('TW/NEVER', 'TW/OK', 'TW/REJ', 'TW/WAIT')),
  'TW/NEVER Not sent for approval 0, TW/OK Overdue 2, TW/REJ Rejected 0, TW/WAIT Waiting for approval 0');
select pg_temp.is('ageing: only what is left on the tax invoice', (select string_agg(concat(invoice_ref, ' ', balance), ', ' order by invoice_ref) from receivables_ageing(false) where invoice_ref like 'TW/%'), 'TW/TI 350.00');
select pg_temp.pg();
select pg_temp.is('ocean freight, certificate, plain', concat_ws(' ', _is_freight_line('OCEAN FREIGHT'), _is_freight_line('Freight certificate charges'), _is_freight_line('THC')), 't f f');
\echo == Kinetic
select pg_temp.me('sid');
select pg_temp.is('no invoice of the old ERP is owed', (select count(*)::text from jsonb_array_elements(rks_customers_owe(true) -> 'rows') r join invoices i on i.id::text = r ->> 'id' where not i.made_in_erp and i.status <> 'Draft' and i.booking_id is not null), '0');
select pg_temp.is('nothing marked Paid is in the ageing', (select count(*)::text from receivables_ageing(false) a join invoices i on i.id = a.invoice_id where i.status = 'Paid'), '0');
select pg_temp.is('no unapproved proforma is owed', (select count(*)::text from jsonb_array_elements(rks_customers_owe(true) -> 'rows') r where r ->> 'part' = 'proforma' and r ->> 'state' is not null), '0');
\echo == who may not
select pg_temp.t('sud', 'the rule behind it', 'select _rks_pf_hold(gen_random_uuid(), auth_tenant_id())', 'permission denied');
select pg_temp.t('sud', 'the list behind it', 'select count(*) from _rks_owed_held(auth_tenant_id())', 'permission denied');
rollback;
