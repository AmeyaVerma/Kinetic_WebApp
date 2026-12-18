-- Rolled-back proof for 0795. Run from supabase/migrations with psql as the owner. Nothing is kept.
begin;
\i 0795_admin_workbooks.sql
select 'three tables exist' as check, count(*) = 3 as ok from pg_tables where schemaname = 'public' and tablename in ('admin_workbooks', 'admin_workbook_sheets', 'admin_workbook_rows');
select 'RLS on all three' as check, bool_and(rowsecurity) as ok from pg_tables where schemaname = 'public' and tablename in ('admin_workbooks', 'admin_workbook_sheets', 'admin_workbook_rows');
select 'policies are Admin-only and per company' as check, count(*) = 3 and bool_and(qual like '%is_admin()%' and qual like '%auth_tenant_id()%') as ok
  from pg_policies where schemaname = 'public' and tablename in ('admin_workbooks', 'admin_workbook_sheets', 'admin_workbook_rows');
select 'anon has no access' as check, not has_table_privilege('anon', 'public.admin_workbook_rows', 'select') as ok;
-- the fill trigger copies workbook and company from the sheet (as the owner, so RLS is bypassed here)
with t as (select id from public.tenants limit 1),
     w as (insert into public.admin_workbooks (tenant_id, name) select id, 'proof workbook' from t returning id, tenant_id),
     s as (insert into public.admin_workbook_sheets (workbook_id, tenant_id, name, columns) select id, tenant_id, 'Sheet1', '["A","B"]' from w returning id, workbook_id)
insert into public.admin_workbook_rows (sheet_id, workbook_id, tenant_id, pos, cells) select s.id, gen_random_uuid(), gen_random_uuid(), 1, '["x","y"]' from s;
select 'row took its sheet''s workbook and company' as check, r.workbook_id = s.workbook_id and r.tenant_id = s.tenant_id as ok
  from public.admin_workbook_rows r join public.admin_workbook_sheets s on s.id = r.sheet_id join public.admin_workbooks w on w.id = s.workbook_id where w.name = 'proof workbook';
-- running it twice changes nothing
\i 0795_admin_workbooks.sql
rollback;
