-- 1620 undo: drops the new functions and puts handle_new_user back as 1282 left it (cap of 50 counting every profile).
begin;
drop function if exists public.rks_portal_detention();
drop function if exists public.rks_portal_statement(date, date);
drop function if exists public.rks_portal_receipts();
drop function if exists public.portal_staff_login_remove(uuid);
drop function if exists public.portal_staff_login_role(uuid, text);
drop function if exists public.portal_staff_logins(uuid);
drop function if exists public.portal_staff_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean);
drop function if exists public.portal_staff_login_precheck(uuid, text, text, text);
drop function if exists public._portal_staff_can(uuid, uuid);
create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare user_count int; default_tenant uuid;
begin
  select count(*) into user_count from public.profiles;
  if user_count >= 50 then raise exception 'account_limit_reached: maximum of 50 accounts allowed'; end if;
  select id into default_tenant from public.tenants order by created_at limit 1;
  if user_count = 0 then
    insert into public.profiles (id, name, email, role, status, tenant_id) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, 'admin', 'Active', default_tenant);
  else
    insert into public.profiles (id, name, email, role, status, tenant_id) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, null, 'Suspended', default_tenant);
  end if;
  return new;
end $function$;
commit;
