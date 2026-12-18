-- Undo 1390: both helpers back to reading only the saved company (exact definitions live before 1390).
create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean
language sql stable security definer set search_path to 'public' as $function$
  with t as (
    select coalesce(
      (select p.active_tenant_id from public.profiles p where p.id = p_uid and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
      (select m.tenant_id from public.memberships m where m.user_id = p_uid order by m.created_at limit 1)) as tid
  )
  select p_uid is not null
     and exists (select 1 from t join public.tenants tn on tn.id = t.tid and tn.name ilike 'rks%'
                  join public.memberships m on m.user_id = p_uid and m.tenant_id = t.tid and m.role not in ('customer', 'agent'))
     and not exists (select 1 from t join public.data_use_acceptances a on a.tenant_id = t.tid and a.user_id = p_uid and a.version = p_version)
$function$;

create or replace function public.kyc_tenant() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select coalesce(
    (select p.active_tenant_id from public.profiles p where p.id = auth.uid() and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
    (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
    (select p.tenant_id from public.profiles p where p.id = auth.uid()))
$function$;
