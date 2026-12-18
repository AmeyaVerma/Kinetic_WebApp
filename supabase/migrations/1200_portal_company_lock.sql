-- 1200 Portal company lock (docs/PORTAL_PLAN.md, phase 1).
--
-- One email can hold a portal login at Kinetic Line and at RKS Global Logistics. Each company subdomain
-- (kinetic.shippingdesk.in, rks.shippingdesk.in) tells the database which company the tab speaks for with the
-- request header x-sd-company. With the header, auth_tenant_id() answers that company only when the person
-- belongs to it (staff membership, or a portal account of a kind that company runs). With no header nothing
-- changes: the 0267 logic below is kept word for word.
--
-- Nothing here changes data except the two new tenant columns. Apply on a Supabase branch first and run 1200_proof.sql.

-- A. Which company each subdomain code means, and which portal kinds it runs ------------------------------------
alter table public.tenants add column if not exists portal_code text;
alter table public.tenants add column if not exists portal_kinds text[] not null default '{}';
create unique index if not exists tenants_portal_code_key on public.tenants (portal_code) where portal_code is not null;

-- Set once by name. Only a tenant with no code yet is touched, and only when exactly one tenant matches.
update public.tenants t set portal_code = 'kinetic', portal_kinds = '{customer,agent}'
  where t.portal_code is null and t.name ilike 'kinetic%'
    and (select count(*) from public.tenants x where x.name ilike 'kinetic%') = 1
    and not exists (select 1 from public.tenants y where y.portal_code = 'kinetic');
update public.tenants t set portal_code = 'rks', portal_kinds = '{customer}'
  where t.portal_code is null and t.name ilike 'rks%'
    and (select count(*) from public.tenants x where x.name ilike 'rks%') = 1
    and not exists (select 1 from public.tenants y where y.portal_code = 'rks');
update public.tenants t set portal_code = 'fedrex', portal_kinds = '{}'
  where t.portal_code is null and t.name ilike 'fedrex%'
    and (select count(*) from public.tenants x where x.name ilike 'fedrex%') = 1
    and not exists (select 1 from public.tenants y where y.portal_code = 'fedrex');

-- B. The company code this request carries, or null ------------------------------------------------------------------
-- PostgREST puts the request headers in request.headers as JSON. Outside PostgREST (psql, cron, triggers fired by
-- service jobs) the setting is empty and this is null, so those callers keep the old behaviour.
create or replace function public.request_company_code() returns text
language sql stable set search_path to 'public' as $function$
  select nullif(lower(btrim(nullif(current_setting('request.headers', true), '')::json ->> 'x-sd-company')), '')
$function$;

-- C. Does this person belong to this company, and as what ------------------------------------------------------------
-- 'staff' with a membership there; otherwise the portal kind ('customer' or 'agent') when they hold a portal account
-- there of a kind the company runs; otherwise null. Legacy portal logins with no portal_accounts row count through
-- profiles.tenant_id and their profile role, as auth_tenant_id() already lets them in today.
create or replace function public.company_access_kind(p_uid uuid, p_tenant uuid) returns text
language sql stable security definer set search_path to 'public' as $function$
  select case
    when p_uid is null or p_tenant is null then null
    when exists (select 1 from public.memberships m where m.user_id = p_uid and m.tenant_id = p_tenant) then 'staff'
    else coalesce(
      (select pa.kind from public.portal_accounts pa join public.tenants t on t.id = pa.tenant_id
        where pa.user_id = p_uid and pa.tenant_id = p_tenant and pa.kind = any (t.portal_kinds) limit 1),
      (select p.role from public.profiles p join public.tenants t on t.id = p.tenant_id
        where p.id = p_uid and p.tenant_id = p_tenant and p.role in ('customer', 'agent') and p.role = any (t.portal_kinds)
          and not exists (select 1 from public.portal_accounts pa where pa.user_id = p_uid))
    )
  end
$function$;
revoke all on function public.company_access_kind(uuid, uuid) from public, anon, authenticated;

-- D. auth_tenant_id(): the header first, then the 0267 logic unchanged ----------------------------------------------
create or replace function public.auth_tenant_id() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') and not public.data_use_pending(auth.uid()) then
      case
        when public.request_company_code() is not null then
          -- A company subdomain: that company or nothing. Never another company the person also belongs to.
          (select t.id from public.tenants t
            where t.portal_code = public.request_company_code()
              and public.company_access_kind(auth.uid(), t.id) is not null)
        else
          coalesce(
            (select p.active_tenant_id from public.profiles p where p.id = auth.uid()
              and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
            (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
            -- R1c: only customer and agent logins (which have no membership rows) fall back to their home company
            (select p.tenant_id from public.profiles p where p.id = auth.uid() and p.role in ('customer', 'agent'))
          )
      end
  end
$function$;

-- E. The sign-in check a company subdomain asks right after the password is accepted --------------------------------
-- Returns 'staff', 'customer', 'agent' or null. Null means "not recognised here": the page signs out and shows the
-- same message as a wrong password, so it never tells anyone which other company an email belongs to.
create or replace function public.portal_login_check(p_company text) returns text
language sql stable security definer set search_path to 'public' as $function$
  select case
    when not exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') then null
    else (select public.company_access_kind(auth.uid(), t.id) from public.tenants t where t.portal_code = lower(btrim(p_company)))
  end
$function$;
revoke all on function public.portal_login_check(text) from public, anon;
grant execute on function public.portal_login_check(text) to authenticated;
