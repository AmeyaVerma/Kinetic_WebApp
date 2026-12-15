-- Rolled-back proof for 1141 (run from supabase/migrations with psql, on a copy or on live with Ameya's yes). Nothing is kept.
begin;
\i 1141_rks_documents_remove_file.sql

-- 1. The function now reads the RKS rule and keeps the old rule for the other companies.
select p.proname, p.prosrc ~ 'is_rks_tenant' as rks_branch, p.prosrc ~ 'rb.documents.upload.use' as upload_tick
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'delete_ff_doc_file';
-- expected: delete_ff_doc_file | t | t

-- 2. How many RKS uploaded files a person with the upload tick could now remove (read only; nothing is removed).
select t.name, count(*) filter (where f.kind = 'upload') as uploaded, count(*) filter (where f.kind = 'issued') as issued_admin_only
  from public.ff_doc_files f join public.tenants t on t.id = f.tenant_id
 where f.deleted_at is null and public.is_rks_tenant(f.tenant_id)
 group by t.name;

rollback;
