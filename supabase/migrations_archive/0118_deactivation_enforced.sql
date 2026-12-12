-- Instant deactivation, enforced by the database (spec v2: "instant
-- deactivation of a user").
--
-- Suspending a person set profiles.status, but nothing in row-level security
-- looked at it: auth_tenant_id() and auth_role() resolved a company and a role
-- for anyone with a membership, so a suspended user whose session had not yet
-- expired could keep reading and writing. Their own sign-in is refused, but a
-- token already issued stays valid until it expires.
--
-- Every policy is keyed on those two functions, so making them return nothing
-- for anyone who is not Active ends their access everywhere at once, on the
-- next request, without waiting for the token to expire. A user can still read
-- their own profile row (that policy does not use these functions), which is
-- what lets the app tell them why they are locked out.

create or replace function public.auth_tenant_id()
returns uuid
language sql stable security definer set search_path to 'public'
as $fn$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') then
      coalesce(
        (select p.active_tenant_id
           from public.profiles p
          where p.id = auth.uid()
            and exists (select 1 from public.memberships m
                         where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
        (select m.tenant_id from public.memberships m
          where m.user_id = auth.uid() order by m.created_at limit 1),
        (select p.tenant_id from public.profiles p where p.id = auth.uid())
      )
  end
$fn$;

create or replace function public.auth_role()
returns text
language sql stable security definer set search_path to 'public'
as $fn$
  select case
    when exists (select 1 from public.profiles a where a.id = auth.uid() and a.status = 'Active') then
      coalesce(
        (select m.role from public.memberships m
          where m.user_id = auth.uid() and m.tenant_id = public.auth_tenant_id()),
        (select p.role from public.profiles p where p.id = auth.uid())
      )
  end
$fn$;
