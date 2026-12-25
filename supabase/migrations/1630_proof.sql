-- 1630 proof (read only): every line should say true.
with f as (select pg_get_functiondef('public.rks_approved_sell_lines(uuid)'::regprocedure) as d)
select 'rks_approved_sell_lines: Admins only on RKS' as check, position('-- 1630: on RKS, sell rates are for Admins only' in (select d from f)) > 0 and position('public.ff_rules_tenant(v_t) and not public.is_company_admin(v_t)' in (select d from f)) > 0 as ok
union all select 'rks_approved_sell_lines keeps the 1018 Rates set check', position('-- 1018: only a booking whose list still has the "Rates set" step waits for it' in (select d from f)) > 0
union all select 'rks_approved_sell_lines still security definer', (select prosecdef from pg_proc where oid = 'public.rks_approved_sell_lines(uuid)'::regprocedure)
union all select 'anon cannot run it', not has_function_privilege('anon', 'public.rks_approved_sell_lines(uuid)', 'execute')
union all select 'logins can run it (it checks Admin itself)', has_function_privilege('authenticated', 'public.rks_approved_sell_lines(uuid)', 'execute')
union all select 'rate lines: staff still refused by the restrictive policy', exists (select 1 from pg_policies where tablename = 'ff_rate_lines' and policyname = 'rks_money_admin_only' and permissive = 'RESTRICTIVE' and cmd = 'SELECT')
union all select 'agent rates: staff still refused by the restrictive policy', exists (select 1 from pg_policies where tablename = 'ff_agent_rates' and policyname = 'rks_money_admin_only' and permissive = 'RESTRICTIVE' and cmd = 'SELECT')
union all select 'no login reads no rows', (select count(*) from public.rks_approved_sell_lines(gen_random_uuid())) = 0;
