-- kr/110 (4061): year-end ledgers in all three companies: when the year opens, who may see and work, asked, file, closed. On a LOCAL copy; everything is taken back.
begin;
\ir ../payments/people.sql
create or replace function pg_temp.fx() returns uuid language sql as $$ select '20a3e5df-6695-4991-9d50-5f7cadbd57f8'::uuid $$;
create temp table day_ (d date); insert into day_ values ('2027-03-05'); grant select on day_ to public;
create or replace function pg_temp.day(x date) returns void language plpgsql security definer as $$ begin update day_ set d = x; execute format('create or replace function public._year_ledger_today() returns date language sql stable set search_path to ''public'' as $q$ select %L::date $q$', x); end $$;
set local session_replication_role = replica;
insert into public.parties (id, tenant_id, code, legal_name, display_name, party_type) select '00000000-0000-4000-8000-0000000000a1', pg_temp.co('rks'), 'TEST-YL-A', 'TEST-LEDGER ONE', 'TEST-LEDGER ONE', (select party_type from public.parties limit 1);
insert into public.parties (id, tenant_id, code, legal_name, display_name, party_type) select '00000000-0000-4000-8000-0000000000a2', pg_temp.co('rks'), 'TEST-YL-B', 'TEST-LEDGER OLD', 'TEST-LEDGER OLD', (select party_type from public.parties limit 1);
insert into public.invoices (id, tenant_id, invoice_no, series, type, doc_kind, status, party_id, party_name, invoice_date, currency, grand_total, total_inr, erp_ref) values
  ('00000000-0000-4000-8000-0000000000b1', pg_temp.co('rks'), 'TEST-YL-1', 'TEST', 'AR', 'Tax Invoice', 'Issued', '00000000-0000-4000-8000-0000000000a1', 'TEST-LEDGER ONE', '2026-12-01', 'INR', 1000, 1000, 'TEST-YL-1'),
  ('00000000-0000-4000-8000-0000000000b2', pg_temp.co('rks'), 'TEST-YL-2', 'TEST', 'AR', 'Tax Invoice', 'Draft', '00000000-0000-4000-8000-0000000000a1', 'TEST-LEDGER ONE', '2026-12-02', 'INR', 500, 500, 'TEST-YL-2'),
  ('00000000-0000-4000-8000-0000000000b3', pg_temp.co('rks'), 'TEST-YL-3', 'TEST', 'AR', 'Tax Invoice', 'Issued', '00000000-0000-4000-8000-0000000000a2', 'TEST-LEDGER OLD', '2026-03-20', 'INR', 700, 700, 'TEST-YL-3');
insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, tds_amount, round_off, reference, currency, mode) values (pg_temp.co('rks'), '00000000-0000-4000-8000-0000000000b1', '2026-12-20', 980, 20, 0, 'TEST1234567', 'INR', 'Bank transfer');
insert into public.cfs_customers (id, tenant_id, zoho_id, name) values ('00000000-0000-4000-8000-0000000000c1', pg_temp.fx(), 'TEST-YL-1', 'TEST-LEDGER FX');
insert into public.cfs_customers (id, tenant_id, zoho_id, name, merged_into) values ('00000000-0000-4000-8000-0000000000c2', pg_temp.fx(), 'TEST-YL-2', 'TEST-LEDGER FX OLD NAME', '00000000-0000-4000-8000-0000000000c1');
insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, invoice_date, customer_id, customer_name, subtotal, total, status, gst_mode)
  select pg_temp.fx(), (select code from public.cfs_partners limit 1), 'TEST-YLF-' || n, date '2026-12-01' + n, ('00000000-0000-4000-8000-0000000000c' || n)::uuid, 'TEST', 100, 100 * n, 'issued', 'intra' from generate_series(1, 2) n;
set local session_replication_role = origin;
create or replace function pg_temp.r(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.year_ledger_list()->'rows') x where x->>'name' = p $$;

select pg_temp.be('sud', 'rks');
select pg_temp.eq('30 December: nothing opens by itself', (select public.year_ledger_list(true)), null::jsonb);
select pg_temp.eq('but Finance shows the year so far', (select (public.year_ledger_list()->>'fy') || ' ' || (public.year_ledger_list()->>'open') || ' ' || (public.year_ledger_list()->>'starts')), '2627 false 2027-03-02');
select pg_temp.back(); select pg_temp.day('2027-03-01'); select pg_temp.be('sud', 'rks'); select pg_temp.eq('1 March: not yet', (select public.year_ledger_list(true)), null::jsonb);
select pg_temp.back(); select pg_temp.day('2027-03-02'); select pg_temp.be('sud', 'rks'); select pg_temp.eq('2 March: it opens', (select public.year_ledger_list(true)->>'open'), 'true');
select pg_temp.eq('invoiced without the draft, received with TDS', (select (pg_temp.r('TEST-LEDGER ONE')->>'invoiced') || ' ' || (pg_temp.r('TEST-LEDGER ONE')->>'received') || ' ' || (pg_temp.r('TEST-LEDGER ONE')->>'state')), '1000.00 1000.00 todo');
select pg_temp.eq('a customer of the year before is not asked', (select pg_temp.r('TEST-LEDGER OLD')), null::jsonb);
select pg_temp.eq('our side: TDS apart', (select x->>'tds' from jsonb_array_elements(public.year_ledger_one('00000000-0000-4000-8000-0000000000a1')->'docs') x where x->>'kind' = 'Receipt'), '20.00');
select pg_temp.no($$select public.year_ledger_asked(array['00000000-0000-4000-8000-0000000000a2']::uuid[], 'Mail')$$, 'no invoice or payment');
select pg_temp.no($$select public.year_ledger_asked(array['00000000-0000-4000-8000-0000000000a1']::uuid[], 'Pigeon')$$, 'Say how');
select public.year_ledger_asked(array['00000000-0000-4000-8000-0000000000a1']::uuid[], 'Mail');
select pg_temp.eq('asked, by whom', (select (pg_temp.r('TEST-LEDGER ONE')->>'state') || ' ' || (pg_temp.r('TEST-LEDGER ONE')->>'asked_how')), 'asked Mail');
select pg_temp.no($$select public.year_ledger_close('00000000-0000-4000-8000-0000000000a1', 'x')$$, 'Upload the customer');
select pg_temp.no($$select public.year_ledger_close('00000000-0000-4000-8000-0000000000a1', 'x', true)$$, 'Only an Admin');
select pg_temp.no($$select public.year_ledger_save('00000000-0000-4000-8000-0000000000a1', 'x/y', 'a.xlsx', '[]', 1, false, 0, null, 1)$$, 'Upload the ledger file');
select set_config('my.p', pg_temp.co('rks')::text || '/2627/00000000-0000-4000-8000-0000000000a1/1.xlsx', true);
insert into storage.objects (bucket_id, name) values ('year-ledgers', current_setting('my.p'));
select pg_temp.no($$insert into storage.objects (bucket_id, name) values ('year-ledgers', pg_temp.co('kinetic')::text || '/2627/a/1.xlsx')$$, 'row-level security');
select public.year_ledger_save('00000000-0000-4000-8000-0000000000a1', current_setting('my.p'), 'a.xlsx', '[]', 200, true, 0, null, 1);
select pg_temp.no($$select public.year_ledger_close('00000000-0000-4000-8000-0000000000a1', ' ')$$, 'still a difference');
select public.year_ledger_close('00000000-0000-4000-8000-0000000000a1', 'TDS of March');
select pg_temp.eq('closed', (select (pg_temp.r('TEST-LEDGER ONE')->>'state') || ' ' || (pg_temp.r('TEST-LEDGER ONE')->>'close_note')), 'closed TDS of March');
select pg_temp.no($$select public.year_ledger_asked(array['00000000-0000-4000-8000-0000000000a1']::uuid[], 'Mail')$$, 'year is closed');
select pg_temp.no($$select public.year_ledger_reopen('00000000-0000-4000-8000-0000000000a1')$$, 'Only an Admin');
select pg_temp.no($$select * from public.year_ledgers$$, 'permission denied');
select pg_temp.be('chi', 'rks'); select pg_temp.eq('Chitra gets no pop-up', (select public.year_ledger_list(true)), null::jsonb); select pg_temp.no('select public.year_ledger_list()', 'do not have access');
select pg_temp.no($$select public.year_ledger_one('00000000-0000-4000-8000-0000000000a1')$$, 'do not have access');
select pg_temp.eq('nor the file', (select count(*) from storage.objects where bucket_id = 'year-ledgers'), 0::bigint);
select pg_temp.be('sid', 'rks'); select public.year_ledger_reopen('00000000-0000-4000-8000-0000000000a1'); select pg_temp.eq('an Admin opened it again', (select pg_temp.r('TEST-LEDGER ONE')->>'state'), 'received');
select pg_temp.be('sid', 'kinetic'); select pg_temp.eq('Kinetic sees nothing of RKS', (select pg_temp.r('TEST-LEDGER ONE')), null::jsonb);
select pg_temp.no($$select public.year_ledger_one('00000000-0000-4000-8000-0000000000a1')$$, 'not found'); select pg_temp.eq('nor its file', (select count(*) from storage.objects where bucket_id = 'year-ledgers'), 0::bigint);
select pg_temp.back(); select pg_temp.day('2027-05-10'); select pg_temp.be('sud', 'rks');
select pg_temp.eq('10 May: still the year that ended, until all are closed', (select public.year_ledger_list(true)->>'fy'), '2627');
select pg_temp.back(); select pg_temp.day('2027-03-05');
create temp table fxk as select company_kind k from public.tenants where id = pg_temp.fx(); grant select on fxk to public;
select pg_temp.be('sid', (select k from fxk));
select pg_temp.eq('Fedrex: a merged name counts under the one that stays', (select pg_temp.r('TEST-LEDGER FX')->>'invoiced'), '300.00');
select pg_temp.eq('and its ledger has both invoices', (select jsonb_array_length(public.year_ledger_one('00000000-0000-4000-8000-0000000000c1')->'docs')), 2);
select public.year_ledger_close('00000000-0000-4000-8000-0000000000c1', 'Closed its business', true);
select pg_temp.eq('an Admin may close without a ledger, with the reason', (select (pg_temp.r('TEST-LEDGER FX')->>'state') || ' ' || (pg_temp.r('TEST-LEDGER FX')->>'skipped')), 'closed true');
rollback;
