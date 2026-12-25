-- 2300 proof: every line should read true.
select not has_function_privilege('anon', 'public.party_gstin_gap(uuid)', 'execute') as anon_cannot_call_gstin_gap;
select has_function_privilege('authenticated', 'public.party_gstin_gap(uuid)', 'execute') as staff_still_can;
select count(*) = 0 as no_helper_without_search_path
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f'
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
