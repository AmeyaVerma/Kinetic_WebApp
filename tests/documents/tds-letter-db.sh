#!/usr/bin/env bash
# Only a TDS letter is taken as one (SQL 4014): what counts as one, every door, the Admin's way through, the portal, Fedrex as before. On a LOCAL copy only, nothing is kept: tests/documents/tds-letter-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
create function pg_temp.as_(u uuid, t uuid) returns void language plpgsql as $f$ begin
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true);
end $f$;
-- 1. what counts (made-up papers)
create temp table c(want text, m text[], t text);
insert into c values
('declaration',array['ACMETILES'],'ACME TILES LTD. Date 24/12/2026 To RKS Global Logistics Pvt Ltd. Sub: TDS Declaration. Dear Sir, we hereby declare that we have deducted TDS @2% u/s 194C amounting Rs 7,126 on your invoice RKS2627061 and will deposit the same with the Government. For Acme Tiles Ltd Authorised Signatory'),
('declaration',array['ACMETILES'],'To whomsoever it may concern. This is to certify that M/s Acme Tiles Limited has deducted tax at source of INR 5000 on payment made to you by RTGS UTR RATN123 and the tax so deducted will be deposited. Beneficiary bank ICICI'),
('declaration',array['RKS2627061'],'Undertaking. We undertake that TDS of Rs 500 deducted from tax invoice no RKS2627061 has been deposited vide challan no 123 BSR code 0510308. We shall issue Form in due course'),
('certificate',array['ACMETILES'],'FORM NO. 16A See rule 31(1)(b) Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Name and address of the deductor ACME TILES LIMITED TAN MUMA12345B challan BSR code'),
('certificate',array['ACMETILES'],'FORM No. 131 Certificate under section 395 of the Income-tax Act, 2025 for tax deducted at source on payments other than salary. Deductor ACME TILES LIMITED'),
('advice',array['ACMETILES'],'Payment Advice. Dear Sir, we have remitted Rs 413340 to your account. Beneficiary name RKS GLOBAL. Gross 420467 TDS deducted 7126 Net 413340 UTR RATN52026 Acme Tiles Ltd'),
('invoice',array['ACMETILES'],'TAX INVOICE RKS Global Logistics. Bill to Acme Tiles Ltd. SAC 996521 IGST 18% Total 420467. We hereby declare that this invoice shows the actual price. TDS to be deducted under section 194C'),
('bl',array['ACMETILES'],'BILL OF LADING Shipper Acme Tiles Ltd Consignee to order Notify party same Vessel MSC ANNA Port of loading Mersin Port of discharge Nhava Sheva'),
('challan',array['ACMETILES'],'Income Tax Department Challan Receipt ITNS 281 Name ACME TILES LTD TAN MUMA12345B BSR code 0510308 Challan No 02134 Amount 7126 TDS payable by taxpayer nature of payment 194C'),
('statement',array['ACMETILES'],'Statement of account Acme Tiles Ltd Opening balance 1000 debit credit closing balance 5000 TDS 200 period April to December'),
('other',array['ACMETILES'],'Acme Tiles Ltd packing list 600 cartons of ceramic tiles net weight 26000 kgs gross weight 26100 kgs container MSCU1234566'),
('other',array['ACMETILES'],'Acme Tiles vendor sheet gross amount deduction net amount TDS rate two percent on services list of vendors for the month'),
('no-tds',array['ACMETILES'],'Declaration under section 194C(6) for non deduction of TDS. We Acme Tiles Ltd hereby declare that we own less than ten goods carriages. Kindly do not deduct TDS on payment to us'),
('not-theirs',array['ACMETILES','RKS2627061'],'Bright Stone Pvt Ltd TDS Declaration. Dear Sir we hereby declare that we have deducted TDS of Rs 300 on your invoice RKS2627099 and shall deposit it'),
('unreadable',array['ACMETILES'],'12 34 x y'),
('other',array['ACMETILES'],'Tender conditions. Acme Tiles Ltd. The bidder shall quote rates inclusive of all duties. Drawings and samples will be sent on request by the office.'),
('advice',array['ACMETILES'],'Payment Advice Acme Tiles Ltd. Dear Sir, paid by RTGS against your bills after TDS deducted. We hereby confirm the payment. TDS certificate in Form 16A will be issued. TAN MUMA12345B'),
('advice',array['ACMETILES'],'Dear Sir, Acme Tiles Ltd has remitted Rs 5000 by NEFT UTR 12345 to your account after TDS deducted of Rs 100 against your bill'),
('invoice',array['ACMETILES'],'TAX INVOICE Bill to Acme Tiles Ltd SAC 996521 CGST SGST. TDS if deducted, please send certificate Form 16A. We hereby declare the particulars are true'),
('declaration',array['ACMETILES'],'T0S DECLARATI0N Acme Tiles Ltd We hereby confirm that TDS has been deducted on your bill. Payment advice attached. Form 16A will follow');
do $$ declare r record; begin for r in select *, public._tds_letter_verdict(t, m) v from c loop
  assert r.v ->> 'kind' = r.want and (r.v ->> 'ok')::boolean = (r.want in ('declaration', 'certificate')), format('%s, not %s: %s', r.want, r.v ->> 'kind', left(r.t, 70)); end loop; end $$;
do $$
declare rks uuid := (select id from tenants where portal_code = 'rks'); kl uuid := (select id from tenants where portal_code = 'kinetic'); fx uuid := (select id from tenants where portal_code = 'fedrex');
  sid uuid; ch uuid; su uuid; s record; b record; i record; p text; j jsonb; good text; bad text := 'Payment Advice. We have remitted Rs 413340 to your account. Beneficiary name RKS GLOBAL. Net 413340 UTR RATN52026 paid against your bills'; n int;
begin
  select id into sid from profiles where name = 'Siddharth Singh'; select id into ch from profiles where name = 'Chitra Lad'; select id into su from profiles where name = 'Sudarshan Birwedkar';
  select f.* into s from ff_shipments f where f.tenant_id = rks and f.deleted_at is null and f.closed_at is null and not coalesce(f.lc_closed, false) and f.customer_name is not null order by created_at desc limit 1;
  good := s.customer_name || ' TDS Declaration. Dear Sir, we hereby declare that we have deducted TDS on your invoice and shall deposit the same with the Government';
  p := rks || '/receipts/tds-letters/' || s.id || '/1-t.pdf';
  insert into storage.objects (bucket_id, name) values ('ff-doc-files', p), ('ff-doc-files', p || '2');
  -- 2. a freight booking: nothing goes in unread, a refused file does not either, a letter does
  perform pg_temp.as_(su, rks); set local role authenticated;
  begin perform add_tds_letter(s.id, p, 't.pdf', 10, 'application/pdf'); raise exception 'taken unread' using errcode = 'XX001'; exception when check_violation then null; end;
  j := tds_letter_check(p, bad, 'text', 't.pdf', s.id); assert not (j ->> 'ok')::boolean and j ->> 'kind' = 'advice', 'an advice is refused';
  begin perform add_tds_letter(s.id, p, 't.pdf', 10, 'application/pdf'); raise exception 'taken after a no' using errcode = 'XX001'; exception when check_violation then null; end;
  begin perform tds_letter_check(p, bad, 'text', 't.pdf', s.id, null, null, 'I say it is one'); raise exception 'staff let it through' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
  begin insert into tds_letter_checks (tenant_id, path, how, ok, kind, checked_by) values (rks, p, 'text', true, 'x', su); raise exception 'written straight' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
  assert (select count(*) from tds_letter_checks) = 0, 'staff do not read the list';
  j := tds_letter_check(p, good, 'text', 't.pdf', s.id); assert (j ->> 'ok')::boolean, 'a letter passes: ' || j::text;
  begin perform add_tds_letter(s.id, p || '2', 't.pdf', 10, 'application/pdf'); raise exception 'the yes was used for another file' using errcode = 'XX001'; exception when check_violation then null; end;
  perform add_tds_letter(s.id, p, 't.pdf', 10, 'application/pdf'); reset role;
  assert _tds_letter_in(rks, s.id, null), 'the letter is in';
  -- 3. an Admin, with a reason; kept with the reason
  perform pg_temp.as_(sid, rks); set local role authenticated;
  begin perform tds_letter_check(p || '2', bad, 'ocr', 't2.pdf', s.id, null, null, 'x'); raise exception 'no real reason' using errcode = 'XX001'; exception when check_violation then null; end;
  j := tds_letter_check(p || '2', bad, 'ocr', 't2.pdf', s.id, null, null, 'Handwritten letter, seen by me'); assert (j ->> 'ok')::boolean and j ->> 'kind' = 'admin', 'Admin lets it through';
  perform add_tds_letter(s.id, p || '2', 't.pdf', 10, 'application/pdf');
  assert (select admin_reason = 'Handwritten letter, seen by me' and checked_by_name = 'Siddharth Singh' from tds_letter_checks where kind = 'admin'), 'who and why';
  assert (select count(*) from tds_letter_checks) = 3, 'every answer is kept'; reset role;
  -- 4. the Documents tab's own door, another document of the same booking is not held up
  perform pg_temp.as_(ch, rks); set local role authenticated;
  begin perform add_ff_doc_file(s.id, 'TDS_LETTER', rks || '/' || s.id || '/TDS_LETTER/1-x.pdf', 'x.pdf', 10, 'application/pdf'); raise exception 'another door' using errcode = 'XX001'; exception when check_violation then null; end;
  perform add_ff_doc_file(s.id, 'VGM', rks || '/' || s.id || '/VGM/1-x.pdf', 'x.pdf', 10, 'application/pdf'); reset role;
  -- 5. moved from the payment advice
  perform pg_temp.as_(sid, rks); insert into ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path) values (rks, s.id, 'PAYMENT_PROOF', 99, 'upload', 'Uploaded', 'a', 'pp/1');
  begin perform move_ff_doc_file((select id from ff_doc_files where storage_path = 'pp/1'), 'TDS_LETTER'); raise exception 'moved unread' using errcode = 'XX001'; exception when check_violation then null; end;
  -- 6. Kinetic NVOCC and an invoice
  select k.id, coalesce(q.legal_name, q.display_name) cust into b from bookings k join parties q on q.id::text = k.booking_party_id where k.tenant_id = kl limit 1;
  perform pg_temp.as_(sid, kl); set local role authenticated;
  begin insert into booking_documents (booking_id, doc_type, status, storage_path) values (b.id, 'TDS_LETTER', 'uploaded', b.id || '/TDS_LETTER/1'); raise exception 'nvocc unread' using errcode = 'XX001'; exception when check_violation then null; end;
  j := tds_letter_check(b.id || '/TDS_LETTER/1', b.cust || ' TDS Declaration. We hereby declare that we have deducted TDS on your invoice and shall deposit it', 'ocr', 'n.jpg', null, b.id); assert (j ->> 'ok')::boolean, 'nvocc letter: ' || j::text || b.cust;
  insert into booking_documents (booking_id, doc_type, status, storage_path) values (b.id, 'TDS_LETTER', 'uploaded', b.id || '/TDS_LETTER/1');
  j := tds_letter_check(b.id || '/TDS_LETTER/2', 'Zzyx Traders TDS Declaration. We hereby declare that we have deducted TDS on your invoice and shall deposit it', 'ocr', 'n.jpg', null, b.id); assert j ->> 'kind' = 'not-theirs', 'another customer''s letter';
  begin perform tds_letter_check('x/other', good, 'text', 't.pdf', s.id); raise exception 'a booking of the other company' using errcode = 'XX001'; exception when no_data_found then null; end; reset role;
  select * into i from invoices where tenant_id = kl and type = 'AR' and deleted_at is null and tds_letter is null limit 1;
  begin update invoices set tds_letter = jsonb_build_object('path', 'x/1') where id = i.id; raise exception 'invoice unread' using errcode = 'XX001'; exception when check_violation then null; end;
  -- 7. Fedrex: as before
  assert not _tds_scan_on(fx) and _tds_scan_on(rks) and _tds_scan_on(kl), 'RKS and Kinetic only';
  assert not has_function_privilege('anon', 'public.tds_letter_check(text,text,text,text,uuid,uuid,uuid,text)', 'execute') and not has_function_privilege('authenticated', 'public._tds_letter_verdict(text,text[])', 'execute'), 'rights';
end $$;
rollback;
SQL
echo "TDS letter check: ok"
