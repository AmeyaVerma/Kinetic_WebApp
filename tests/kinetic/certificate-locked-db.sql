-- SQL 4097: a freight certificate is not given out until our sign and stamp are on it. Nothing is kept.
begin;
\ir ../payments/people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' and not coalesce(cancelled, false) order by created_at desc limit 1;
insert into k_ select 'f', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and booking_type = 'Import' and deleted_at is null and not coalesce(is_test, false) order by created_at desc limit 1;
create function pg_temp.p(n text) returns text language sql security definer as $$ select case when n like 'k%' then pg_temp.id('b')::text || '/freight_cert/' else pg_temp.co('rks')::text || '/' || pg_temp.id('f')::text || '/FREIGHT_CERT/' end || n || '.pdf' $$;
set local session_replication_role = replica;
insert into public.document_versions (booking_id, doc_type, version, snapshot, storage_path, generated_by, generated_at) values
  (pg_temp.id('b'), 'freight_cert', 901, '{"number":"TEST-1"}', pg_temp.p('k-old'), '0137b53c-1264-43df-82ca-938a564fc977', '2026-12-20'),
  (pg_temp.id('b'), 'freight_cert', 902, '{"number":"TEST-1"}', pg_temp.p('k-new'), '0137b53c-1264-43df-82ca-938a564fc977', now() + interval '1 hour');
insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, kind, status, version, doc_number, file_name, storage_path, uploaded_by, uploaded_by_name, uploaded_at)
  select pg_temp.co('rks'), pg_temp.id('f'), 'FREIGHT_CERT', k, st, v, 'TEST-2', 'TEST.pdf', pg_temp.p(n), '0137b53c-1264-43df-82ca-938a564fc977', 'TEST', d
    from (values ('issued', 'Superseded', 901, 'r-old', timestamptz '2026-12-20'), ('issued', 'Issued', 902, 'r-new', now() + interval '1 hour'), ('upload', 'Uploaded', 903, 'r-up', now() + interval '1 hour')) x(k, st, v, n, d);
insert into storage.objects (bucket_id, name) select case when n like 'k%' then 'generated-documents' else 'ff-doc-files' end, pg_temp.p(n) from unnest(array['k-old', 'k-new', 'r-old', 'r-new', 'r-up', 'r-loose']) n;
set local session_replication_role = origin;
create function pg_temp.sees(n text) returns boolean language sql as $$ select exists (select 1 from storage.objects where name = pg_temp.p(n)) $$;

select pg_temp.be('sid', 'rks');
select pg_temp.yes('issued before: opens', pg_temp.sees('r-old'));
select pg_temp.yes('an Admin cannot open an unsigned one', not pg_temp.sees('r-new'));
select pg_temp.yes('a certificate someone uploaded opens', pg_temp.sees('r-up'));
select pg_temp.yes('a file not issued yet opens', pg_temp.sees('r-loose'));
select pg_temp.eq('the page is told, and that someone else issued it', (select string_agg(mine::text || by_name, ',') from public.cert_locked_list(pg_temp.id('f'), null)), 'falseTEST'::text);
select pg_temp.no(format('select public.set_ff_doc_portal(%L, true)', (select id from public.ff_doc_files where storage_path = pg_temp.p('r-new'))), 'sign and stamp are not on');
select public.set_ff_doc_portal((select id from public.ff_doc_files where storage_path = pg_temp.p('r-up')), true);
select pg_temp.back(); select pg_temp.be('chi', 'rks');
select pg_temp.eq('the one who issued it is told so', (select mine from public.cert_locked_list(pg_temp.id('f'), null)), true);
select pg_temp.back(); select pg_temp.be('sid', 'kinetic');
select pg_temp.eq('nothing of another company', (select count(*) from public.cert_locked_list(pg_temp.id('f'), null)), 0::bigint);
select pg_temp.yes('NVOCC: issued before opens', pg_temp.sees('k-old'));
select pg_temp.yes('NVOCC: unsigned does not', not pg_temp.sees('k-new'));
select pg_temp.eq('NVOCC: the page is told', (select count(*) from public.cert_locked_list(null, pg_temp.id('b'))), 1::bigint);
select pg_temp.back();
select pg_temp.eq('signed', public._cert_sign_keep(pg_temp.p('r-new'), '0137b53c-1264-43df-82ca-938a564fc977', repeat('a', 64), repeat('b', 64)), 'kept'::text);
select pg_temp.eq('signed', public._cert_sign_keep(pg_temp.p('k-new'), '0137b53c-1264-43df-82ca-938a564fc977', repeat('a', 64), repeat('b', 64)), 'kept'::text);
select pg_temp.be('sid', 'kinetic');
select pg_temp.yes('NVOCC: once signed it opens', pg_temp.sees('k-new'));
select pg_temp.back(); select pg_temp.be('sid', 'rks');
select pg_temp.yes('once signed it opens', pg_temp.sees('r-new'));
select pg_temp.eq('nothing locked', (select count(*) from public.cert_locked_list(pg_temp.id('f'), null)), 0::bigint);
select public.set_ff_doc_portal((select id from public.ff_doc_files where storage_path = pg_temp.p('r-new')), true);
rollback;
