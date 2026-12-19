-- 1890 proof (nothing runs yet). 1: tables with RLS on. 2: the config (key not shown). 3: who may call each door.
select relname, relrowsecurity from pg_class where relname in ('zoho_bank_feed_config', 'zoho_token_cache', 'zoho_bank_accounts', 'zoho_bank_txns', 'zoho_bank_feed_runs', 'zoho_bank_feed_state');
select key, case when key = 'cron_key' then '(set, ' || length(value) || ' chars)' else value end value from public.zoho_bank_feed_config order by key;
select p.proname, array_agg(distinct g.grantee order by g.grantee) callers
  from pg_proc p join information_schema.routine_privileges g on g.routine_name = p.proname
 where p.proname like 'zoho_bank%' and g.grantee in ('anon', 'authenticated', 'service_role') group by 1 order by 1;
select public.zoho_bank_feed_tick() sent_while_off;  -- 0: switched off until 1891
