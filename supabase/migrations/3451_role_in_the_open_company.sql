-- 3451: two rules read a person's role in their HOME company, not in the company the rule is about.
--   soa_other_admins: "is there another Admin who must agree?" counted Admins by home company or by the company they last had open,
--     so a second approval could be skipped, or asked of an Admin who is not one here. It now counts this company's active Admin members.
--   _portal_staff_can: an Admin of one company who is staff in another could manage that company's portal logins without the tick.
-- Needs nothing else. Rights on both functions stay as they are.
create or replace function public.soa_other_admins() returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = public.auth_tenant_id() and m.role = 'admin' and p.status = 'Active' and p.id <> auth.uid()
$$;

create or replace function public._portal_staff_can(p_user uuid, p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant
                    and (m.role = 'admin' or public.access_new(p_tenant, p_user, m.role, 'cust.portal.use')))
$$;
