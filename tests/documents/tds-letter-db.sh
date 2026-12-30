#!/usr/bin/env bash
# Only a TDS letter is taken as one (SQL 4014): what counts as one, every door, the Admin's way through, the portal, Fedrex as before. On a LOCAL copy only, nothing is kept: tests/documents/tds-letter-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
create function pg_temp.as_(u uuid, t uuid) returns void language plpgsql as $f$ begin
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true);
end $f$;
-- the format as it comes back from a scan, and pieces changed in it
create function pg_temp.fm(us text, cust text, inv text, old text default 'zzz', new text default '') returns text language sql as $f$ select replace(format(E'ACME Letterhead\nDate: 26/12/2026\nTo,\n%s\nShop 1, Mumbai 400080\nSubject: Tax deducted at source (TDS) deducted on invoice No. %3$s\nCompany Name: %2$s\nCompany PAN No.: AAAAA1111A\nCompany TAN No.: MUMA12345B\nDear Sir,\nThis is to inform you that we have deducted TDS 2 %% against invoice No. %3$s Date 23/12/2026.\nNet Amount: INR 1,000.00\nTDS Amount: INR 20.00\nTotal Amount: INR 1,180.00\nPaid Amount: INR 1,160.00\nWe hereby confirm that TDS certificate due to you will be issued within the due date.\nFollowing are the contact details of the person for getting TDS Certificates.\nName of the account person: Rahul Sample\nTelephone No.: 98200 00000\nEmail Id: a@acme.example\nAdditional contact person for collecting TDS certificate, if any:\nThanking you,\nFor %2$s\n(Signature / Stamp)\nNote: in case of non-receipt of TDS credit in 26AS, we are free to lodge an official complaint to the TDS officials.', us, cust, inv), old, new) $f$;
-- 1. what counts (made-up papers)
create temp table c(want text, t text, page text default '{"head":200,"sign":170,"stamp":170}');
do $$ declare rk text := 'RKS GLOBAL LOGISTICS PRIVATE LIMITED'; a text := 'ACME TILES LTD'; n text := 'RKS2627061'; begin
  insert into c(want, t) values ('declaration', pg_temp.fm(rk, a, n)), ('declaration', pg_temp.fm(rk, a, 'RK52627O61')), ('not-us', pg_temp.fm('KINETIC INTERNATIONAL LOGISTICS PVT LTD', a, n)), ('not-theirs', pg_temp.fm(rk, 'BRIGHT STONE', n)), ('not-theirs', pg_temp.fm(rk, a, 'RKS2627099')), ('not-theirs', pg_temp.fm(rk, 'BRIGHT STONE', n, 'a@acme.example', 'accounts@acmetiles.example')),
    ('not-filled', pg_temp.fm(rk, a, n, 'MUMA12345B')), ('not-filled', pg_temp.fm(rk, a, n, 'Rahul Sample')), ('not-filled', pg_temp.fm(rk, a, n, 'INR 20.00')), ('not-filled', pg_temp.fm(rk, a, n, 'Date: 26/12/2026', 'Date:')), ('not-filled', pg_temp.fm(rk, a, n, 'TDS 2 %', 'TDS %')), ('not-filled', pg_temp.fm(rk, a, n, '98200 00000')),
    ('certificate', 'FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor ACME TILES LIMITED TAN MUMA12345B'), ('certificate', 'FORM No. 131 Certificate under section 395 of the Income-tax Act, 2025 for tax deducted at source. Deductor ACME TILES LIMITED'),
    ('not-theirs', 'FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor BRIGHT STONE LIMITED'),
    ('not-format', 'ACME TILES LTD TDS Declaration. Dear Sir, we hereby declare that we have deducted TDS on your invoice RKS2627061 and will deposit the same with the Government'),
    ('advice', 'Payment Advice. Dear Sir, we have remitted Rs 413340 to your account. TDS deducted 7126. UTR RATN52026 Acme Tiles Ltd. TDS certificate in Form 16A will be issued'), ('advice', 'Dear Sir, Acme Tiles Ltd has remitted Rs 5000 by NEFT UTR 12345 to your account after TDS deducted of Rs 100'),
    ('invoice', 'TAX INVOICE RKS Global Logistics. Bill to Acme Tiles Ltd. SAC 996521 IGST 18% Total 420467. TDS to be deducted under section 194C'), ('bl', 'BILL OF LADING Shipper Acme Tiles Ltd Consignee to order Notify party same Vessel MSC ANNA Port of loading Mersin'),
    ('challan', 'Income Tax Department Challan Receipt ITNS 281 Name ACME TILES LTD TAN MUMA12345B BSR code 0510308 Challan No 02134 TDS payable'), ('statement', 'Statement of account Acme Tiles Ltd Opening balance 1000 debit credit closing balance 5000 TDS 200 period April to December'),
    ('other', 'Acme Tiles Ltd packing list 600 cartons of ceramic tiles net weight 26000 kgs gross weight 26100 kgs'), ('unreadable', '12 34 x y');
  insert into c values ('no-letterhead', pg_temp.fm(rk, a, n), '{"head":3,"sign":170,"stamp":170}'), ('not-signed', pg_temp.fm(rk, a, n), '{"head":200,"sign":2,"stamp":0}'), ('not-stamped', pg_temp.fm(rk, a, n), '{"head":200,"sign":62,"stamp":0}'), ('no-letterhead', pg_temp.fm(rk, a, n), null);
end $$;
do $$ declare r record; begin for r in select *, public._tds_letter_verdict(t, '{"names":["ACMETILES"],"nums":["RKS2627061"],"us":["RKSGLOBAL"]}', page::jsonb) v from c loop
  assert r.v ->> 'kind' = r.want and (r.v ->> 'ok')::boolean = (r.want in ('declaration', 'certificate')), format('%s, not %s: %s', r.want, r.v, left(r.t, 700)); end loop; end $$;
do $$
declare rks uuid := (select id from tenants where portal_code = 'rks'); kl uuid := (select id from tenants where portal_code = 'kinetic'); fx uuid := (select id from tenants where portal_code = 'fedrex');
  sid uuid; ch uuid; su uuid; cu uuid; i record; k record; p text; j jsonb; good text; ink jsonb := '{"head":200,"sign":170,"stamp":170}'; bad text := 'Payment Advice. We have remitted Rs 413340 to your account. Beneficiary name RKS GLOBAL. Net 413340 UTR RATN52026 paid against your bills';
begin
  select id into sid from profiles where name = 'Siddharth Singh'; select id into ch from profiles where name = 'Chitra Lad'; select id into su from profiles where name = 'Sudarshan Birwedkar';
  select n.*, f.id ff into i from invoices n join ff_shipments f on f.id = n.ff_shipment_id where n.tenant_id = rks and n.type = 'AR' and n.doc_kind = 'Tax Invoice' and n.deleted_at is null and n.cancelled_at is null and n.party_name is not null and not coalesce(f.lc_closed, false) and f.closed_at is null order by n.created_at desc limit 1;
  set local session_replication_role = replica; update invoices set party_name = 'ACME TILES LTD', subtotal = 1000, grand_total = 1180, total_inr = 1180, currency = 'INR', invoice_date = '2026-12-23' where id = i.id; update parties set pan = 'AAAAA1111A' where id = i.party_id; delete from invoice_receipts where invoice_id in (select id from invoices where ff_shipment_id = i.ff);
  insert into invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, tds_amount) values (rks, i.id, '2026-12-22', 1160, 'INR', 'Bank transfer', 20); set local session_replication_role = origin; i.party_name := 'ACME TILES LTD'; -- a made-up name, the copy's own are scrambled
  good := pg_temp.fm('RKS GLOBAL LOGISTICS PRIVATE LIMITED', i.party_name, i.invoice_no); p := rks || '/receipts/tds-letters/' || i.ff || '/1-t.pdf';
  insert into storage.objects (bucket_id, name) values ('ff-doc-files', p), ('ff-doc-files', p || '2');
  -- 2. a freight booking: nothing goes in unread, nor after a no, nor unsigned, nor with another file's yes
  perform pg_temp.as_(su, rks); set local role authenticated;
  begin perform add_tds_letter(i.ff, p, 't.pdf', 10, 'application/pdf'); raise exception 'taken unread' using errcode = 'XX001'; exception when check_violation then null; end;
  j := tds_letter_check(p, bad, 'text', 't.pdf', i.ff); assert not (j ->> 'ok')::boolean and j ->> 'kind' = 'advice', 'an advice is refused';
  j := tds_letter_check(p, good, 'ocr', 't.pdf', i.ff); assert j ->> 'kind' = 'no-letterhead', 'nothing measured on the page: ' || j::text;
  begin perform add_tds_letter(i.ff, p, 't.pdf', 10, 'application/pdf'); raise exception 'taken after a no' using errcode = 'XX001'; exception when check_violation then null; end;
  begin perform tds_letter_check(p, bad, 'text', 't.pdf', i.ff, null, null, 'I say it is one'); raise exception 'staff let it through' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
  begin insert into tds_letter_checks (tenant_id, path, how, ok, kind, checked_by) values (rks, p, 'text', true, 'x', su); raise exception 'written straight' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
  assert (select count(*) from tds_letter_checks) = 0, 'staff do not read the list';
  j := tds_letter_check(p, good, 'ocr', 't.pdf', i.ff, p_page => ink); assert (j ->> 'ok')::boolean, 'a declaration passes: ' || j::text;
  begin perform add_tds_letter(i.ff, p || '2', 't.pdf', 10, 'application/pdf'); raise exception 'the yes was used for another file' using errcode = 'XX001'; exception when check_violation then null; end;
  perform add_tds_letter(i.ff, p, 't.pdf', 10, 'application/pdf');
  -- the format: our name, the invoice and its amounts
  j := tds_format(i.ff); assert j -> 'us' ->> 'name' ilike 'RKS GLOBAL%' and length(j -> 'us' ->> 'address') > 5, 'to RKS'; assert exists (select 1 from jsonb_array_elements(j -> 'invoices') x where x ->> 'no' = coalesce(i.zoho_invoice_number, i.erp_ref, i.invoice_no) and (x ->> 'total')::numeric > 0), 'the invoice is on it';
  reset role; assert _tds_letter_in(rks, i.ff, null), 'the declaration is in';
  -- 3. an Admin, with a reason; kept with the reason
  perform pg_temp.as_(sid, rks); set local role authenticated;
  begin perform tds_letter_check(p || '2', bad, 'ocr', 't2.pdf', i.ff, null, null, 'x'); raise exception 'no real reason' using errcode = 'XX001'; exception when check_violation then null; end;
  j := tds_letter_check(p || '2', bad, 'ocr', 't2.pdf', i.ff, null, null, 'Handwritten, seen by me'); assert (j ->> 'ok')::boolean and j ->> 'kind' = 'admin', 'Admin lets it through';
  perform add_tds_letter(i.ff, p || '2', 't.pdf', 10, 'application/pdf');
  assert (select admin_reason = 'Handwritten, seen by me' and checked_by_name = 'Siddharth Singh' from tds_letter_checks where kind = 'admin'), 'who and why'; assert (select count(*) from tds_letter_checks where path like p || '%') = 4, 'every answer is kept'; reset role;
  -- 4. the Documents tab's own door; another document of the same booking is not held up; amounts only to those who read invoices
  perform pg_temp.as_(ch, rks); set local role authenticated;
  begin perform add_ff_doc_file(i.ff, 'TDS_LETTER', rks || '/' || i.ff || '/TDS_LETTER/1-x.pdf', 'x.pdf', 10, 'application/pdf'); raise exception 'another door' using errcode = 'XX001'; exception when check_violation then null; end;
  perform add_ff_doc_file(i.ff, 'VGM', rks || '/' || i.ff || '/VGM/1-x.pdf', 'x.pdf', 10, 'application/pdf');
  j := tds_format(i.ff); assert can_read_invoices() or not exists (select 1 from jsonb_array_elements(j -> 'invoices') x where x ->> 'total' is not null), 'amounts shown'; reset role;
  -- 5. moved from the payment advice
  perform pg_temp.as_(sid, rks); insert into ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path) values (rks, i.ff, 'PAYMENT_PROOF', 99, 'upload', 'Uploaded', 'a', 'pp/1');
  begin perform move_ff_doc_file((select id from ff_doc_files where storage_path = 'pp/1'), 'TDS_LETTER'); raise exception 'moved unread' using errcode = 'XX001'; exception when check_violation then null; end;
  -- 6. Kinetic NVOCC and an invoice: to Kinetic, not to RKS
  select b.id, n.id inv, coalesce(n.erp_ref, n.invoice_no, n.proforma_no) no, coalesce(n.party_name, q.legal_name) cust into k from invoices n join bookings b on b.id = n.booking_id left join parties q on q.id = n.party_id where n.tenant_id = kl and n.type = 'AR' and n.deleted_at is null and n.cancelled_at is null and coalesce(n.doc_kind, '') !~* 'credit' and coalesce(n.party_name, q.legal_name) is not null limit 1;
  set local session_replication_role = replica; update invoices set erp_ref = coalesce(erp_ref, 'KLTEST0001'), party_name = 'ACME TILES LTD', subtotal = 1000, grand_total = 1180, total_inr = 1180, currency = 'INR', invoice_date = '2026-12-23' where id = k.inv returning erp_ref, party_name into k.no, k.cust; update parties set pan = 'AAAAA1111A' where id = (select party_id from invoices where id = k.inv); update invoice_receipts set tds_amount = 20 where invoice_id = k.inv; set local session_replication_role = origin;
  perform pg_temp.as_(sid, kl); set local role authenticated;
  begin insert into booking_documents (booking_id, doc_type, status, storage_path) values (k.id, 'TDS_LETTER', 'uploaded', k.id || '/TDS_LETTER/1'); raise exception 'nvocc unread' using errcode = 'XX001'; exception when check_violation then null; end;
  j := tds_format(null, k.id); assert j -> 'us' ->> 'name' ilike 'KINETIC INTERNATIONAL%' and jsonb_array_length(j -> 'invoices') > 0, 'to Kinetic';
  j := tds_letter_check(k.id || '/TDS_LETTER/1', pg_temp.fm('RKS GLOBAL LOGISTICS PRIVATE LIMITED', k.cust, k.no), 'ocr', 'n.jpg', null, k.id, p_page => ink); assert j ->> 'kind' = 'not-us', 'addressed to RKS: ' || j::text;
  j := tds_letter_check(k.id || '/TDS_LETTER/1', pg_temp.fm('KINETIC INTERNATIONAL LOGISTICS PVT. LTD.', k.cust, k.no), 'ocr', 'n.jpg', null, k.id, p_page => ink); assert (j ->> 'ok')::boolean, 'nvocc declaration: ' || j::text;
  insert into booking_documents (booking_id, doc_type, status, storage_path) values (k.id, 'TDS_LETTER', 'uploaded', k.id || '/TDS_LETTER/1');
  begin perform tds_letter_check('x/other', good, 'text', 't.pdf', i.ff); raise exception 'a booking of the other company' using errcode = 'XX001'; exception when no_data_found then null; end;
  assert jsonb_array_length(coalesce(tds_format(i.ff) -> 'invoices', '[]')) = 0, 'an RKS invoice seen from Kinetic'; reset role;
  -- 4066: a Kinetic NVOCC booking's own row, and the one on the invoice
  set local session_replication_role = replica; delete from invoice_receipts where invoice_id in (select id from invoices where booking_id = k.id); insert into invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, tds_amount) values (kl, k.inv, '2026-12-23', 1, 'INR', 'Bank transfer', 20); set local session_replication_role = origin;
  perform pg_temp.as_(sid, kl); assert not (tds_letter_status(null, k.id) ->> 'pending')::boolean, 'nvocc in';
  perform remove_tds_letter('nv', (select id from booking_documents where booking_id = k.id and doc_type = 'TDS_LETTER'), 'wrong file');
  assert (tds_letter_status(null, k.id) ->> 'pending')::boolean and (tds_letter_status(null, k.id) ->> 'letter') is null, 'a removed nvocc file no longer counts';
  insert into storage.objects (bucket_id, name) values ('ff-doc-files', kl || '/receipts/tds-letters/' || k.inv || '/1.pdf');
  j := tds_letter_check(kl || '/receipts/tds-letters/' || k.inv || '/1.pdf', pg_temp.fm('KINETIC INTERNATIONAL LOGISTICS PVT. LTD.', k.cust, k.no), 'ocr', 'n.jpg', null, null, k.inv, p_page => ink); assert (j ->> 'ok')::boolean, 'on the invoice: ' || j::text;
  perform add_invoice_tds_letter(k.inv, kl || '/receipts/tds-letters/' || k.inv || '/1.pdf', 'n.pdf', 10, 'application/pdf'); assert not (tds_letter_status(null, k.id) ->> 'pending')::boolean, 'in again';
  perform remove_tds_letter('inv', k.inv, 'wrong file'); assert (tds_letter_status(null, k.id) ->> 'pending')::boolean and (select tds_letter is null from invoices where id = k.inv), 'taken off the invoice';
  begin update invoices set tds_letter = jsonb_build_object('path', 'x/1') where id = k.inv; raise exception 'invoice unread' using errcode = 'XX001'; exception when check_violation then null; end;
  -- 7. a customer's own login: its own invoices only, and no format of another's
  select a.user_id into cu from portal_accounts a join profiles pr on pr.id = a.user_id where a.tenant_id = rks and pr.role = 'customer' and a.party_id is not null limit 1;
  delete from portal_temp_passwords where user_id = cu; -- has set its own password
  set local session_replication_role = replica; update profiles set tenant_id = rks where id = cu; set local session_replication_role = origin;
  if cu is not null then perform pg_temp.as_(cu, rks); set local role authenticated; j := tds_format(null, null, null, null);
    assert length(j -> 'customer' ->> 'name') > 2, 'the customer''s own name on a blank format';
    assert not exists (select 1 from jsonb_array_elements(coalesce(j -> 'invoices', '[]')) x where not exists (select 1 from rks_portal_invoices() v where v.id::text = x ->> 'id')), 'an invoice not published to the customer';
    begin perform tds_letter_check(p, bad, 'text', 't.pdf', null, null, null, 'let me in please'); raise exception 'a customer let it through' using errcode = 'XX001'; exception when insufficient_privilege then null; end; reset role; end if;
  -- 8. Fedrex: as before
  assert not _tds_scan_on(fx) and _tds_scan_on(rks) and _tds_scan_on(kl), 'RKS and Kinetic only';
  assert not has_function_privilege('anon', 'public.tds_letter_check(text,text,text,text,uuid,uuid,uuid,text,jsonb)', 'execute') and not has_function_privilege('anon', 'public.tds_format(uuid,uuid,uuid,text)', 'execute') and not has_function_privilege('authenticated', 'public._tds_letter_verdict(text,jsonb,jsonb)', 'execute')
     and not has_function_privilege('authenticated', 'public._tds_letter_invoices(uuid,uuid,uuid,uuid,uuid)', 'execute'), 'rights';
end $$;
-- 9. 4056: every value on the paper against the invoice, one paper per invoice, and the customer's next booking
do $$ declare rks uuid := (select id from tenants where portal_code = 'rks'); kl uuid := (select id from tenants where portal_code = 'kinetic'); co uuid; sid uuid; i record; o record; d uuid; p text; j jsonb; r record; msg text;
  ink jsonb := '{"head":200,"sign":170,"stamp":170}'; us text; good text; n int;
begin
  select id into sid from profiles where name = 'Siddharth Singh';
  foreach co in array array[rks, kl] loop
    select legal_name into us from company_settings where tenant_id = co;
    -- two bookings of one customer: i has a Tax Invoice with TDS, o a proforma
    select f.id ff, f.ref into i from ff_shipments f where f.tenant_id = co and f.deleted_at is null and f.closed_at is null and not coalesce(f.lc_closed, false) order by f.created_at limit 1;
    select f.id ff, f.ref into o from ff_shipments f where f.tenant_id = co and f.deleted_at is null and f.closed_at is null and not coalesce(f.lc_closed, false) and f.id <> i.ff order by f.created_at limit 1;
    set local session_replication_role = replica;
    insert into parties (tenant_id, code, legal_name, display_name, pan) values (co, 'TESTZEN', 'ZENITH STONE PVT LTD', 'ZENITH STONE PVT LTD', 'BBBBB2222B') returning id into d;
    insert into invoices (tenant_id, type, doc_kind, invoice_no, series, erp_ref, party_id, party_name, ff_shipment_id, subtotal, grand_total, total_inr, currency, invoice_date, tax_invoice_at, status, made_in_erp, locked_at)
      values (co, 'AR', 'Tax Invoice', 'TEST-900001', 'TEST', 'TEST-900001', d, 'ZENITH STONE PVT LTD', i.ff, 356327.60, 420467, 420467, 'INR', '2026-12-24', now() - interval '3 days', 'Paid', true, now()),
             (co, 'AR', 'Tax Invoice', 'TEST-900002', 'TEST', 'TEST-900002', d, 'ZENITH STONE PVT LTD', i.ff, 12000, 14160, 14160, 'INR', '2026-12-28', now() - interval '3 days', 'Paid', true, now()),
             (co, 'AR', 'Proforma', 'TEST-900003', 'TEST', 'TEST-900003', d, 'ZENITH STONE PVT LTD', o.ff, 100, 118, 118, 'INR', '2026-12-29', null, 'Draft', true, null);
    insert into invoice_lines (tenant_id, invoice_id, line_no, particulars, amount) select co, id, 1, 'x', 100 from invoices where tenant_id = co and invoice_no = 'TEST-900003';
    insert into invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, tds_amount) select co, id, '2026-12-23', 1, 'INR', 'Bank transfer', case invoice_no when 'TEST-900001' then 7126.55 else 240.97 end from invoices where tenant_id = co and invoice_no in ('TEST-900001', 'TEST-900002');
    set local session_replication_role = origin;
    perform set_config('request.jwt.claims', '', true); perform pg_temp.as_(sid, co);
    good := replace(replace(replace(replace(replace(replace(pg_temp.fm(us, 'ZENITH STONE PVT LTD', 'TEST-900001'), 'AAAAA1111A', 'BBBBB2222B'), '23/12/2026', '24 Dec 2026'), 'INR 1,000.00', 'INR 3,56,327.60'), 'INR 20.00', 'INR 7,126.55'), 'INR 1,180.00', 'INR 4,20,467.00'), 'INR 1,160.00', 'INR 4,13,340.45');
    -- three days are allowed, the fourth is not
    assert not exists (select 1 from _tds_late(co, d, o.ff, null)), 'day 3 is still in time';
    set local session_replication_role = replica; update invoices set tax_invoice_at = now() - interval '4 days' where tenant_id = co and party_id = d and doc_kind = 'Tax Invoice'; set local session_replication_role = origin;
    assert (select count(*) from _tds_late(co, d, o.ff, null)) = 2, 'both are late on day 4'; assert not exists (select 1 from _tds_late(co, d, i.ff, null)), 'the booking''s own invoices do not hold it';
    assert not exists (select 1 from _tds_late(case co when rks then kl else rks end, d, null, null)), 'the other company is not held';
    select id into r from invoices where tenant_id = co and invoice_no = 'TEST-900003';
    perform set_config('app.rks_tax_override', '1', true); update invoices set tax_override_at = now() where id = r.id; perform set_config('app.rks_tax_override', '', true); -- past the payment check, so only this rule is left
    assert jsonb_array_length(rks_tax_invoice_check(r.id) -> 'tds_late') = 2, 'the screen is told';
    set local session_replication_role = replica; update ff_shipments set customer_id = null where id = o.ff; set local session_replication_role = origin;
    begin perform create_tax_invoice(r.id); raise exception 'made' using errcode = 'XX001'; exception when restrict_violation then get stacked diagnostics msg = message_text; end;
    raise notice '%', msg;
    -- the values
    p := co || '/receipts/tds-letters/' || i.ff || '/9-t.pdf';
    j := tds_letter_check(p, good, 'ocr', 't.pdf', i.ff, p_page => ink); assert (j ->> 'ok')::boolean and jsonb_array_length(j -> 'for') = 1, 'right paper: ' || j::text;
    j := tds_letter_check(p || 'n', replace(good, '4,20,467.00', '420467 00'), 'ocr', 't.pdf', i.ff, p_page => ink); assert (j ->> 'ok')::boolean, 'a scan that lost its commas and point: ' || j::text;
    for r in select * from (values ('3,56,327.60', '3,65,327.60', 'net amount'), ('7,126.55', '7,982.00', 'TDS amount'), ('4,20,467.00', '4,20,476.00', 'total amount'), ('4,13,340.45', '4,20,467.00', 'paid amount'), ('TDS 2 %', 'TDS 10 %', 'TDS 10%'), ('24 Dec 2026', '21 Dec 2026', 'invoice date'),
        ('BBBBB2222B', 'CCCCC3333C', 'PAN'), ('Company Name: ZENITH STONE', 'Company Name: BRIGHT STONE', 'company name')) x(a, b, want) loop
      assert strpos(good, r.a) > 0, 'test text ' || r.a;
      j := tds_letter_check(p || 'w', replace(good, r.a, r.b), 'ocr', 't.pdf', i.ff, p_page => ink);
      assert not (j ->> 'ok')::boolean and (j ->> 'kind' = 'mismatch' and strpos(j ->> 'why', r.want) > 0), r.want || ' let through: ' || j::text; end loop;
    j := tds_letter_check(p || 'v', good, 'ocr', 't.pdf', i.ff, null, (select id from invoices where tenant_id = co and invoice_no = 'TEST-900002'), p_page => ink); assert j ->> 'kind' = 'mismatch', 'another invoice''s paper: ' || j::text;
    -- filed: that invoice is done, the other on the same booking is not
    insert into storage.objects (bucket_id, name) values ('ff-doc-files', p); perform add_tds_letter(i.ff, p, 't.pdf', 10, 'application/pdf');
    assert (select string_agg(no, ',') from _tds_late(co, d, o.ff, null)) = 'TEST-900002', 'only the other is still late';
    assert (tds_letter_status(i.ff) ->> 'pending')::boolean, 'the booking still waits for one';
    good := replace(replace(replace(replace(replace(replace(pg_temp.fm(us, 'ZENITH STONE PVT LTD', 'TEST-900002'), 'AAAAA1111A', 'BBBBB2222B'), '23/12/2026', '28.12.2026'), 'INR 1,000.00', 'INR 12,000.00'), 'INR 20.00', 'INR 240.00'), 'INR 1,180.00', 'Rs. 14160'), 'INR 1,160.00', 'Rs. 13920');
    j := tds_letter_check(p || '2', good, 'ocr', 't.pdf', i.ff, p_page => ink); assert (j ->> 'ok')::boolean, 'second paper: ' || j::text;
    insert into storage.objects (bucket_id, name) values ('ff-doc-files', p || '2'); perform add_tds_letter(i.ff, p || '2', 't.pdf', 10, 'application/pdf');
    assert not exists (select 1 from _tds_late(co, d, o.ff, null)) and not (tds_letter_status(i.ff) ->> 'pending')::boolean, 'all in';
    begin perform create_tax_invoice((select id from invoices where tenant_id = co and invoice_no = 'TEST-900003')); exception when others then get stacked diagnostics msg = message_text; assert msg !~ 'TDS declaration not received', 'still held: ' || msg; end;
    -- taken away again: held again
    update ff_doc_files set deleted_at = now() where storage_path = p; assert exists (select 1 from _tds_late(co, d, o.ff, null)), 'a deleted paper no longer counts';
    -- Form 16A for another quarter, and one made out to someone else
    j := tds_letter_check(p || 'c', 'FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor ZENITH STONE PVT LTD Deductee ' || us || ' Period 01-Jul-2026 To 30-Sep-2026', 'text', 't.pdf', i.ff); assert j ->> 'kind' = 'mismatch', 'wrong quarter: ' || j::text;
    j := tds_letter_check(p || 'c', 'FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor ZENITH STONE PVT LTD Deductee BRIGHT STONE Period 01-Oct-2026 To 31-Dec-2026', 'text', 't.pdf', i.ff); assert j ->> 'kind' = 'not-us', 'to someone else: ' || j::text;
    j := tds_letter_check(p || 'c', 'FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor ZENITH STONE PVT LTD Deductee ' || us || ' Period 01-Oct-2026 To 31-Dec-2026 Total 3,68,327.60 7,367.52', 'text', 't.pdf', i.ff); assert (j ->> 'ok')::boolean and jsonb_array_length(j -> 'for') = 2, 'right quarter: ' || j::text;
    -- 4066: its amounts too. Only the invoice that is on it, none of ours, no amounts, no dates
    foreach msg in array array['01-Oct-2026 To 31-Dec-2026 Rs 7,126.55|1', '01-Oct-2026 To 31-Dec-2026 Rs 12,000.00|1', '01-Oct-2026 To 31-Dec-2026 Rs 99,999.00 1,999.98|0', '01-Oct-2026 To 31-Dec-2026|0', 'Q3 Rs 7,126.55|0'] loop
      j := tds_letter_check(p || 'c', 'FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor ZENITH STONE PVT LTD Deductee ' || us || ' Period ' || split_part(msg, '|', 1), 'text', 't.pdf', i.ff);
      assert (j ->> 'ok')::boolean = (split_part(msg, '|', 2) = '1') and jsonb_array_length(coalesce(j -> 'for', '[]')) = split_part(msg, '|', 2)::int, 'certificate ' || msg || ': ' || j::text; end loop;
    -- 4066: a declaration uploaded by mistake is taken off, with a reason, by Accounts, an Admin or the uploader
    select id into r from ff_doc_files where storage_path = p || '2'; n := (select count(*) from _tds_late(co, d, o.ff, null));
    j := tds_letter_status(i.ff) -> 'letters'; assert jsonb_array_length(j) = 1 and (j -> 0 ->> 'can')::boolean and j -> 0 ->> 'src' = 'ff', 'listed: ' || j::text;
    begin perform remove_tds_letter('ff', r.id, ' '); raise exception 'without a reason' using errcode = 'XX001'; exception when check_violation then null; end;
    begin perform remove_tds_letter('nv', r.id, 'wrong file'); raise exception 'wrong kind' using errcode = 'XX001'; exception when no_data_found then null; end;
    perform pg_temp.as_('8b16fab2-7df4-442e-adf7-4275c75bc2cd', co); -- neither Accounts nor the uploader
    begin perform remove_tds_letter('ff', r.id, 'wrong file'); raise exception 'anybody' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
    perform pg_temp.as_(sid, case co when rks then kl else rks end);
    begin perform remove_tds_letter('ff', r.id, 'wrong file'); raise exception 'from the other company' using errcode = 'XX001'; exception when no_data_found then null; end;
    perform pg_temp.as_(sid, co); perform remove_tds_letter('ff', r.id, 'wrong file');
    assert (select deleted_at is not null and delete_reason = 'wrong file' from ff_doc_files where id = r.id) and (select count(*) from tds_letters_removed where row_id = r.id) = 1, 'kept with who and why';
    assert (tds_letter_status(i.ff) ->> 'pending')::boolean and jsonb_array_length(tds_letter_status(i.ff) -> 'letters') = 0 and (select count(*) from _tds_late(co, d, o.ff, null)) = n + 1, 'pending again';
    assert (select status from invoices where tenant_id = co and invoice_no = 'TEST-900002') = 'Paid', 'the invoice stays paid';
    begin perform remove_tds_letter('ff', r.id, 'wrong file'); raise exception 'twice' using errcode = 'XX001'; exception when no_data_found then null; end;
  end loop;
  assert not has_function_privilege('authenticated', 'public._tds_late(uuid,uuid,uuid,uuid)', 'execute') and not has_function_privilege('authenticated', 'public._tds_letter_against(text,text,uuid,uuid,uuid,uuid,uuid)', 'execute'), 'rights 4056';
end $$;
rollback;
SQL
echo "TDS declaration check: ok"
