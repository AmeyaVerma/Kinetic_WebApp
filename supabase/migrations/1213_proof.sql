-- 1213 proof: read-only checks after applying 1213_portal_free_days_doc_asks.sql. Every row should say true.
select 'free-days job exists, staff and portal cannot call it' as check,
  to_regprocedure('public.portal_free_day_alerts()') is not null
  and not has_function_privilege('authenticated', 'public.portal_free_day_alerts()', 'execute')
  and not has_function_privilege('anon', 'public.portal_free_day_alerts()', 'execute') as ok
union all select 'free-days job scheduled daily (when pg_cron is on)',
  not exists (select 1 from pg_extension where extname = 'pg_cron')
  or exists (select 1 from cron.job where jobname = 'portal-free-days' and command like '%portal_free_day_alerts%')
union all select 'portal_doc_asks exists with row level security and no portal policy',
  (select relrowsecurity from pg_class where oid = 'public.portal_doc_asks'::regclass)
  and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'portal_doc_asks') = 1
union all select 'ask functions callable by signed-in logins (they check staff or portal inside), not by anon',
  bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
  from unnest(array['public.staff_ask_document(text,uuid,uuid,text,text,date)', 'public.staff_doc_ask_set(uuid,text)', 'public.staff_doc_asks()',
                    'public.staff_portal_owners()', 'public.staff_portal_owner_refs(text,uuid)', 'public.portal_my_doc_asks()', 'public.kl_customer_box_depots()']) f
union all select 'reply trigger skips the first message of an ask',
  (select prosrc like '%portal.doc_ask_first%' from pg_proc where oid = 'public.tg_portal_staff_reply()'::regprocedure)
union all select 'a portal reply with a file marks the ask Sent',
  exists (select 1 from pg_trigger where tgname = 'portal_doc_ask_answered' and tgrelid = 'public.portal_thread_messages'::regclass)
union all select 'no anonymous access to the asks table',
  not has_table_privilege('anon', 'public.portal_doc_asks', 'insert,update,delete');
