-- 1240 proof: read-only checks after applying 1240_hide_profit_from_staff.sql. Every row should say true.
-- Runs inside a transaction that is rolled back, so nothing is kept.
begin;
select 'profit boxes are on the list' as check,
  bool_and(public.profit_key(k)) as ok
  from unnest(array['rep.gp.view', 'rep.gp.export.use', 'rb.rates.profit.view', 'agents.money_totals.view', 'soa.page.view',
                    'fin.home.view', 'fin.booking_profit.view', 'fin.sales.view', 'fin.rep.fx_gain_loss.view', 'fin.rep.leakage.view', 'cfs.margin.view']) k
union all select 'ordinary boxes are not on the list',
  not bool_or(public.profit_key(k))
  from unnest(array['rb.rates.view', 'acc.invoices.view', 'fin.receivables.view', 'fin.payables.view', 'fin.rep.unbilled_jobs.view',
                    'fin.rep.cash_collections.view', 'agents.list.view', 'agents.agreement.view', 'appr.page.view']) k
union all select 'no staff login is open on any profit box (can())',
  not exists (select 1 from public.profiles p join public.access_grants g on g.user_id = p.id and g.tenant_id = p.tenant_id
              where p.role not in ('admin', 'customer', 'agent') and public.profit_key(g.key)
                and public.access_new(g.tenant_id, g.user_id, p.role, g.key))
union all select 'every profit box shows as Admin only in Detailed access',
  not exists (select 1 from public.access_items i where public.profit_key(i.key) and not i.admin_only)
union all select 'access_new and my_access check profit_key',
  (select prosrc like '%profit_key%' from pg_proc where oid = 'public.access_new(uuid,uuid,text,text)'::regprocedure)
  and (select prosrc like '%profit_key%' from pg_proc where oid = 'public.my_access()'::regprocedure)
union all select 'unbilled jobs hides est_gp from non-Admins',
  (select prosrc like '%is_company_admin%est_gp%' from pg_proc where oid = 'public.fin_unbilled_jobs(text,date,date,date)'::regprocedure)
union all select 'undo copy kept and closed to logins',
  to_regclass('public._access_items_1240_before') is not null
  and not has_table_privilege('authenticated', 'public._access_items_1240_before', 'select');
rollback;
