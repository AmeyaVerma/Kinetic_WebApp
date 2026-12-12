-- (applied) Read helpers for the work screens, part of the launch-features migration 0175:
--   work_members(): who can be assigned (Admin and Documentation only; active, non-external members of the active company)
--   work_list(p_ff, p_mine): work items with the people's names, Overdue first; a person sees their own, Admins and booking readers see a booking's
-- The full text is in the applied migration "rks_launch_work_lists".
create or replace function public.work_members() returns table (user_id uuid, name text)
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  if public.auth_role() not in ('admin', 'documentation') then raise exception 'Only Admin and Documentation can assign work.' using errcode = 'insufficient_privilege'; end if;
  return query select m.user_id, coalesce(p.name, p.email) from public.memberships m join public.profiles p on p.id = m.user_id
    where m.tenant_id = public.auth_tenant_id() and m.role not in ('customer', 'agent') and p.status = 'Active' order by 2;
end $fn$;
revoke all on function public.work_members() from public, anon;
grant execute on function public.work_members() to authenticated;
