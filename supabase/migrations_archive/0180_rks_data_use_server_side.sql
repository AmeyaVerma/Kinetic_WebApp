-- Spec v3 Phase 1 follow-up (D6.9): the data-use rule is enforced by the SERVER. Until an RKS staff member has accepted it, the database answers
-- every data read and write as if they had no company (the same way it already does for someone whose KYC is pending). Only their own profile, their own
-- company list and the two acceptance functions work, which is all the acceptance screen needs.

create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  with t as (
    select coalesce(
      (select p.active_tenant_id from public.profiles p where p.id = p_uid and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
      (select m.tenant_id from public.memberships m where m.user_id = p_uid order by m.created_at limit 1)) as tid
  )
  select p_uid is not null
     and exists (select 1 from t join public.tenants tn on tn.id = t.tid and tn.name ilike 'rks%'
                  join public.memberships m on m.user_id = p_uid and m.tenant_id = t.tid and m.role not in ('customer', 'agent'))
     and not exists (select 1 from t join public.data_use_acceptances a on a.tenant_id = t.tid and a.user_id = p_uid and a.version = p_version)
$fn$;
revoke all on function public.data_use_pending(uuid, text) from public, anon;
grant execute on function public.data_use_pending(uuid, text) to authenticated;

create or replace function public.auth_tenant_id() returns uuid
language sql stable security definer set search_path to 'public' as $fn$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') and not public.data_use_pending(auth.uid()) then
      coalesce(
        (select p.active_tenant_id from public.profiles p where p.id = auth.uid()
          and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
        (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
        (select p.tenant_id from public.profiles p where p.id = auth.uid()))
  end
$fn$;

create or replace function public.auth_role() returns text
language sql stable security definer set search_path to 'public' as $fn$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') and not public.data_use_pending(auth.uid()) then
      coalesce(
        (select m.role from public.memberships m where m.user_id = auth.uid() and m.tenant_id = public.auth_tenant_id()),
        (select p.role from public.profiles p where p.id = auth.uid()))
  end
$fn$;

-- the acceptance screen's own functions must work before acceptance, so they use the company the person is in without the acceptance test
create or replace function public.data_use_needed(p_version text default 'v1') returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select public.data_use_pending(auth.uid(), p_version)
$fn$;
create or replace function public.accept_data_use(p_version text default 'v1') returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.kyc_tenant(); v_dev text;
begin
  if auth.uid() is null or v_ten is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  begin v_dev := nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), ''); exception when others then v_dev := null; end;
  insert into public.data_use_acceptances (tenant_id, user_id, version, device) values (v_ten, auth.uid(), p_version, v_dev) on conflict (tenant_id, user_id, version) do nothing;
end $fn$;
