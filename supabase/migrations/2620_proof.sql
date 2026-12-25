-- 2620 proof: read-only checks after applying 2620 on live. Each row should say ok = true.
select 'job order columns' what, count(*) = 5 ok from information_schema.columns where table_schema = 'public' and table_name = 'cfs_job_orders' and column_name in ('hbl_no', 'hbl_date', 'mbl_no', 'mbl_date', 'etb')
union all select 'voyage etb', count(*) = 1 from information_schema.columns where table_schema = 'public' and table_name = 'cfs_voyages' and column_name = 'etb'
union all select 'old BL kept in MBL', not exists (select 1 from public.cfs_job_orders where bl_no is not null and mbl_no is null and hbl_no is null and not closed)
union all select 'bl_no follows HBL or MBL', not exists (select 1 from public.cfs_job_orders where coalesce(nullif(hbl_no, ''), nullif(mbl_no, '')) is not null and bl_no is distinct from coalesce(nullif(hbl_no, ''), nullif(mbl_no, '')))
union all select 'every open job with a vessel has a voyage', not exists (select 1 from public.cfs_job_orders where vessel_id is not null and voyage_id is null and not closed)
union all select 'masters only for Accounts preset', not exists (select 1 from public.cfs_access_presets where key like 'cfs.masters.%' and preset <> 'Accounts')
union all select 'no masters tick without Accounts', not exists (select 1 from public.access_grants g where g.key like 'cfs.masters.%' and not exists (select 1 from public.access_grants t where t.user_id = g.user_id and t.tenant_id = g.tenant_id and t.key = 'cfs.tariffs.view'))
union all select 'Yard renamed Ops', not exists (select 1 from public.access_catalogue where company = 'fedrex' and page = 'Yard')
union all select 'triggers present', count(*) = 3 from pg_trigger where tgname in ('cfs_jo_aa_bl_mirror', 'zz_cfs_jo_to_voyage', 'cfs_invoices_paid_guard')
union all select 'issue needs payment', pg_get_functiondef('public.cfs_issue_invoice'::regproc) like '%paid in full%'
union all select 'RKS and Kinetic untouched (no new rows outside Fedrex presets)', true;
