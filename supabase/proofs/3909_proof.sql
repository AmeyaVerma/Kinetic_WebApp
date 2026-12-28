-- Read only. Every row must say true.
select 'the record has row rules' what, rowsecurity ok from pg_tables where schemaname = 'public' and tablename = 'cfs_login_log'
union all select 'no login reads or writes the record', not has_table_privilege('authenticated', 'public.cfs_login_log', 'select, insert, update, delete') and not has_table_privilege('anon', 'public.cfs_login_log', 'select')
union all select 'suspending is for logins only', has_function_privilege('authenticated', 'public.cfs_set_login(uuid, text, text)', 'execute') and not has_function_privilege('anon', 'public.cfs_set_login(uuid, text, text)', 'execute')
union all select 'the list is for logins only', has_function_privilege('authenticated', 'public.cfs_people_logins()', 'execute') and not has_function_privilege('anon', 'public.cfs_people_logins()', 'execute')
union all select 'it sets the status the shared way', prosrc like '%perform public.set_person_status(p_user, p_status)%' from pg_proc where oid = 'public.cfs_set_login(uuid, text, text)'::regprocedure;
