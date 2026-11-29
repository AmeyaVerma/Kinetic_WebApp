-- BUG-036: a real, Admin-only role change for one person in the active company (applied). The membership row is changed (the existing audit trigger records it),
-- the person's ticks go back to the role's defaults in the same transaction, and an Admin can neither remove their own Admin role nor the company's last Admin.
create or replace function public.set_member_role(p_user uuid, p_role text) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.memberships%rowtype; v_admins integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change a role.' using errcode = 'insufficient_privilege'; end if;
  if p_role not in ('admin', 'ops', 'finance', 'sales', 'mnr', 'hr', 'documentation') then raise exception 'Choose a role from the list.' using errcode = 'restrict_violation'; end if;
  select * into m from public.memberships where user_id = p_user and tenant_id = v_ten;
  if not found then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  if m.role in ('customer', 'agent') then raise exception 'External logins are managed inside their own records.' using errcode = 'restrict_violation'; end if;
  if m.role = p_role then return m.role; end if;
  if m.role = 'admin' then
    if p_user = auth.uid() then raise exception 'You cannot remove your own Admin role. Ask another Admin.' using errcode = 'restrict_violation'; end if;
    select count(*) into v_admins from public.memberships where tenant_id = v_ten and role = 'admin';
    if v_admins <= 1 then raise exception 'This is the last Admin of the company, so the role cannot be changed.' using errcode = 'restrict_violation'; end if;
  end if;
  update public.memberships set role = p_role where id = m.id;
  update public.profiles set role = p_role where id = p_user and tenant_id = v_ten;
  delete from public.tab_grants where user_id = p_user and tenant_id = v_ten;
  return p_role;
end $fn$;
revoke all on function public.set_member_role(uuid, text) from public, anon;
grant execute on function public.set_member_role(uuid, text) to authenticated;
