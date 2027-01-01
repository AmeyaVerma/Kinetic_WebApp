-- Read only. Every row must say true.
select 'only an Admin reads it' what, count(*) = 1 and bool_and(cmd = 'SELECT' and qual ~ 'is_admin\(\)|cfs_sees_profit\(\)' and qual like '%auth_tenant_id()%') ok from pg_policies where schemaname = 'public' and tablename = 'cfs_other_billing'
union all select 'row rules are on', relrowsecurity from pg_class where oid = 'public.cfs_other_billing'::regclass
union all select 'nobody writes the table directly', not (has_table_privilege('authenticated', 'public.cfs_other_billing', 'insert, update, delete') or has_table_privilege('anon', 'public.cfs_other_billing', 'select, insert, update, delete'))
union all select 'the two functions: signed-in people only, Admin asked inside', count(*) = 2 and bool_and(has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute') and prosrc ~ 'public\.(is_admin|cfs_sees_profit)\(\) is not true') from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^cfs_other_billing_(save|remove)$'
union all select 'changes are written in the audit trail', count(*) = 1 from pg_trigger where tgrelid = 'public.cfs_other_billing'::regclass and tgname = 'cfs_other_billing_audit'
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3922 and signature = '(done)');
