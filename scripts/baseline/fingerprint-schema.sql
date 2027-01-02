-- Read only. Group fingerprints: one line per table (columns, keys, indexes, policies, triggers, grants)
-- and one line per function-name prefix (definitions and grants). Returns one text value.
set search_path to '';
with o(g, n, d) as (
  select 't:'||c.table_name, c.column_name, concat_ws('|', c.data_type, c.udt_name, c.is_nullable, c.column_default, c.is_generated, c.generation_expression)
    from information_schema.columns c where c.table_schema = 'public'
  union all select 't:'||cl.relname, 'con '||x.conname, pg_get_constraintdef(x.oid)
    from pg_constraint x join pg_class cl on cl.oid = x.conrelid where cl.relnamespace = 'public'::regnamespace
  union all select 't:'||tablename, 'idx '||indexname, indexdef from pg_indexes where schemaname = 'public'
  union all select case when schemaname = 'storage' then 'storage-policies' else 't:'||tablename end, 'pol '||policyname, concat_ws('|', permissive, cmd, roles::text, qual, with_check)
    from pg_policies where schemaname in ('public', 'storage')
  union all select case when cl.relnamespace = 'auth'::regnamespace then 'auth-triggers' else 't:'||cl.relname end, 'trg '||t.tgname, pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class cl on cl.oid = t.tgrelid where not t.tgisinternal and cl.relnamespace in ('public'::regnamespace, 'auth'::regnamespace)
  union all select 't:'||cl.relname, 'rel', concat_ws('|', cl.relkind, cl.relrowsecurity, cl.relforcerowsecurity, coalesce(cl.relacl::text, '-'),
         case when cl.relkind in ('v', 'm') then pg_get_viewdef(cl.oid) end, array_to_string(cl.reloptions, ','))
    from pg_class cl where cl.relnamespace = 'public'::regnamespace and cl.relkind in ('r', 'v', 'm', 'p', 'S')
  union all select 'f:'||left(p.proname, 5), p.oid::regprocedure::text, pg_get_functiondef(p.oid)||'|'||coalesce(p.proacl::text, '-')
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
     and not exists (select 1 from pg_depend dp where dp.objid = p.oid and dp.deptype = 'e')
  union all select 'enum-types', t.typname, (select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
    from pg_type t where t.typnamespace = 'public'::regnamespace and t.typtype = 'e'
  union all select 'buckets', id, concat_ws('|', public, file_size_limit, allowed_mime_types::text) from storage.buckets
  union all select 'cron', jobname, schedule||'|'||command from cron.job
  union all select 'extensions', extname, extnamespace::regnamespace::text from pg_extension
)
select string_agg(g||' '||cnt||' '||h, E'\n' order by g) from (
  select g, count(*) cnt, left(md5(string_agg(n||'='||md5(coalesce(d, '')), ',' order by n)), 6) h from o group by g) s;
