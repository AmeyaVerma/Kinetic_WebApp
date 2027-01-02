-- Raise the workspace account cap from 10 to 30. The cap is our own guard in the sign-up trigger (not a Supabase plan limit).
-- Everything else in handle_new_user is unchanged: first account becomes Admin, later ones are Pending until an Admin approves.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  user_count int;
  default_tenant uuid;
begin
  select count(*) into user_count from public.profiles;

  if user_count >= 30 then
    raise exception 'account_limit_reached: maximum of 30 accounts allowed';
  end if;

  select id into default_tenant from public.tenants order by created_at limit 1;

  if user_count = 0 then
    insert into public.profiles (id, name, email, role, status, tenant_id)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, 'admin', 'Active', default_tenant);
  else
    insert into public.profiles (id, name, email, role, status, tenant_id)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, null, 'Pending', default_tenant);
  end if;

  return new;
end;
$function$;
