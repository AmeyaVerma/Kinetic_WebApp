-- Read only. Every row must say true.
select 'the list asks the one rule of the gate' what, position('_cfs_out_missing' in prosrc) > 0 and position('cfs_ok(t, ''cfs.out.view'')' in prosrc) > 0 from pg_proc where oid = 'public.cfs_out_check_all(date)'::regprocedure
union all select 'only signed-in people can ask', has_function_privilege('authenticated', 'public.cfs_out_check_all(date)', 'execute') and not has_function_privilege('anon', 'public.cfs_out_check_all(date)', 'execute')
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3919 and signature = '(done)');
