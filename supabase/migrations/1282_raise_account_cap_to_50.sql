-- 1282: raise the account cap in the sign-up trigger from 30 to 50 (Ameya, 17 Dec 2026). Live had 31 profiles, so no new login could be made (Add member and portal invites included).
-- Body is the live handle_new_user unchanged except the number.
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
