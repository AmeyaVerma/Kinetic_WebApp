-- What customers owe, one figure (3645), on the money of money-db/seed.sql, on a LOCAL copy; rolled back.
\ir money-db/head.sql
create or replace function pg_temp.owe() returns jsonb language sql as $$ select rks_customers_owe(true) $$;
create or replace function pg_temp.rows() returns text language sql as $$ select string_agg(concat_ws(' ', r ->> 'no', r ->> 'ref', round((r ->> 'inr')::numeric)), ', ' order by r ->> 'no') from jsonb_array_elements(pg_temp.owe() -> 'rows') r where r ->> 'no' like 'TM/%' $$;
select pg_temp.sw('nv_profit', true), pg_temp.sw('finance_nvocc', true), pg_temp.sw('owed_one_figure', false);
-- 4032: a proforma is owed once it is approved, so TM/L1 is approved here
select pg_temp.pg();
insert into rks_invoice_approvals (tenant_id, invoice_id, doc_kind, status, fingerprint, sent_at) select tenant_id, id, 'Proforma', 'Approved', _rks_appr_fingerprint(id), now() from invoices where erp_ref = 'TM/L1' or invoice_no = 'TM/L1';
\echo == off
select pg_temp.me('sid'); select pg_temp.is('Home gets nothing, as before', pg_temp.owe()::text, null);
select pg_temp.is('a debit note on its own is not in the old list', (select count(*)::text from fin_staff_ar('open', null, null) where number = 'TM/D1'), '0');
\echo == on
select pg_temp.sw('owed_one_figure', true); select pg_temp.me('sid');
select pg_temp.rows();
select pg_temp.is('Home, NVOCC', (select concat_ws(' ', count(*), round(sum((r ->> 'inr')::numeric))) from jsonb_array_elements(pg_temp.owe() -> 'rows') r where r ->> 'no' in ('TM/F1', 'TM/L1', 'TM/D1', 'TM/R1')), '4 269620');
select pg_temp.is('the booking on each', (select string_agg(concat_ws(' ', r ->> 'no', r ->> 'ref'), ', ' order by r ->> 'no') from jsonb_array_elements(pg_temp.owe() -> 'rows') r where r ->> 'no' in ('TM/F1', 'TM/L1', 'TM/D1', 'TM/R1')), 'TM/D1 TM-M1, TM/F1 TM-X1, TM/L1 TM-X1, TM/R1 TM-X1');
select pg_temp.is('Finance shows the same total', (select round(sum(balance_inr))::text from fin_staff_ar('open', null, null)), round((pg_temp.owe() ->> 'inr')::numeric)::text);
select pg_temp.is('and the owner page', (select round((fin_owner_figures('kinetic', current_date) #>> '{overdue,now,inr}')::numeric)::text), round((pg_temp.owe() ->> 'late_inr')::numeric)::text);
select pg_temp.is('and the Company report', (select sum((r ->> 'inr')::numeric)::text from jsonb_array_elements(md_company_report() -> 'owed') r where r ->> 'part' <> 'group'), (select sum(round((r ->> 'inr')::numeric))::text from jsonb_array_elements(pg_temp.owe() -> 'rows') r where r ->> 'part' <> 'group'));
select pg_temp.is('the parts add up', (select round((pg_temp.owe() #>> '{nvocc,inr}')::numeric + (pg_temp.owe() #>> '{freight,inr}')::numeric + coalesce(sum((r ->> 'inr')::numeric) filter (where r ->> 'ff' is null and r ->> 'nv' is null), 0))::text from jsonb_array_elements(pg_temp.owe() -> 'rows') r where r ->> 'part' <> 'group'), round((pg_temp.owe() ->> 'inr')::numeric)::text);
select pg_temp.is('the agent statement on its own line only', (select concat_ws(' ', a ->> 'ref', a ->> 'balance', a ->> 'inr') from jsonb_array_elements(pg_temp.owe() #> '{agents,rows}') a where a ->> 'ref' = 'TM-SOA'), 'TM-SOA 930.00 74400.00');
select pg_temp.is('old imported drafts are not owed', (select count(*)::text from jsonb_array_elements(pg_temp.owe() -> 'rows') r join invoices i on i.id::text = r ->> 'id' where not i.made_in_erp and i.status = 'Draft'), '0');
select pg_temp.me('sud'); select pg_temp.is('staff get the customers, not the agents', concat_ws(' ', pg_temp.owe() ? 'agents', (pg_temp.owe() ->> 'n')::int > 0), 'f t');
select pg_temp.t('sud', 'the figure behind it', 'select doc_id from _rks_owed(auth_tenant_id()) limit 1', 'permission denied');
select pg_temp.rks('sid'); select pg_temp.is('RKS has no Kinetic keys', (select string_agg(k, ',' order by k) from jsonb_object_keys(rks_customers_owe(false)) k), 'customers,held,inr,late_inr,late_n,n,parts');
rollback;
