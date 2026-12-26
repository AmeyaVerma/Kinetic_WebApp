-- D14 (3677, 3678): the BL checker at Kinetic. A right line MBL gives no alarm; one wrong seal names its container.
begin;
\ir people.sql
insert into k_ select 'f', id, ref from public.ff_shipments where tenant_id = pg_temp.co('kinetic') and deleted_at is null and booking_type = 'Import' order by created_at desc limit 1;
insert into k_ select 'b', id, booking_ref from public.bookings where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' and pod ~* 'nhava' and not coalesce(cancelled, false) order by created_at desc limit 1;
set local session_replication_role = replica;
update public.ff_shipments set shipper = 'SAMPLE SHIPPER', consignee = 'SAMPLE BUYER', mbl_no = 'LINE123', vessel_name = 'SAMPLE STAR', voyage_no = '12E', port_of_loading = 'JEBEL ALI', destination = 'NHAVA SHEVA', packages = 10, gross_weight_kg = 20000 where id = pg_temp.id('f');
delete from public.ff_containers where ff_shipment_id = pg_temp.id('f'); insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, seal_no, gross_weight_kg) values (pg_temp.co('kinetic'), pg_temp.id('f'), 'SAMU1234560', 'S1', 20000);
insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path) values (pg_temp.co('kinetic'), pg_temp.id('f'), 'MBL', 901, 'upload', 'Uploaded', 'mbl.pdf', 'x/MBL/mbl.pdf');
insert into k_ select 'm', id, '' from public.ff_doc_files where version = 901 and ff_shipment_id = pg_temp.id('f');
update public.bookings set mbl_no = 'LINE999', vessel_name = 'SAMPLE STAR', voyage_no = '12E', pol = 'JEBEL ALI', gross_weight_kg = 40000, origin_agent_id = null,
  container_details = '[{"containerNo": "SAMU1234560", "sealNo": "S1", "grossWeight": 20000, "noOfPkgs": 5}, {"containerNo": "SAMU7654321", "sealNo": "S2", "grossWeight": 20000, "noOfPkgs": 5}]' where id = pg_temp.id('b');
delete from public.bls where booking_id = pg_temp.id('b');
insert into public.bls (tenant_id, booking_id, role, lifecycle, status, bl_number, bl_type, current_fields) values
  (pg_temp.co('kinetic'), pg_temp.id('b'), 'House', 'Draft', 'Draft', 'KLSAMPLE1', 'Draft', '{"bl_edits": {"grossWeight": "20,000.000", "boxes": [{"no": "SAMU1234560", "seal": "S1", "gross": "20000", "pkgs": "5", "sizeType": "20GP"}]}}'),
  (pg_temp.co('kinetic'), pg_temp.id('b'), 'House', 'Draft', 'Draft', 'KLSAMPLE2', 'Draft', '{"bl_edits": {"grossWeight": "20,000.000", "boxes": [{"no": "SAMU7654321", "seal": "S2", "gross": "20000", "pkgs": "5", "sizeType": "20GP"}]}}');
insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path) values (pg_temp.co('kinetic'), pg_temp.id('b'), 'Master BL', 'uploaded', 'x/m.pdf'); insert into k_ select 'd', id, '' from public.booking_documents where storage_path = 'x/m.pdf';
set local session_replication_role = origin;
create or replace function pg_temp.mbl(p_seal text default 'S2', p_to text default 'KINETIC INTERNATIONAL LOGISTICS PVT LTD') returns jsonb language sql as $$ select jsonb_build_object('bl_no', 'LINE999', 'vessel', 'SAMPLE STAR', 'voyage', '12E', 'pol', 'JEBEL ALI', 'pod', 'NHAVA SHEVA', 'shipper', 'KINETIC GULF', 'consignee', p_to,
  'gross_weight_kg', '40000', 'packages', '10', 'containers', jsonb_build_array(jsonb_build_object('no', 'SAMU1234560', 'seal', 'S1'), jsonb_build_object('no', 'SAMU7654321', 'seal', p_seal))) $$;
grant execute on function pg_temp.mbl(text, text) to authenticated;
select pg_temp.be('chi');
-- freight
create temp table a_ as select public.save_bl_check(pg_temp.id('m'), '{"bl_no": "LINE123", "shipper": "SAMPLE AGENT LLC", "consignee": "KINETIC INTERNATIONAL LOGISTICS PVT LTD", "notify_party": "SAME", "vessel": "SAMPLE STAR", "voyage": "12E", "pol": "JEBEL ALI", "pod": "NHAVA SHEVA", "packages": "10", "gross_weight_kg": "20000", "containers": [{"no": "SAMU1234560", "seal": "S1"}]}') r;
select pg_temp.eq('freight: an MBL naming Kinetic gives no alarm', (select r ->> 'status' from a_), 'ok'::text);
select pg_temp.yes('and says Kinetic, not RKS', (select r::text ~ 'Consignee \(must be Kinetic' and r::text !~ 'RKS' from a_));
select pg_temp.eq('another consignee is a mismatch', public.save_bl_check(pg_temp.id('m'), '{"bl_no": "LINE123", "consignee": "SAMPLE BUYER", "containers": []}') ->> 'status', 'mismatch'::text);
-- NVOCC
select pg_temp.eq('all House BLs together equal the MBL', public.save_nv_bl_check(pg_temp.id('d'), pg_temp.mbl()) ->> 'status', 'ok'::text);
drop table a_; create temp table a_ as select public.save_nv_bl_check(pg_temp.id('d'), pg_temp.mbl('S9')) r;
select pg_temp.eq('one wrong seal: one difference', (select (r ->> 'mismatches')::int from a_), 1);
select pg_temp.yes('and it names that container only', (select x ->> 'detail' = 'SAMU7654321 (MBL S9, House BL S2)' from a_, jsonb_array_elements(r -> 'results') x where x ->> 'field' = 'seals'));
select pg_temp.yes('at Nhava Sheva the consignee is Kinetic itself', (select x ->> 'status' = 'differs' from jsonb_array_elements(public.save_nv_bl_check(pg_temp.id('d'), pg_temp.mbl('S2', 'SAMPLE BUYER')) -> 'results') x where x ->> 'field' = 'consignee'));
select pg_temp.eq('kept with the booking', (select count(*) from public.nv_bl_checks where booking_id = pg_temp.id('b')), 3::bigint);
select pg_temp.be('see', 'rks'); select pg_temp.no('select public.save_nv_bl_check(pg_temp.id(''d''), pg_temp.mbl())', 'does not exist'); select pg_temp.eq('another company sees none', (select count(*) from public.nv_bl_checks), 0::bigint);
rollback;
