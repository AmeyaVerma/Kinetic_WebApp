-- Undo 3451: both functions as they were before.
create or replace function public.soa_other_admins() returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.profiles p where p.role = 'admin' and p.status = 'Active' and p.id <> auth.uid() and (p.tenant_id = public.auth_tenant_id() or p.active_tenant_id = public.auth_tenant_id())
$$;

create or replace function public._portal_staff_can(p_user uuid, p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant)
     and (exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'admin')
          or public.access_new(p_tenant, p_user, (select pr.role from public.profiles pr where pr.id = p_user), 'cust.portal.use'))
$$;
