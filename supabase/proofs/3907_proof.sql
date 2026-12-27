-- Read only. Every row must say true.
select 'the two new tables have row rules' what, count(*) = 2 ok from pg_tables where schemaname = 'public' and tablename in ('cfs_tariff_slabs', 'cfs_notices') and rowsecurity
union all select 'nobody outside reads them', not exists (select 1 from unnest(array['cfs_tariff_slabs', 'cfs_notices']) x where has_table_privilege('anon', 'public.' || x, 'select'))
union all select 'the two functions are for logins only', bool_and(has_function_privilege('authenticated', x::regprocedure, 'execute') and not has_function_privilege('anon', x::regprocedure, 'execute')) from unnest(array['public.cfs_decide_proforma(uuid, boolean, text)', 'public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)']) x
union all select 'no charge is mandatory', not exists (select 1 from public.cfs_charges where mandatory and public.is_fedrex_tenant(tenant_id))
union all select 'a waived charge no longer stops an invoice', prosrc not like '%mandatory%' from pg_proc where oid = 'public.cfs_save_invoice(jsonb, jsonb, jsonb)'::regprocedure
union all select 'a proforma is issued only when approved', prosrc like '%not approved yet%' from pg_proc where oid = 'public.cfs_issue_invoice(uuid, text, date)'::regprocedure
union all select 'the gate asks for the extra days', prosrc like '%of storage%' from pg_proc where oid = 'public._cfs_out_missing(public.cfs_containers, date)'::regprocedure
union all select 'each CFS has its own tax invoice series, 16 characters at most', count(distinct value) = 2 and max(length(value)) <= 16 from public.cfs_config where key in ('inv_pattern_mswc', 'inv_pattern_drt') and public.is_fedrex_tenant(tenant_id)
union all select 'the terminal NSDT is in the list', count(*) = 1 from public.cfs_lookups where kind = 'port' and name = 'NSDT' and active
union all select 'every CFS has its customs code', not exists (select 1 from public.cfs_partners where active and edi_code is null and public.is_fedrex_tenant(tenant_id));
