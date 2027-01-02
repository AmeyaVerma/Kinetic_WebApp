-- REQ-010: an Admin cannot remove or downgrade their own Admin access to a
-- company. The last-Admin guard (0105) covers the sole Admin; this covers the
-- case where other Admins exist but someone still locks themselves out by mistake.
create or replace function public.guard_own_admin_access()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  if old.role = 'admin'
     and auth.uid() is not null
     and old.user_id = auth.uid()
     and (tg_op = 'DELETE' or new.role is distinct from 'admin')
     and exists (select 1 from public.tenants t where t.id = old.tenant_id) then
    raise exception 'You cannot remove or lower your own Admin access. Ask another Admin to change it.'
      using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$fn$;

drop trigger if exists memberships_guard_own_admin_access on public.memberships;
create trigger memberships_guard_own_admin_access
before update or delete on public.memberships
for each row execute function public.guard_own_admin_access();

revoke all on function public.guard_own_admin_access() from public, anon, authenticated;
