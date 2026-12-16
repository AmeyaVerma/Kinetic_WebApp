-- 1262 proof (run from supabase/migrations with psql). Everything is rolled back; nothing is kept.
-- RKS is only read: dry runs (which change nothing) as an RKS Admin, and a refusal as RKS staff. Kinetic is test data and is written freely.
-- Every result row should start with PROOF OK.
begin;
\i 1262_kinetic_shell_functions.sql

create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
select 'K_STAFF', p.id from public.profiles p where p.email = 'test-finance@kinetic-test.example' union all
(select 'R_ADMIN', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1) union all
(select 'R_STAFF', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and m.role = 'staff' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1);
update public.profiles set active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' where id in (select uid from _who where tag like 'K_%');
grant select on _who to authenticated;

create temp table _rks_pi_before on commit drop as
select last_value from public.document_sequences where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and series = 'rks_pi' and fy_code = public.fy_code();

create or replace function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text; o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; v := 'allowed: ' || coalesce(o, ''); exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  return v;
end $f$;

-- RKS unchanged
select case when r like 'allowed: {"dry_run": true%' then 'PROOF OK: RKS Admin dry run of Clear test data still runs' else 'PROOF FAILED: RKS clear dry run: ' || r end
  from (select pg_temp.try_as('R_ADMIN', $q$select public.clear_test_data(null, null, true)::text$q$) r) x;
select case when r like 'allowed: {"dry_run": true%' then 'PROOF OK: RKS Admin dry run of Reset counters still runs' else 'PROOF FAILED: RKS reset dry run: ' || r end
  from (select pg_temp.try_as('R_ADMIN', $q$select public.reset_counters(null, null, true)::text$q$) r) x;
select case when r = 'refused: Only an RKS Admin can do this.' then 'PROOF OK: RKS staff still refused with the same message' else 'PROOF FAILED: RKS staff: ' || r end
  from (select pg_temp.try_as('R_STAFF', $q$select public.clear_test_data(null, null, true)::text$q$) r) x;
select case when r like 'refused: Type the company code (RKS)%' then 'PROOF OK: RKS still asks for the code RKS' else 'PROOF FAILED: RKS code: ' || r end
  from (select pg_temp.try_as('R_ADMIN', $q$select public.reset_counters('proof', 'KL', false)::text$q$) r) x;

-- Kinetic go-live tools (Kinetic only)
select case when r like 'allowed: {"dry_run": true%' then 'PROOF OK: Kinetic Admin dry run of Clear test data: ' || r else 'PROOF FAILED: Kinetic clear dry run: ' || r end
  from (select pg_temp.try_as('K_ADMIN', $q$select public.clear_test_data(null, null, true)::text$q$) r) x;
select case when r like 'allowed: {"dry_run": true%' then 'PROOF OK: Kinetic Admin dry run of Reset counters: ' || r else 'PROOF FAILED: Kinetic reset dry run: ' || r end
  from (select pg_temp.try_as('K_ADMIN', $q$select public.reset_counters(null, null, true)::text$q$) r) x;
select case when r like 'refused: Type the company code (KL)%' then 'PROOF OK: Kinetic real run asks for the code KL (RKS refused)' else 'PROOF FAILED: Kinetic code: ' || r end
  from (select pg_temp.try_as('K_ADMIN', $q$select public.clear_test_data('proof', 'RKS', false)::text$q$) r) x;
select case when r = 'refused: Only a Kinetic Admin can do this.' then 'PROOF OK: Kinetic staff refused' else 'PROOF FAILED: Kinetic staff: ' || r end
  from (select pg_temp.try_as('K_STAFF', $q$select public.clear_test_data(null, null, true)::text$q$) r) x;

-- Outbox expiry: Kinetic Admin yes, Kinetic staff no
select case when r like 'allowed%' then 'PROOF OK: Kinetic Admin can expire the outbox queue' else 'PROOF FAILED: Kinetic Admin expire: ' || r end
  from (select pg_temp.try_as('K_ADMIN', $q$select public.expire_outbox_queue()::text$q$) r) x;
select case when r like 'refused%Only an Admin%' then 'PROOF OK: Kinetic staff cannot expire the outbox queue' else 'PROOF FAILED: Kinetic staff expire: ' || r end
  from (select pg_temp.try_as('K_STAFF', $q$select public.expire_outbox_queue()::text$q$) r) x;

-- Purchase invoice series: a Kinetic purchase invoice gets KLPI<FY>... from kl_pi; the RKS counter does not move
create temp table _bk on commit drop as
select id from public.ff_shipments where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and deleted_at is null order by created_at desc limit 1;
grant select on _bk to authenticated;
select case when r like 'allowed%' and exists (select 1 from public.vendor_bills where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and bill_no like 'KLPI' || public.fy_code() || '%')
            then 'PROOF OK: Kinetic purchase invoice numbered ' || (select max(bill_no) from public.vendor_bills where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and bill_no like 'KLPI%')
            else 'PROOF FAILED: Kinetic PI: ' || r end
  from (select pg_temp.try_as('K_ADMIN', $q$select public.submit_purchase_invoice((select id from _bk), 'TEST 1262 vendor', null, '[{"amount": 100, "currency": "INR", "item_name": "TEST"}]'::jsonb, 'proof/1262.pdf')::text$q$) r) x;
select case when (select last_value from public.document_sequences where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and series = 'rks_pi' and fy_code = public.fy_code())
                 is not distinct from (select last_value from _rks_pi_before)
            then 'PROOF OK: the RKS purchase invoice counter did not move' else 'PROOF FAILED: rks_pi moved' end;
rollback;
