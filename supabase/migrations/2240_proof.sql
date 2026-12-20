-- 2240 proof (read only, run after 2240): every patch is in place, and no booking's figures moved (all incentives are 0 at first).
select 'column' as check, count(*) = 1 as ok from information_schema.columns where table_schema = 'public' and table_name = 'ff_agent_rates' and column_name = 'incentive_rate'
union all select 'all incentives 0', not exists (select 1 from public.ff_agent_rates where incentive_rate <> 0)
union all select '_fin_lines', pg_get_functiondef('public._fin_lines(uuid[])'::regprocedure) like '%est_incentive%'
union all select 'booking profit', pg_get_functiondef('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure) like '%2240 gp%'
union all select 'unbilled jobs', pg_get_functiondef('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure) like '%est_incentive%'
union all select 'agent report', pg_get_functiondef('public.agent_report_money(uuid, date, date)'::regprocedure) like '%_stmt_incentive_usd%'
union all select 'save rates', pg_get_functiondef('public.save_agent_rates(uuid, jsonb, text)'::regprocedure) like '%2240: incentive%'
union all select 'audit', pg_get_functiondef('public.audit_agent_rates()'::regprocedure) like '%Incentive per unit%';
