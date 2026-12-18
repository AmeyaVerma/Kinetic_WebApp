-- 0561 Full check #9 (TEST 9, 11 Dec): the RKS Errors panel (Users & Roles > Errors) was empty though requests had failed.
-- Cause: the browser writes each error to client_errors without a company (tenant_id is left null), and since 0178 an RKS session reads only
-- rows whose tenant_id is the open company (rks_company_only). A row with no company is never shown at RKS.
-- Fix: tenant_id defaults to the writer's open company. The insert rule already allows exactly that value (tenant_id = auth_tenant_id()).
-- Rows already written keep tenant_id null; the backfill below gives a row the writer's company only where that is certain (the writer
-- belongs to one company). It changes nothing else. Not applied to the live database.
begin;

alter table public.client_errors alter column tenant_id set default public.auth_tenant_id();

update public.client_errors e
   set tenant_id = m.tenant_id
  from (select user_id, min(tenant_id::text)::uuid as tenant_id from public.memberships group by user_id having count(*) = 1) m
 where e.tenant_id is null and e.user_id = m.user_id;

commit;
