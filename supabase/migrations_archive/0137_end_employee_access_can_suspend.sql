-- Found while testing 0136: end_employee_access() could not suspend a leaver's
-- login when HR called it, because guard_profile_self_update() lets only an Admin
-- change an account status, even for a definer function.
--
-- This lets that one function through, and nothing else: status to Suspended
-- only, role and company unchanged, and only while end_employee_access() has set
-- app.end_access for its own transaction. Every other path keeps the Admin-only
-- rule exactly as it was.
create or replace function public.guard_profile_self_update()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null then
    return new;
  end if;
  if public.is_admin() then
    return new;
  end if;
  if current_setting('app.end_access', true) = '1' and new.status = 'Suspended'
     and new.role is not distinct from old.role and new.tenant_id is not distinct from old.tenant_id then
    return new;
  end if;
  if new.role is distinct from old.role then
    raise exception 'Only an Admin can change a role' using errcode = '42501';
  end if;
  if new.tenant_id is distinct from old.tenant_id then
    raise exception 'Only an Admin can move a user between companies' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    raise exception 'Only an Admin can change an account status' using errcode = '42501';
  end if;
  if new.active_tenant_id is distinct from old.active_tenant_id
     and new.active_tenant_id is not null
     and not public.is_member_of(new.active_tenant_id) then
    raise exception 'You do not have access to that company' using errcode = '42501';
  end if;
  return new;
end;
$function$;

create or replace function public.end_employee_access(p_email text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; n int := 0;
begin
  if not public.can_write_hr() then raise exception 'Only HR or Admin can end an employee''s access.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.end_access', '1', true);
  for v_uid in select p.id from public.profiles p where lower(p.email) = lower(trim(p_email)) and p.id <> auth.uid() loop
    update public.profiles set status = 'Suspended' where id = v_uid;
    delete from auth.refresh_tokens where user_id = v_uid::text;
    delete from auth.sessions where user_id = v_uid;
    n := n + 1;
  end loop;
  perform set_config('app.end_access', '', true);
  return n;
end $$;
