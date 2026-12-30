-- SQL 4065: who may have the signature of the company put on a freight certificate. Nothing is kept.
begin;
\ir ../payments/people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' and not coalesce(cancelled, false) order by created_at desc limit 1;
insert into k_ select 'f', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and booking_type = 'Import' and deleted_at is null order by created_at desc limit 1;
set local session_replication_role = replica;
insert into public.document_versions (booking_id, doc_type, version, snapshot, storage_path, generated_by) values
  (pg_temp.id('b'), 'freight_cert', 901, '{"number":"TEST-1"}', 'TEST/k1.pdf', (select id from auth.users where id = '0137b53c-1264-43df-82ca-938a564fc977')),
  (pg_temp.id('b'), 'freight_cert', 902, '{"number":"TEST-1"}', 'TEST/k2.pdf', '0137b53c-1264-43df-82ca-938a564fc977'),
  (pg_temp.id('b'), 'cro', 903, '{}', 'TEST/bl.pdf', '0137b53c-1264-43df-82ca-938a564fc977');
insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, kind, status, version, doc_number, file_name, storage_path, uploaded_by)
  select pg_temp.co('rks'), pg_temp.id('f'), 'FREIGHT_CERT', k, st, v, 'TEST-2', 'TEST.pdf', p, '0137b53c-1264-43df-82ca-938a564fc977' from (values ('issued', 'Superseded', 901, 'TEST/r1.pdf'), ('issued', 'Issued', 902, 'TEST/r2.pdf'), ('upload', 'Uploaded', 903, 'TEST/r3.pdf')) x(k, st, v, p);
set local session_replication_role = origin;
create function pg_temp.st(p text) returns text language sql as $$ select public.cert_sign_start(p) ->> 'state' $$;

select pg_temp.be('chi', 'kinetic');
select pg_temp.eq('NVOCC: the latest one of the person who issued it', pg_temp.st('TEST/k2.pdf'), 'missing'::text);
select pg_temp.eq('NVOCC: its place', public.cert_sign_start('TEST/k2.pdf') ->> 'bucket', 'generated-documents'::text);
select pg_temp.no('select pg_temp.st(''TEST/k1.pdf'')', 'does not exist');
select pg_temp.no('select pg_temp.st(''TEST/bl.pdf'')', 'does not exist');
select pg_temp.no('select pg_temp.st(''TEST/r2.pdf'')', 'does not exist');
select pg_temp.no('select public._cert_sign_keep(''TEST/k2.pdf'', auth.uid(), repeat(''a'', 64), repeat(''b'', 64))', 'permission denied');
select pg_temp.no('select * from public.cert_signed', 'permission denied');
select pg_temp.back(); select pg_temp.be('chi', 'rks');
select pg_temp.eq('Freight forwarding: the latest one', pg_temp.st('TEST/r2.pdf'), 'missing'::text);
select pg_temp.no('select pg_temp.st(''TEST/r1.pdf'')', 'does not exist');
select pg_temp.no('select pg_temp.st(''TEST/r3.pdf'')', 'does not exist');
select pg_temp.no('select pg_temp.st(''TEST/k2.pdf'')', 'does not exist');
select pg_temp.back(); select pg_temp.be('sid', 'rks');
select pg_temp.no('select pg_temp.st(''TEST/r2.pdf'')', 'person who issued');
select pg_temp.back();
select pg_temp.no('select public._cert_sign_keep(''TEST/r2.pdf'', ''594349ec-eea9-40e1-82c9-3cf75ec36ac2'', repeat(''a'', 64), repeat(''b'', 64))', 'changed meanwhile');
select pg_temp.eq('written down', public._cert_sign_keep('TEST/r2.pdf', '0137b53c-1264-43df-82ca-938a564fc977', repeat('a', 64), repeat('b', 64)), 'kept'::text);
select pg_temp.eq('once', public._cert_sign_keep('TEST/r2.pdf', '0137b53c-1264-43df-82ca-938a564fc977', repeat('a', 64), repeat('b', 64)), 'on'::text);
select pg_temp.eq('in the audit trail once', (select count(*) from public.audit_log where table_name = 'cert_signed' and new_data ->> 'number' = 'TEST-2'), 1::bigint);
select pg_temp.be('chi', 'rks');
select pg_temp.eq('it is on', pg_temp.st('TEST/r2.pdf'), 'on'::text);
rollback;
