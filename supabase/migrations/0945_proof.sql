-- 0945 proof: run after 0945. Changes nothing (ROLLBACK at the end).
BEGIN;
-- 1. the estimate rate function exists, and nobody signed in can call it directly (expect false)
select proname, prosecdef, has_function_privilege('authenticated', oid, 'execute') as authenticated_can_call from pg_proc where proname = 'fin_rate_est';
-- 2. _fin_lines now uses it for estimate lines only (expect true, true)
select position('fin_rate_est' in pg_get_functiondef(p.oid)) > 0 as uses_est_rate,
       position('public.fin_rate(x.tenant_id, x.currency, x.day)' in pg_get_functiondef(p.oid)) > 0 as actual_lines_keep_r7
  from pg_proc p where p.proname = '_fin_lines';
-- 3. estimate lines still left out for want of a rate, per company (expect few or none on a future profit day now)
select l.tenant_id, l.kind, count(*) filter (where l.inr is null) as no_rate, count(*) as lines
  from public._fin_lines(array(select id from public.tenants)) l
 where l.kind like 'est\_%' group by 1, 2 order by 1, 2;
-- 4. booking 053 (RKS) estimate GP now has a rupee value
select l.kind, sum(l.inr) as inr from public._fin_lines(array(select id from public.tenants)) l
  join public.ff_shipments s on s.id = l.booking_id where s.ref like '%000053' and l.kind like 'est\_%' group by 1;
ROLLBACK;
