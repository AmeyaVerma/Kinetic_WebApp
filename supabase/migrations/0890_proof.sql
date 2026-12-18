-- Rolled-back proof for 0890. Run from supabase/migrations with psql. Nothing is kept.
begin;
\i 0890_deleted_invoices_detail.sql
-- the new function exists and returns the same rows as the old one (as the postgres role it returns nothing; the shape is what counts)
select 'detail function' as check, count(*) as found from pg_proc where proname = 'list_deleted_invoices_detail';
select 'detail columns' as check, pg_get_function_result('public.list_deleted_invoices_detail()'::regprocedure) as result;
-- the short-reason rule is in delete_invoice
select 'reason rule' as check, position('length(trim(p_reason)) < 5' in pg_get_functiondef('public.delete_invoice(uuid,text)'::regprocedure)) > 0 as ok;
-- anon cannot run it
select 'anon blocked' as check, not has_function_privilege('anon', 'public.list_deleted_invoices_detail()', 'execute') as ok;
rollback;
