-- Rolled-back proof for 1142 (run from supabase/migrations with psql, on a copy or on live with Ameya's yes). Nothing is kept.
begin;
\i 1142_rks_comment_attachments.sql

-- 1. The column, the bucket and both policies exist.
select (select count(*) from information_schema.columns where table_name = 'record_comments' and column_name = 'files') as files_col,
       (select count(*) from storage.buckets where id = 'comment-files' and not public) as private_bucket,
       (select count(*) from pg_policies where tablename = 'objects' and policyname like 'comment-files%') as policies;
-- expected: 1 | 1 | 2

-- 2. Existing comments keep an empty file list; the reader returns them with files.
select count(*) filter (where files = '[]'::jsonb) as empty_lists, count(*) as all_comments from public.record_comments;
select proname, pg_get_function_result(oid) like '%files jsonb%' as returns_files from pg_proc where proname = 'rks_booking_comments';
-- expected: empty_lists = all_comments ; rks_booking_comments | t

-- 3. A file outside the record's folder is refused (run as a staff user; as postgres auth_tenant_id() is null and it is refused earlier).
-- select public.add_record_comment_files('ff_shipments', '<booking id>', 'x', '{}', '[{"path":"other/x.png","name":"x.png"}]');
-- expected: ERROR A file is not stored under this record.

rollback;
