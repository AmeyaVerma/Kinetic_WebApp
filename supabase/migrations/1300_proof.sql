-- 1300 proof (read only). Run before and after 1300_kl_iso_container_types.sql.
-- 1. Kinetic ISO rows present and active (before 0, after 19)
select count(*) as kinetic_iso_rows
  from public.container_types
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and active
   and name in ('20BU','20FR','20GP','20HC','20OT','20PL','20RF','20TK','20VH','40FR','40GP','40HC','40HC OT','40OT','40PL','40RF','40RH','40TK','45HC');
-- 2. Each Kinetic ISO row matches RKS's row (after: no rows)
select k.name, k.iso_code, r.iso_code as rks_iso, k.size_ft, r.size_ft as rks_size, k.category, r.category as rks_category
  from public.container_types k
  join public.container_types r on r.name = k.name and r.tenant_id = (select id from public.tenants where name = 'RKS Global Logistics')
 where k.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
   and (k.iso_code, k.size_ft, k.category, k.high_cube, k.teu) is distinct from (r.iso_code, r.size_ft, r.category, r.high_cube, r.teu);
-- 3. Counts that must not change (17 Dec: RKS 19, Kinetic old names 18)
select (select count(*) from public.container_types where tenant_id = (select id from public.tenants where name = 'RKS Global Logistics')) as rks_types,
       (select count(*) from public.container_types where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and name like '% ft %') as kinetic_old_names;
-- 4. Rows kept for undo (before: null, no table; after: 19)
select case when to_regclass('public._fix_1300') is null then 'no record table yet'
            else (xpath('/row/n/text()', query_to_xml('select count(*) n from public._fix_1300', false, true, '')))[1]::text end as fix_rows;
