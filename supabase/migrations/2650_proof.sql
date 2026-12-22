-- Proof for 2650. Read only. Every row should say ok.
select 'check_1 the column is there, not null, off by default' as check,
  case when count(*) = 1 then 'ok' else 'FAIL' end as result
  from information_schema.columns
 where table_schema = 'public' and table_name = 'memberships' and column_name = 'simple_view'
   and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false'
union all
select 'check_2 on for exactly one login, Capt. Khurana as Admin at RKS',
  case when count(*) = 1 and bool_and(lower(u.email) = 'capt.khurana@kintlog.com' and public.is_rks_tenant(m.tenant_id) and m.role = 'admin') then 'ok' else 'FAIL ' || count(*) end
  from public.memberships m join auth.users u on u.id = m.user_id where m.simple_view
union all
select 'check_3 his other companies stay off',
  case when count(*) filter (where m.simple_view) = 0 then 'ok' else 'FAIL' end
  from public.memberships m join auth.users u on u.id = m.user_id
 where lower(u.email) = 'capt.khurana@kintlog.com' and not public.is_rks_tenant(m.tenant_id)
union all
select 'check_4 only an Admin of the company can write memberships',
  case when count(*) = 1 and bool_and(qual ~ 'is_admin' and with_check ~ 'is_admin') then 'ok' else 'FAIL ' || count(*) end
  from pg_policies where schemaname = 'public' and tablename = 'memberships' and cmd in ('ALL', 'UPDATE')
union all
select 'check_5 no row rule reads the switch',
  case when count(*) = 0 then 'ok' else 'FAIL ' || count(*) end
  from pg_policies where coalesce(qual, '') || coalesce(with_check, '') ~ 'simple_view';
