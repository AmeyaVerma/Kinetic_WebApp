-- Rolled-back proof for 1140 (run from supabase/migrations with psql, on a copy or on live with Ameya's yes). Nothing is kept.
begin;
\i 1140_rks_bl_check_rules.sql

-- 1. RKS has the 9 seeded rules (8 on, 1 off); no other company got any.
select t.name, count(*) as rules, count(*) filter (where r.active) as on_
  from public.bl_check_rules r join public.tenants t on t.id = r.tenant_id group by t.name;
-- expected: the RKS company | 9 | 8

-- 2. Running the file again adds nothing.
\i 1140_rks_bl_check_rules.sql
select count(*) as after_rerun from public.bl_check_rules;
-- expected: 9

-- 3. A party rule without its text is refused.
savepoint s;
insert into public.bl_check_rules (tenant_id, label, kind, field) select tenant_id, 'bad', 'party_contains', 'consignee' from public.bl_check_rules limit 1;
-- expected: ERROR new row violates check constraint "bl_check_rules_value_needed"
rollback to savepoint s;

-- 4. Policies: everyone in the company reads, only Admin writes.
select policyname, cmd from pg_policies where tablename = 'bl_check_rules' order by 1;
-- expected: read bl_check_rules | SELECT ; write bl_check_rules | ALL

rollback;
