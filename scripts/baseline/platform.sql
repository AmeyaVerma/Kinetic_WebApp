-- The parts of the database that `supabase db dump` leaves out but the old migrations made.
-- Read only. Used by compare-with-live.mjs on both databases.
set search_path to '';
select 'bucket ' || id || ' public=' || public || ' limit=' || coalesce(file_size_limit::text, '-') || ' types=' || coalesce(allowed_mime_types::text, '-') from storage.buckets order by id;
select 'policy storage.objects ' || policyname || ' ' || permissive || ' ' || cmd || ' to ' || array_to_string(roles, ',') || ' using ' || coalesce(qual, '-') || ' check ' || coalesce(with_check, '-') from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;
select 'auth trigger ' || pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal order by tgname;
select 'cron ' || jobname || ' ' || schedule || ' ' || command from cron.job order by jobname;
