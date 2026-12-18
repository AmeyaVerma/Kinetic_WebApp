-- Rolled-back proof for 0796. Run from supabase/migrations with psql as the owner. Nothing is kept.
begin;
\i 0795_admin_workbooks.sql
\i 0796_admin_workbook_functions.sql
select 'search exists and runs as the caller' as check, not p.prosecdef as ok from pg_proc p where p.proname = 'admin_workbook_search';
select 'drop column exists and runs as the caller' as check, not p.prosecdef as ok from pg_proc p where p.proname = 'admin_workbook_drop_column';
select 'anon cannot search' as check, not has_function_privilege('anon', 'public.admin_workbook_search(text, int)', 'execute') as ok;
-- the owner is not a signed-in Admin, so the search returns nothing here (is_admin() is false without a session)
select 'search outside an Admin session returns nothing' as check, (select count(*) from public.admin_workbook_search('proof')) = 0 as ok;
-- jsonb minus index removes the right cell (what drop_column does to each row)
select 'removing column 1 keeps the others in order' as check, ('["a","b","c"]'::jsonb - 1) = '["a","c"]'::jsonb as ok;
\i 0796_admin_workbook_functions.sql
rollback;
