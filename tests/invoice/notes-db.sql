-- SQL 4031 on a local copy of the database that has an issued RKS tax invoice. Everything is rolled back. Run by tests/invoice/notes-db.sh
\set ON_ERROR_STOP 1
set client_min_messages = warning;
begin;
create temp table r(n serial, what text, ok boolean, got text);
create function pg_temp.be(p_ten uuid) returns void language plpgsql as $$ declare u uuid; begin
  select id into u from public.profiles where role = 'admin' and tenant_id is not null order by created_at limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.headers', json_build_object('x-sd-company', (select company_kind from public.tenants where id = p_ten))::text, true);
end $$;
select i.id as inv, i.tenant_id as ten, i.ff_shipment_id as ff, i.party_id as billed, i.invoice_date as on_day, (select p.id from public.parties p where p.tenant_id = i.tenant_id and p.id <> i.party_id and p.gstin is not null order by p.id limit 1) as other
  from public.invoices i join public.tenants t on t.id = i.tenant_id and t.company_kind = 'rks'
 where i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.currency = 'INR' and i.grand_total > 5000 and public._cn_left(i.id, null) = i.grand_total order by i.invoice_date desc limit 1 \gset
select pg_temp.be(:'ten');
insert into r(what, ok, got) select 'signed in for RKS', public.auth_tenant_id() = :'ten', public.auth_tenant_id()::text;
create function pg_temp.note(k text, inv uuid, ff uuid, party uuid, rate numeric) returns uuid language sql as $$ select public.save_invoice(jsonb_build_object('doc_type', k, 'against_invoice_id', inv, 'ff_shipment_id', ff, 'party_id', party, 'currency', 'INR',
  'lines', jsonb_build_array(jsonb_build_object('particulars', 'TEST', 'qty', 1, 'rate', rate, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 18)))) $$;
select pg_temp.note('credit_note', :'inv', :'ff', :'other', 1000) as cn \gset
select pg_temp.note('debit_note', :'inv', :'ff', :'other', 1000) as dn \gset
insert into r(what, ok, got) select 'a ' || lower(doc_kind) || ' goes to the customer of its invoice', party_id = :'billed', party_name from public.invoices where id in (:'cn', :'dn');
select public.save_invoice(jsonb_build_object('doc_type', 'sales', 'ff_shipment_id', :'ff', 'party_id', :'other', 'currency', 'INR', 'lines', (select jsonb_build_array(jsonb_build_object('item_id', id, 'particulars', name, 'qty', 1, 'rate', 10, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 18)) from public.invoice_items where tenant_id = :'ten' and active order by name limit 1))) as pf \gset
insert into r(what, ok, got) select 'a sales invoice still goes to the party chosen', party_id = :'other', party_name from public.invoices where id = :'pf';
select public.set_note_reason(:'cn', 'Rate correction', null), public.create_tax_invoice(:'cn');
insert into r(what, ok, got) select 'Sales register: a credit note is minus in all three columns', sub_total = -1000 and tax_total = -180 and total = -1180, concat_ws(' ', sub_total, tax_total, total)
  from public.fin_staff_ar('period', current_date - 400, current_date + 2) where doc_id = :'cn';
insert into r(what, ok, got) select 'Sales register: a tax invoice is plus', sub_total > 0 and total > 0, concat_ws(' ', sub_total, tax_total, total) from public.fin_staff_ar('period', :'on_day', :'on_day') where doc_id = :'inv';
insert into r(what, ok, got) select 'the invoice is held while a credit note is issued', prosrc like '%for no key update; -- 4031%', null from pg_proc where oid = 'public.guard_note_issue()'::regprocedure;
select case when ok then 'PASS ' else 'FAIL ' end || what || case when ok then '' else ' (' || coalesce(got, '') || ')' end from r order by n;
select case when bool_and(ok) and count(*) = 7 then 'notes-db ok' else 'FAILED' end from r;
rollback;
