-- 1560 proof (read only): every line should say true.
select 'enquiries exists' as check, to_regclass('public.enquiries') is not null as ok
union all select 'enquiries has RLS', (select relrowsecurity from pg_class where oid = 'public.enquiries'::regclass)
union all select 'enquiries policy is Admin only', exists (select 1 from pg_policies where tablename = 'enquiries' and policyname = 'enquiries admin only' and qual like '%auth_role()%''admin''%')
union all select 'enquiries has no other policy', (select count(*) from pg_policies where tablename = 'enquiries') = 1
union all select 'enquiries numbering trigger', exists (select 1 from pg_trigger where tgrelid = 'public.enquiries'::regclass and tgname = 'a00_enquiries_before_write')
union all select 'enquiries audited', exists (select 1 from pg_trigger where tgrelid = 'public.enquiries'::regclass and tgname = 'enquiries_audit')
union all select 'Lost needs a reason', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and conname = 'enquiries_lost_has_reason')
union all select 'rate reason needs the wanted rate', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and conname = 'enquiries_rate_reason_has_rate')
union all select 'anon cannot read enquiries', not has_table_privilege('anon', 'public.enquiries', 'select')
union all select 'party_sales_profile exists', to_regclass('public.party_sales_profile') is not null
union all select 'party_sales_profile has RLS', (select relrowsecurity from pg_class where oid = 'public.party_sales_profile'::regclass)
union all select 'party_sales_profile policy is Admin only', exists (select 1 from pg_policies where tablename = 'party_sales_profile' and qual like '%auth_role()%''admin''%')
union all select 'parties unchanged (no new column)', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'parties' and column_name like '%capacity%');
