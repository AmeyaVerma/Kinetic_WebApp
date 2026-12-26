-- D13 (3675, 3676): files are moved, removed with a reason and put back; the issued papers never.
begin;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' order by created_at desc limit 1;
insert into k_ select 'f', id, ref from public.ff_shipments where tenant_id = pg_temp.co('kinetic') and deleted_at is null and booking_type = 'Import' order by created_at desc limit 1;
set local session_replication_role = replica;
insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_by) select pg_temp.co('kinetic'), pg_temp.id('b'), x, 'uploaded', 'p/' || x || '/1_' || case x when 'BL' then 'final.pdf' else 'sample.pdf' end, 'Sample' from unnest(array['SI', 'BL', 'CRO', 'DO', 'BL surrender copy', 'TDS_LETTER', 'Freight invoice']) x;
insert into k_ select 'd_' || doc_type, id, '' from public.booking_documents where booking_id = pg_temp.id('b') and uploaded_by = 'Sample';
insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, uploaded_by_name, payload)
  select pg_temp.co('kinetic'), pg_temp.id('f'), s, 900 + n, 'upload', 'Uploaded', 'T_' || s || '_' || nm, 'x/' || s || '/1700000000000-' || nm, 'Sample', case when s = 'STEP_FILE' then '{"step_code": "exp_hbl_surrendered"}'::jsonb end
  from (values ('SI', 'a.pdf', 1), ('HBL', 'final.pdf', 2), ('HBL', 'bl_draft.pdf', 3), ('DO', 'a.pdf', 4), ('CRO_FILE', 'a.pdf', 5), ('CUST_LOCAL_INV', 'a.pdf', 6), ('PAYMENT_PROOF', 'a.pdf', 7), ('STEP_FILE', 'a.pdf', 8)) v(s, nm, n);
insert into k_ select 'f_' || slot || case when file_name like '%draft%' then '_draft' else '' end, id, '' from public.ff_doc_files where ff_shipment_id = pg_temp.id('f') and version > 900;
set local session_replication_role = origin;
select pg_temp.be('chi');
-- NVOCC
select pg_temp.no('select public.nv_doc_remove(pg_temp.id(''d_SI''), '' '')', 'Write why');
select public.nv_doc_remove(pg_temp.id('d_SI'), 'Wrong booking');
select pg_temp.eq('gone from the list', (select count(*) from public.booking_documents where id = pg_temp.id('d_SI')), 0::bigint);
select pg_temp.yes('seen under Removed with name and reason', (select reason = 'Wrong booking' and removed_by is not null from public.nv_docs_removed(pg_temp.id('b')) where id = pg_temp.id('d_SI')));
select public.nv_doc_restore(pg_temp.id('d_SI')); select pg_temp.eq('put back', (select count(*) from public.booking_documents where id = pg_temp.id('d_SI')), 1::bigint);
select pg_temp.no('delete from public.booking_documents where id = pg_temp.id(''d_SI'')', 'not deleted');
select pg_temp.no('update public.booking_documents set removed_at = now() where id = pg_temp.id(''d_SI'')', 'with a reason');
select public.nv_doc_move(pg_temp.id('d_SI'), 'VGM', 'Wrong place'); select pg_temp.yes('moved, and it says from where', (select doc_type = 'VGM' and moved -> 0 ->> 'from' = 'SI' from public.booking_documents where id = pg_temp.id('d_SI')));
select pg_temp.no('select public.nv_doc_move(pg_temp.id(''d_SI''), ''TDS_LETTER'')', 'cannot be moved');
-- the file in the store: not deleted and not overwritten, also after Remove; one that is filed nowhere yet may go
select pg_temp.back(); grant select, update, delete on storage.objects to authenticated; insert into storage.objects (bucket_id, name, created_at) select 'booking-documents', pg_temp.id('b') || x.n, now() - x.a from (values ('/BL/1_final.pdf', interval '1 minute'), ('/SI/2_old.pdf', interval '3 days'), ('/SI/3_new.pdf', interval '1 minute')) x(n, a);
insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_by) values (pg_temp.co('kinetic'), pg_temp.id('b'), 'BL', 'uploaded', pg_temp.id('b') || '/BL/1_final.pdf', 'Sample2');
create or replace function pg_temp.stored() returns bigint language sql security definer as $$ select count(*) from storage.objects where bucket_id = 'booking-documents' and name like pg_temp.id('b') || '%' and coalesce(metadata ->> 'x', '') = '' $$;
select set_config('storage.allow_delete_query', 'true', true); -- so that our own rules are what is tested, not the store's general no
select pg_temp.be('chi'); update storage.objects set metadata = '{"x": "1"}' where bucket_id = 'booking-documents' and name like pg_temp.id('b') || '/BL/%'; select pg_temp.eq('not overwritten', pg_temp.stored(), 3::bigint);
delete from storage.objects where bucket_id = 'booking-documents' and name like pg_temp.id('b') || '%'; select pg_temp.eq('only the one filed nowhere went', pg_temp.stored(), 2::bigint);
select pg_temp.be('capt');
select pg_temp.no(format('select public.nv_doc_remove(%L, ''try it'')', pg_temp.id('d_' || x)), 'never moved or removed') from unnest(array['BL', 'CRO', 'DO', 'BL surrender copy', 'TDS_LETTER', 'Freight invoice']) x;
select pg_temp.no('select public.nv_doc_move(pg_temp.id(''d_DO''), ''SI'')', 'never moved or removed');
-- freight
select pg_temp.no(format('select public.delete_ff_doc_file(%L, ''try it'')', pg_temp.id('f_' || x)), 'never moved or removed') from unnest(array['HBL', 'DO', 'CRO_FILE', 'CUST_LOCAL_INV', 'PAYMENT_PROOF', 'STEP_FILE']) x;
select pg_temp.eq('the screen is told the same six', (select count(*) from public.ff_docs_never(pg_temp.id('f')) n join k_ on k_.id = n.id), 6::bigint);
select pg_temp.no('select public.delete_ff_doc_file(pg_temp.id(''f_SI''), null)', 'Write why');
select public.move_ff_doc_file(pg_temp.id('f_HBL_draft'), 'HBL_DRAFT', 'It is a draft'); select pg_temp.eq('a draft leaves the final place', (select slot from public.ff_doc_files where id = pg_temp.id('f_HBL_draft')), 'HBL_DRAFT'::text);
select public.delete_ff_doc_file(pg_temp.id('f_SI'), 'Wrong booking'); select pg_temp.yes('under Removed', (select can_restore from public.removed_ff_doc_files(pg_temp.id('f')) where id = pg_temp.id('f_SI')));
select public.restore_ff_doc_file(pg_temp.id('f_SI')); select pg_temp.yes('put back', exists (select 1 from public.ff_doc_files where id = pg_temp.id('f_SI')));
rollback;
