-- 2050 proof (read only, after applying): every line should say true.
select 'tables' as check, to_regclass('public.rks_attendance') is not null and to_regclass('public.rks_agreements') is not null as ok
union all select 'salary kind allowed', pg_get_constraintdef(oid) like '%salary%' from pg_constraint where conname = 'bank_txn_links_kind_check'
union all select 'salary line column', exists (select 1 from information_schema.columns where table_name = 'bank_txn_links' and column_name = 'salary_line_id')
union all select 'triggers', (select count(*) = 2 from pg_trigger where tgrelid = 'public.bank_txn_links'::regclass and tgname like 'bank_txn_links_salary_%')
union all select 'HR boxes', (select count(*) = 2 from public.access_catalogue where key in ('hr.rks.view', 'hr.rks.use'))
union all select 'Chitra has HR at RKS only', (select count(*) = 2 and bool_and(public.is_rks_tenant(tenant_id)) from public.access_grants
                  where user_id = '0137b53c-1264-43df-82ca-938a564fc977' and key in ('hr.rks.view', 'hr.rks.use'))
union all select 'no other HR grants', not exists (select 1 from public.access_grants where key in ('hr.rks.view', 'hr.rks.use') and user_id <> '0137b53c-1264-43df-82ca-938a564fc977')
union all select 'attendance RLS on', (select relrowsecurity from pg_class where oid = 'public.rks_attendance'::regclass)
union all select 'agreements RLS on', (select relrowsecurity from pg_class where oid = 'public.rks_agreements'::regclass)
union all select 'existing bank links untouched', not exists (select 1 from public.bank_txn_links where kind = 'salary' and salary_line_id is null);
