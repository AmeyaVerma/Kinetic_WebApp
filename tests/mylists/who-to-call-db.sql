-- 4077: who_to_call reads the open company's customers only, for Admins only; cancelled, deleted and test bookings do not count. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
\i tests/payments/people.sql
select pg_temp.be('sid', 'rks');
select pg_temp.yes('RKS has customers', (select count(*) > 0 from who_to_call()));
select pg_temp.yes('each has a day it sailed and a name', not exists (select 1 from who_to_call() where cardinality(sailed) = 0 or coalesce(name, '') = ''));
select pg_temp.eq('a customer stands there once', (select count(*)::text from (select party_id from who_to_call() where party_id is not null group by 1 having count(*) > 1) x), '0');
create temp table got as select party_id from who_to_call();
select pg_temp.back();
select pg_temp.eq('only customers of RKS', (select count(*)::text from got join parties p on p.id = got.party_id where p.tenant_id <> pg_temp.co('rks')), '0');
select pg_temp.be('sid', 'kinetic');
select pg_temp.yes('Kinetic has its own', (select count(*) > 0 from who_to_call()));
select pg_temp.back();
-- a cancelled booking is no sailing
create temp table one on commit drop as select s.booking_party_id pid from ff_shipments s join parties p on p.id = s.booking_party_id and p.merged_into is null where s.tenant_id = pg_temp.co('rks')
  and not exists (select 1 from parties m where m.merged_into = p.id) and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled'
  and not coalesce(p.is_self, false) group by 1 having count(*) = 1 limit 1;
grant select on one to authenticated;
select pg_temp.be('sid', 'rks');
select pg_temp.eq('before', (select count(*)::text from who_to_call() w join one on one.pid = w.party_id), '1');
select pg_temp.back();
set local session_replication_role = replica;
update ff_shipments s set workflow_status = 'Cancelled' from one where s.booking_party_id = one.pid;
set local session_replication_role = origin;
select pg_temp.be('sid', 'rks');
select pg_temp.eq('cancelled: gone', (select count(*)::text from who_to_call() w join one on one.pid = w.party_id), '0');
select pg_temp.back();
-- staff and the signed-out never
select pg_temp.be('chi', 'rks'); select pg_temp.no('select * from who_to_call()', 'Only an Admin'); select pg_temp.back();
select pg_temp.be('dha', 'kinetic'); select pg_temp.no('select * from who_to_call()', 'Only an Admin'); select pg_temp.back();
set local role anon;
select pg_temp.no('select * from who_to_call()', 'permission denied');
rollback;
\echo who to call db: ok
