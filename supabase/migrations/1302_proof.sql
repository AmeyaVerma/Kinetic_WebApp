-- 1302 proof (read only). Run before and after 1302_kl_old_container_types_inactive.sql.
-- 1. Kinetic active types (before 17 Dec: 18 old; after 1300+1302: 19 ISO + "40 ft ER" + "40 ft ISO" = 21, no "% ft %" but those two)
select name, iso_code, active from public.container_types where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and active order by size_ft, name;
-- 2. Old names still active (after: only "40 ft ER" and "40 ft ISO")
select name from public.container_types where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and active and name like '% ft %' order by 1;
-- 3. RKS types untouched (17 Dec: 19 rows, 19 active)
select count(*) rks_types, count(*) filter (where active) rks_active from public.container_types where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
-- 4. Rows kept for undo (after: 16)
select case when to_regclass('public._fix_1302') is null then 'no record table yet'
            else (xpath('/row/n/text()', query_to_xml('select count(*) n from public._fix_1302', false, true, '')))[1]::text end as fix_rows;
