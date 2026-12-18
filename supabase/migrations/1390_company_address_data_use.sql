-- 1390 (plan 18 Dec, S2: each company on its own address). On rks./kinetic./fedrex.shippingdesk.in every call carries
-- x-sd-company and auth_tenant_id() (1200) already answers that company, or nothing for a non-member. Two helpers still
-- read only the saved company (profiles.active_tenant_id, one value per login shared by every tab):
--   data_use_pending  - the RKS "data use" notice gate inside auth_tenant_id() and auth_role(). With RKS saved in another
--                       tab, a kinetic. tab of someone who has not accepted RKS's notice read nothing; with Kinetic saved,
--                       an rks. tab skipped RKS's notice.
--   kyc_tenant        - the company accept_data_use() and the KYC functions write to; it could write to the other company.
-- Both now follow the header when it is sent (only that company, only for someone with access there); without the header
-- they are exactly as before (www, previews, localhost).

create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean
language sql stable security definer set search_path to 'public' as $function$
  with t as (
    select case
      when public.request_company_code() is not null and p_uid = auth.uid() then
        (select tn.id from public.tenants tn where tn.portal_code = public.request_company_code()
            and exists (select 1 from public.memberships m where m.user_id = p_uid and m.tenant_id = tn.id))
      else coalesce(
        (select p.active_tenant_id from public.profiles p where p.id = p_uid and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
        (select m.tenant_id from public.memberships m where m.user_id = p_uid order by m.created_at limit 1))
    end as tid
  )
  select p_uid is not null
     and exists (select 1 from t join public.tenants tn on tn.id = t.tid and tn.name ilike 'rks%'
                  join public.memberships m on m.user_id = p_uid and m.tenant_id = t.tid and m.role not in ('customer', 'agent'))
     and not exists (select 1 from t join public.data_use_acceptances a on a.tenant_id = t.tid and a.user_id = p_uid and a.version = p_version)
$function$;

create or replace function public.kyc_tenant() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select case
    when public.request_company_code() is not null then
      (select t.id from public.tenants t where t.portal_code = public.request_company_code()
          and public.company_access_kind(auth.uid(), t.id) is not null)
    else coalesce(
      (select p.active_tenant_id from public.profiles p where p.id = auth.uid() and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
      (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
      (select p.tenant_id from public.profiles p where p.id = auth.uid()))
  end
$function$;
