-- 1950 proof (nothing runs yet). 1: tables with RLS on and nothing granted to signed-in users. 2: config (key not shown).
-- 3: who may call each door. 4: the viewer list. 5: the tick sends nothing while off.
select c.relname, c.relrowsecurity,
       has_table_privilege('authenticated', c.oid, 'select') authenticated_can_select, has_table_privilege('anon', c.oid, 'select') anon_can_select
  from pg_class c where c.relname in ('zoho_books_config', 'zoho_books_viewers', 'zoho_books_docs', 'zoho_books_runs', 'zoho_books_state') order by 1;
select key, case when key = 'cron_key' then '(set, ' || length(value) || ' chars)' else value end value from public.zoho_books_config order by key;
select p.proname, array_agg(distinct g.grantee order by g.grantee) callers
  from pg_proc p join information_schema.routine_privileges g on g.routine_name = p.proname
 where p.proname like '%zoho_books%' and g.grantee in ('anon', 'authenticated', 'service_role') group by 1 order by 1;
select v.tenant_id, v.user_id, v.note from public.zoho_books_viewers v order by 1, 2;
select public.zoho_books_tick() sent_while_off;  -- 0: switched off until 1951
