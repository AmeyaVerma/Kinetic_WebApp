-- 2474 test: Key dates <-> lifecycle ticks (run after 00_stub.sql, on its own database).
\set ON_ERROR_STOP 1
\i ../../migrations/2474_sync_rks_keydates_ticks.sql
\i ../../migrations/2474_sync_rks_keydates_ticks.sql
insert into lifecycle_steps (id, code) values ('00000000-0000-0000-0000-0000000005a1', 'exp_sailed'), ('00000000-0000-0000-0000-0000000005a2', 'exp_request');
insert into ff_shipments (id, tenant_id, ref, booking_type, customer_name) values ('00000000-0000-0000-0000-0000000005b1', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS-1', 'Export', 'X');
create temp table r2 (n serial, test text, ok boolean);
set test.uid = '00000000-0000-0000-0000-00000000000a';
insert into ff_lifecycle_ticks (id, ff_shipment_id, step_id, done_on) values ('00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-0000000005a1', '2026-12-10');
insert into r2 (test, ok) select 'K1 tick -> Key date filled', dsr_on_board = '2026-12-10' from ff_shipments where ref = 'RKS-1';
update ff_shipments set dsr_on_board = '2026-12-11' where ref = 'RKS-1';
insert into r2 (test, ok) select 'K2 Key date -> live tick date (through the guard)', done_on = '2026-12-11' from ff_lifecycle_ticks where id = '00000000-0000-0000-0000-0000000005c1';
reset test.uid;
update ff_lifecycle_ticks set done_on = '2026-12-12' where id = '00000000-0000-0000-0000-0000000005c1';
insert into r2 (test, ok) select 'K3 tick date changed -> Key date', dsr_on_board = '2026-12-12' from ff_shipments where ref = 'RKS-1';
update ff_lifecycle_ticks set unticked_at = now() where id = '00000000-0000-0000-0000-0000000005c1';
insert into r2 (test, ok) select 'K4 untick clears the Key date it set', dsr_on_board is null from ff_shipments where ref = 'RKS-1';
update ff_shipments set dsr_on_board = '2026-12-15' where ref = 'RKS-1';
insert into r2 (test, ok) select 'K5 Key date on an unticked step does not tick it', not exists (select 1 from ff_lifecycle_ticks where unticked_at is null) from ff_shipments where ref = 'RKS-1';
insert into ff_lifecycle_ticks (ff_shipment_id, step_id, done_on) values ('00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-0000000005a2', '2026-12-01');
insert into r2 (test, ok) select 'K6 tick on a step with no Key date changes nothing', dsr_on_board = '2026-12-15' from ff_shipments where ref = 'RKS-1';
select n, case when ok then 'ok' else 'FAIL' end as result, test from r2 order by n;
select count(*) filter (where not ok or ok is null) as failures from r2;
\i ../../migrations/2474_undo.sql
