-- 0946 proof: run after 0946. Changes nothing (ROLLBACK at the end).
BEGIN;
-- 1. the patched text is in place (expect true, true, true)
select position('mm.role in (''admin'', ''staff'')' in d) > 0 as tfa_counts_members,
       position('policyname ilike ''kyc files read%''' in d) > 0 as kyc_guard_any_name,
       position('qual ilike ''%acc_gate%''' in d) > 0 as purchase_guard_acc_gate
  from (select pg_get_functiondef('public.readiness_checks()'::regprocedure) d) x;
-- 2. the guards themselves (expect at least one row each, and none with qual = true)
select schemaname, tablename, policyname, cmd, qual from pg_policies
 where (schemaname = 'storage' and tablename = 'objects' and policyname ilike 'kyc files%')
    or (schemaname = 'public' and tablename = 'purchase_payments')
 order by tablename, policyname;
-- 3. per company: Admin and Staff members (what Users & Roles shows) beside home-company profiles (what the old check counted)
select t.name,
       (select count(*) from public.memberships m join public.profiles p on p.id = m.user_id
         where m.tenant_id = t.id and m.role in ('admin', 'staff') and coalesce(p.status, 'Active') = 'Active') as members_admin_staff,
       (select count(*) from public.profiles p where p.tenant_id = t.id and p.role in ('admin', 'staff') and coalesce(p.status, 'Active') = 'Active') as home_profiles_admin_staff
  from public.tenants t order by t.name;
ROLLBACK;
