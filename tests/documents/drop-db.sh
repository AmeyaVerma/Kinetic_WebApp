#!/usr/bin/env bash
# Doc Drop (SQL 4001): who has it, what it finds, the note of each filing, the undo, and that it makes no invoice. On a LOCAL copy only, nothing is kept: tests/documents/drop-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
create function pg_temp.as_(u uuid, t uuid) returns void language plpgsql as $f$ begin
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true);
end $f$;
do $$
declare rks uuid := (select id from tenants where portal_code = 'rks'); kl uuid := (select id from tenants where portal_code = 'kinetic'); fx uuid := (select id from tenants where portal_code = 'fedrex');
  sid uuid; dh uuid; ch uuid; s record; b record; f uuid; d uuid; d2 uuid; j jsonb; n int; inv int; p text; bad uuid;
begin
  select id into sid from profiles where name = 'Siddharth Singh'; select id into dh from profiles where name = 'Dhananjay'; select id into ch from profiles where name = 'Chitra Lad';
  -- 1. who has it
  assert exists (select 1 from access_grants where user_id = ch and tenant_id = rks and key = 'home.doc_drop.use') and exists (select 1 from access_grants where user_id = dh and tenant_id = kl and key = 'home.doc_drop.use'), 'staff hold it';
  assert not exists (select 1 from access_grants where user_id = dh and tenant_id = rks and key = 'home.doc_drop.use'), 'not Dhananjay at RKS';
  assert not exists (select 1 from access_grants g join profiles q on q.id = g.user_id where q.name ~* 'rohit khurana' and g.key = 'home.doc_drop.use'), 'not Capt. Khurana';
  assert not exists (select 1 from memberships m join profiles q on q.id = m.user_id where q.name ~* 'rohit khurana' and 'docdrop' = any (m.md_parts)), 'nor in his MD view';
  assert not exists (select 1 from access_items where key = 'home.doc_drop.use' and company_id = fx), 'Fedrex has none';
  perform pg_temp.as_(ch, rks); assert _doc_drop_ok(), 'Chitra at RKS'; perform pg_temp.as_(dh, rks); assert not _doc_drop_ok(), 'Dhananjay at RKS'; perform pg_temp.as_(dh, kl); assert _doc_drop_ok(), 'Dhananjay at Kinetic';

  -- 2. what a number finds, at one's own company only
  select * into s from ff_shipments where tenant_id = rks and mbl_no is not null and hbl_no is not null and deleted_at is null and not is_test and closed_at is null order by created_at desc limit 1;
  perform pg_temp.as_(ch, rks); set local role authenticated;
  assert exists (select 1 from doc_drop_find(array[lower(s.mbl_no)]) x where x.id = s.id and x.how = 'mbl'), 'by its MBL'; assert exists (select 1 from doc_drop_find(array[s.ref]) x where x.id = s.id and x.how = 'ref'), 'by its number';
  assert not exists (select 1 from doc_drop_find(array['12', 'ZZZZNOTHERE99'])), 'nothing for a number on no booking';
  reset role; perform pg_temp.as_(dh, kl); set local role authenticated; assert not exists (select 1 from doc_drop_find(array[s.ref])), 'the other company finds nothing'; reset role;

  -- 3. a freight file: noted once, by the person who put it there, then undone
  select count(*) into inv from invoices; p := rks || '/' || s.id || '/VGM/1-test.pdf';
  perform pg_temp.as_(ch, rks); set local role authenticated; perform add_ff_doc_file(s.id, 'VGM', p, 'test.pdf', 10, 'application/pdf');
  d := doc_drop_log('ff', p, 'auto', 'test.pdf', 'the file name says VGM');
  begin perform doc_drop_log('ff', p, 'auto', 'test.pdf'); raise exception 'noted twice' using errcode = 'XX001'; exception when unique_violation then null; end;
  begin insert into doc_drops (tenant_id, place, row_id, slot, file_name, how, user_id, user_name) values (rks, 'ff', gen_random_uuid(), 'VGM', 'x', 'auto', ch, 'x'); raise exception 'written straight' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
  assert (select user_name = 'Chitra Lad' and slot = 'VGM' and booking_ref = s.ref from doc_drops where id = d), 'who and what'; reset role;
  perform pg_temp.as_(dh, rks); begin perform doc_drop_undo(d); raise exception 'undone without the tick' using errcode = 'XX001'; exception when no_data_found then null; end;
  perform pg_temp.as_(ch, rks); perform doc_drop_undo(d); assert (select deleted_at is not null and delete_reason = 'Doc Drop, undone' from ff_doc_files where storage_path = p), 'taken off, not lost';
  begin perform doc_drop_undo(d); raise exception 'undone twice' using errcode = 'XX001'; exception when restrict_violation then null; end;

  -- 4. a line's invoice is listed as a purchase and makes no invoice; the undo takes it off that list too
  p := rks || '/' || s.id || '/LINE_LOCAL_INV/1-bill.pdf'; perform add_ff_doc_file(s.id, 'LINE_LOCAL_INV', p, 'bill.pdf', 11, 'application/pdf'); d := doc_drop_log('ff', p, 'picked', 'bill.pdf');
  assert exists (select 1 from sales_purchase_docs x join ff_doc_files y on y.id = x.source_file_id where y.storage_path = p and x.removed_at is null), 'in the purchase list';
  perform doc_drop_undo(d); assert not exists (select 1 from sales_purchase_docs x join ff_doc_files y on y.id = x.source_file_id where y.storage_path = p and x.removed_at is null), 'and off it';

  -- 5. NVOCC: the line's MBL fills only what is empty, never a heading, and the undo empties it again
  perform pg_temp.as_(sid, kl);
  select * into b from bookings where tenant_id = kl and module = 'nvocc' and not coalesce(voided, false) and not coalesce(cancelled, false) and voyage_id is null order by created_at desc limit 1;
  assert b.id is not null, 'needs an NVOCC booking without a voyage';
  update bookings set mbl_no = null, vessel_name = null, commodity = 'OWN WORDS', gross_weight_kg = 0, net_weight_kg = 0, pod = 'KEPT' where id = b.id;
  p := b.id || '/Master_BL/1_mbl.pdf'; insert into storage.objects (bucket_id, name, owner_id) values ('booking-documents', p, sid::text);
  insert into booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_at) values (kl, b.id, 'Master BL', 'uploaded', p, now()) returning id into f;
  d := doc_drop_log('nv', p, 'auto', 'mbl.pdf');
  j := nv_bl_fill(f, '{"mbl_no":"MEDU1234567","vessel_name":"PORT OF LOADING","commodity":"RICE","gross_weight_kg":"1250.5","net_weight_kg":"1200","pod":"X","quoted_sell":"9"}');
  assert j -> 'written' = '{"mbl_no":"MEDU1234567","gross_weight_kg":"1250.5","net_weight_kg":"1200"}'::jsonb, 'only the empty ones: ' || j::text; assert j -> 'refused' ? 'vessel_name', 'a heading is refused';
  assert (select commodity = 'OWN WORDS' and pod = 'KEPT' and vessel_name is null from bookings where id = b.id), 'nothing written over';
  j := nv_bl_fill(f, '{"mbl_no":"OTHER999999","vessel_name":"MSC ANNA"}'); assert j -> 'written' = '{}'::jsonb, 'another MBL number fills nothing';
  update bookings set gross_weight_kg = 1300 where id = b.id; -- a person corrects it
  j := doc_drop_undo(d); assert (select mbl_no is null and net_weight_kg = 0 and gross_weight_kg = 1300 from bookings where id = b.id), 'emptied, but not what a person changed since: ' || j::text;
  assert (select removed_at is not null from booking_documents where id = f), 'file taken off';

  -- 6. nothing here made an invoice
  assert (select count(*) from invoices) = inv, 'no invoice';
  assert not has_table_privilege('anon', 'doc_drops', 'select') and not has_function_privilege('anon', 'doc_drop_find(text[])', 'execute'), 'nothing for a visitor';
end $$;
rollback;
\echo Doc Drop database: who has it, what it finds, notes, undo and the fill are right
SQL
