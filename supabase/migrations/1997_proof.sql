-- 1997 proof (read only): every line should say true.
select 'ff_rollovers.at_fault exists' as check, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ff_rollovers' and column_name = 'at_fault') as ok
union all select 'at_fault only agent, line, customer, forwarder', exists (select 1 from pg_constraint where conrelid = 'public.ff_rollovers'::regclass and conname = 'ff_rollovers_at_fault_check')
union all select 'old 12-argument ff_roll_over still there until 1998', to_regprocedure('public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text)') is not null
union all select 'new ff_roll_over exists, security definer', exists (select 1 from pg_proc where oid = to_regprocedure('public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text, text)') and prosecdef)
union all select 'new ff_roll_over refuses no at-fault', pg_get_functiondef(to_regprocedure('public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text, text)')) like '%Choose who is at fault%'
union all select 'anon cannot run ff_roll_over', not has_function_privilege('anon', 'public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text, text)', 'execute')
union all select 'logged-in users can run ff_roll_over', has_function_privilege('authenticated', 'public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text, text)', 'execute')
union all select 'staff still cannot write ff_rollovers directly', not has_table_privilege('authenticated', 'public.ff_rollovers', 'insert')
  and not has_table_privilege('authenticated', 'public.ff_rollovers', 'update');
