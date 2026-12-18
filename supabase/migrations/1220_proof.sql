-- 1220 proof: read-only checks after applying 1220_mnr_one_container.sql. Every row should say true.
select 'container columns exist' as check, (select count(*) = 6 from information_schema.columns where table_schema = 'public' and table_name = 'ff_containers' and column_name in ('return_depot','transporter','damage','depot_remark','eir_file','photos')) as ok
union all select 'lines.export_free_days_pol exists', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'lines' and column_name = 'export_free_days_pol')
union all select 'bucket is private', exists (select 1 from storage.buckets where id = 'container-files' and not public)
union all select 'three bucket policies', (select count(*) = 3 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'container-files %')
union all select 'function open to logins, closed to anon', has_function_privilege('authenticated', 'public.set_ff_container_mnr(uuid,uuid,jsonb)', 'execute') and not has_function_privilege('anon', 'public.set_ff_container_mnr(uuid,uuid,jsonb)', 'execute');
