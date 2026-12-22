-- After 2670: every line should read ok.
select 'reads the shipper' k, case when prosrc like '%''commodity'',''shipper''%' then 'ok' else 'NOT CHANGED' end v from pg_proc where oid = 'public.rks_smart_search(text,text[])'::regprocedure
union all select 'runs as the caller', case when not prosecdef then 'ok' else 'WRONG: runs as owner' end from pg_proc where oid = 'public.rks_smart_search(text,text[])'::regprocedure
union all select 'staff can call it', case when has_function_privilege('authenticated', 'public.rks_smart_search(text,text[])', 'execute') then 'ok' else 'MISSING' end
union all select 'closed to logged-out visitors', case when not has_function_privilege('anon', 'public.rks_smart_search(text,text[])', 'execute') then 'ok' else 'OPEN' end;
