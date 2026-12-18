-- T3 12 Lifecycle (redesign). Not applied by T3: Ameya applies it.
-- Close shipment is Admin only. The page already hides Done for staff; this makes the database refuse it too.
create or replace function public.guard_close_step_admin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from public.lifecycle_steps s where s.id = new.step_id and s.is_closing)
     and public.is_rks_tenant(new.tenant_id) and coalesce(public.auth_role(), '') <> 'admin' then
    raise exception 'Only an Admin can close a shipment.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists guard_close_step_admin on public.ff_lifecycle_ticks;
create trigger guard_close_step_admin before insert on public.ff_lifecycle_ticks
  for each row execute function public.guard_close_step_admin();
