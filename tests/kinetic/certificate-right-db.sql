-- SQL 4069: the right for the freight certificate only. Sudarshan has it, and can make no other document with it. Nothing is kept.
begin;
\ir ../payments/people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' and not coalesce(cancelled, false) order by created_at desc limit 1;
insert into k_ select 'f', id, ref from public.ff_shipments s where tenant_id = pg_temp.co('rks') and booking_type = 'Import' and deleted_at is null and closed_at is null and not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = s.id and d.slot = 'FREIGHT_CERT') order by created_at desc limit 1;
-- the KYC rule is not what is tested here
alter table public.ff_doc_files disable trigger ab_guard_kyc_doc;
create function pg_temp.up(p_bucket text, p_name text) returns void language sql as $$ insert into storage.objects (bucket_id, name) values (p_bucket, p_name) $$;
create function pg_temp.go(p_kind text) returns text language sql as $$ select public.issue_ff_document(pg_temp.id('f'), p_kind, public.ff_doc_number_preview(p_kind), 0,
  '{"bl_no":"TESTBL1","containers":[{"no":"TEST0000001"}],"freight":[{"rate":"1"}],"consignee_name":"TEST","eta_pod":"2027-01-01","pod":"TEST","fields":[{}]}', pg_temp.co('rks')::text || '/' || pg_temp.id('f')::text || '/' || p_kind || '/1.pdf', 'TEST.pdf', 1) $$;

select pg_temp.be('sud', 'rks');
select pg_temp.yes('RKS: the right', public._may_cert() and not public.can('rb.documents.issue.use') and not public.can('rb.documents.generate.use') and not public.can_write_documents());
select pg_temp.up('ff-doc-files', pg_temp.co('rks')::text || '/' || pg_temp.id('f')::text || '/FREIGHT_CERT/1.pdf');
select pg_temp.no('select pg_temp.up(''ff-doc-files'', pg_temp.co(''rks'')::text || ''/'' || pg_temp.id(''f'')::text || ''/CAN/1.pdf'')', 'row-level security');
select pg_temp.no('select pg_temp.up(''ff-doc-files'', pg_temp.co(''kinetic'')::text || ''/'' || pg_temp.id(''f'')::text || ''/FREIGHT_CERT/1.pdf'')', 'row-level security');
select public.save_ff_doc_draft(pg_temp.id('f'), 'FREIGHT_CERT', '{"goods":"TEST"}');
select pg_temp.eq('a draft is kept and read', (select count(*) from public.ff_doc_drafts where ff_shipment_id = pg_temp.id('f') and slot = 'FREIGHT_CERT'), 1::bigint);
select pg_temp.no('select public.save_ff_doc_draft(pg_temp.id(''f''), ''HBL_DRAFT'', ''{}'')', 'do not have access');
select pg_temp.no('select public.discard_ff_doc_draft(pg_temp.id(''f''), ''HBL_DRAFT'')', 'do not have access');
select pg_temp.no('select public.discard_ff_doc_draft(pg_temp.id(''f''), null)', 'do not have access');
select pg_temp.no('select pg_temp.go(''CAN'')', 'do not have access');
select pg_temp.no('select pg_temp.go(''DO_REQUEST'')', 'do not have access');
select pg_temp.no('select pg_temp.go(''HBL_DRAFT'')', 'do not have access');
select pg_temp.yes('issued', pg_temp.go('FREIGHT_CERT') ~ '/FC/');
select pg_temp.eq('signed', public.cert_sign_start(pg_temp.co('rks')::text || '/' || pg_temp.id('f')::text || '/FREIGHT_CERT/1.pdf') ->> 'state', 'missing'::text);
select pg_temp.back();

select pg_temp.be('sud', 'kinetic');
select pg_temp.yes('Kinetic NVOCC: the answer about the Sell, no refusal', public.kl_cert_freight(pg_temp.id('b')) is not null and public.kl_cert_state(pg_temp.id('b')) ? 'number');
select pg_temp.up('generated-documents', pg_temp.id('b')::text || '/freight_cert/9.pdf');
select pg_temp.no('select pg_temp.up(''generated-documents'', pg_temp.id(''b'')::text || ''/bl/9.pdf'')', 'row-level security');
select pg_temp.yes('no right to write BLs', not public.can_write_documents());
select pg_temp.back();

select pg_temp.be('dha', 'rks');
select pg_temp.yes('Dhananjay: not', not public._may_cert());
select pg_temp.back();
select pg_temp.be('chi', 'rks');
select pg_temp.yes('Chitra as before', public.can('rb.documents.issue.use') and public.can('rb.documents.generate.use'));
rollback;
