-- Read only. Every row must say true.
select 'one running storage table per CFS and kind of job order' what, exists (select 1 from pg_indexes where indexname = 'cfs_tariffs_one_standard' and indexdef like '%UNIQUE%') ok
union all select 'such a table belongs to no customer', exists (select 1 from pg_constraint where conname = 'cfs_tariffs_standard_for_check')
union all select 'no login calls the free days function', not has_function_privilege('authenticated', 'public._cfs_free_days(uuid, date)', 'execute') and not has_function_privilege('anon', 'public._cfs_free_days(uuid, date)', 'execute')
union all select 'CFS IN takes the free days from it', prosrc like '%public._cfs_free_days(new.job_order_id, new.cfs_in_date)%' from pg_proc where oid = 'public.cfs_container_before()'::regprocedure
union all select 'a new version stays the same kind, and multiples are saved', prosrc like '%o.standard_for)%' and prosrc like '%multiplier = x.multiplier%' from pg_proc where oid = 'public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)'::regprocedure
union all select 'the tariff function is for logins only', has_function_privilege('authenticated', 'public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)', 'execute') and not has_function_privilege('anon', 'public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)', 'execute');
