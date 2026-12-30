#!/usr/bin/env bash
# Late papers on a closed booking (SQL 4027): who may add which, that nothing else opens, the same file twice, port invoices in Payables. On a LOCAL copy only, nothing is kept: tests/documents/late-papers-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
create function pg_temp.as_(u uuid, t uuid) returns void language plpgsql as $f$ begin
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true);
end $f$;
-- runs it as the person; '' = done, else the refusal
create function pg_temp.try_(q text) returns text language plpgsql as $f$ begin set local role authenticated; execute q; reset role; return ''; exception when others then reset role; return sqlerrm; end $f$;
do $$
declare t uuid; code text; su uuid; ch uuid; sid uuid; s record; p text; n int; r text; slot text;
begin
  select id into su from profiles where name like 'Sudarshan%'; select id into ch from profiles where name = 'Chitra Lad'; select id into sid from profiles where name = 'Siddharth Singh';
  foreach code in array array['rks', 'kinetic'] loop
    select id into t from tenants where portal_code = code;
    select * into s from ff_shipments x where tenant_id = t and deleted_at is null and coalesce(workflow_status, '') <> 'Cancelled'
       and not exists (select 1 from ff_doc_files f where f.ff_shipment_id = x.id and f.slot = 'LINE_FREIGHT_INV' and f.deleted_at is null) order by created_at limit 1;
    perform set_config('request.jwt.claims', '', true); update ff_shipments set closed_at = now(), reopen_until = null where id = s.id; assert ff_booking_locked(s.id), code || ': closed';
    p := t || '/' || s.id || '/';
    -- 1. Accounts add the four late papers, and only those
    perform pg_temp.as_(su, t);
    foreach slot in array array['LINE_LOCAL_INV', 'LINE_FREIGHT_INV', 'PAYMENT_PROOF', 'TDS_LETTER'] loop
      r := pg_temp.try_(format('select add_ff_doc_file(%L, %L, %L, %L, 100, %L)', s.id, slot, p || slot || '/1-test.pdf', 'test.pdf', 'application/pdf'));
      -- the TDS declaration has its own door (it is read first)
      if slot = 'TDS_LETTER' then insert into storage.objects (bucket_id, name) values ('ff-doc-files', t || '/receipts/tds-letters/' || s.id || '/1-test.pdf');
        perform pg_temp.as_(sid, t); r := pg_temp.try_(format('select tds_letter_check(%L, ''A made-up letter about TDS that was signed by hand'', ''ocr'', ''test.pdf'', %L, null, null, ''Seen by me'')', t || '/receipts/tds-letters/' || s.id || '/1-test.pdf', s.id)); assert r = '', code || ' read: ' || r;
        perform pg_temp.as_(su, t); r := pg_temp.try_(format('select add_tds_letter(%L, %L, %L, 100, %L)', s.id, t || '/receipts/tds-letters/' || s.id || '/1-test.pdf', 'test.pdf', 'application/pdf')); assert r = '', code || ' TDS: ' || r;
      else assert r = '', format('%s %s: %s', code, slot, r); end if;
    end loop;
    insert into storage.objects (bucket_id, name) values ('ff-doc-files', t || '/purchase-bills/' || s.id || '/2-b.pdf');
    r := pg_temp.try_(format('select line_invoice_add(%L, ''local'', %L, ''TEST-b.pdf'', 200, ''application/pdf'', ''TEST LINE'', ''TESTNO1'', null)', s.id, t || '/purchase-bills/' || s.id || '/2-b.pdf')); assert r = '', code || ' + Add, Purchase: ' || r;
    r := pg_temp.try_(format('select add_ff_doc_file(%L, ''LINE_FREIGHT_INV'', %L, ''two.pdf'', 100, ''application/pdf'')', s.id, p || 'LINE_FREIGHT_INV/2-two.pdf')); assert r <> '', code || ': a second line freight invoice stays refused';
    r := pg_temp.try_(format('select add_ff_doc_file(%L, ''CUST_LOCAL_INV'', %L, ''c.pdf'', 100, ''application/pdf'')', s.id, p || 'CUST_LOCAL_INV/1-c.pdf')); assert r ~ 'closed', code || ': our own invoice stays shut: ' || r;
    r := pg_temp.try_(format('select delete_ff_doc_file(id, ''test'') from ff_doc_files where ff_shipment_id = %L and slot = ''LINE_LOCAL_INV'' limit 1', s.id)); assert r ~ 'closed|never moved or removed', code || ': no removing after the close: ' || r;
    r := pg_temp.try_(format('update ff_shipments set remark = ''x'' where id = %L', s.id)); select count(*) into n from ff_shipments where id = s.id and remark = 'x'; assert n = 0, code || ': the booking itself stays shut';
    assert ff_booking_locked(s.id) and (select closed_at is not null from ff_shipments where id = s.id), code || ': still closed';
    -- 2. others: as before
    perform pg_temp.as_(ch, t);
    r := pg_temp.try_(format('select add_ff_doc_file(%L, ''LINE_LOCAL_INV'', %L, ''d.pdf'', 100, ''application/pdf'')', s.id, p || 'LINE_LOCAL_INV/3-d.pdf')); assert r <> '', code || ': not Chitra';
    -- 3. an Admin as before
    perform pg_temp.as_(sid, t);
    r := pg_temp.try_(format('select add_ff_doc_file(%L, ''CUST_LOCAL_INV'', %L, ''e.pdf'', 100, ''application/pdf'')', s.id, p || 'CUST_LOCAL_INV/4-e.pdf')); assert r = '', code || ' Admin: ' || r;
    -- 4. the very same file under another name, by its content
    insert into storage.objects (bucket_id, name, metadata) values ('ff-doc-files', p || 'LINE_LOCAL_INV/7-x.pdf', '{"eTag":"\"abc\"","size":321}'), ('ff-doc-files', p || 'LINE_LOCAL_INV/8-y.pdf', '{"eTag":"\"abc\"","size":321}');
    perform pg_temp.as_(su, t);
    r := pg_temp.try_(format('select add_ff_doc_file(%L, ''LINE_LOCAL_INV'', %L, ''x.pdf'', 321, ''application/pdf'')', s.id, p || 'LINE_LOCAL_INV/7-x.pdf')); assert r = '', code || ' first: ' || r;
    r := pg_temp.try_(format('select add_ff_doc_file(%L, ''LINE_LOCAL_INV'', %L, ''renamed.pdf'', 321, ''application/pdf'')', s.id, p || 'LINE_LOCAL_INV/8-y.pdf')); assert r <> '' and r !~* 'rename the file' and r ~ 'save each one as its own file', code || ': the same file renamed: ' || r;
  end loop;
  -- 5. Payables: RKS as before, Kinetic with what is entered here
  select id into t from tenants where portal_code = 'rks'; perform pg_temp.as_(sid, t);
  assert not exists (select 1 from fin_staff_ap('open', '2000-01-01', '2100-01-01') x where x.doc_id ~ '^[0-9a-f]{8}-'), 'RKS: Zoho bills only, as before';
  select id into t from tenants where portal_code = 'kinetic'; perform pg_temp.as_(su, t);
  update sales_purchase_docs set inv_total = 1180, inv_taxable = 1000, inv_gst = 180, inv_currency = 'INR', confirmed_at = coalesce(confirmed_at, now()) where tenant_id = t and vendor_invoice_no = 'TESTNO1';
  assert (select count(*) = 1 and bool_and(x.balance_inr = 1180 and x.booking_ref is not null) from fin_staff_ap('open', '2000-01-01', '2100-01-01') x where x.number = 'TESTNO1'), 'Kinetic: an unpaid vendor invoice entered here, once, with its booking';
  assert not exists (select 1 from fin_staff_ap('period', '2000-01-01', '2100-01-01') x where x.doc_id ~ '^[0-9a-f]{8}-'), 'Kinetic: the purchase register as before';
end $$;
rollback;
SQL
echo "late papers: ok"
