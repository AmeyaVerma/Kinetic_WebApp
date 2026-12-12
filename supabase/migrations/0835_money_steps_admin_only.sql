-- 0835 (M5, Siddharth 162): the money lifecycle steps are Admin-only on RKS, enforced in the database.
-- Steps: Rates set (imp_rates_set, exp_rates_set), Draft pushed to Zoho Books (imp_zoho_draft, exp_zoho_draft), Agent SOA for the month (imp_agent_soa, exp_agent_soa).
-- One guard on the ticks table covers every way in: tick, untick, undo, skip, auto-tick. Staff get a plain refusal.
-- Same Admin test as the existing "Only an Admin can close a shipment" guard (auth_role() = 'admin'). Server jobs with no signed-in user (auth.uid() null) pass.
-- Kinetic and Fedrex unchanged (RKS only). Nothing else reads or writes differently.
create or replace function public.guard_money_step_admin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r public.ff_lifecycle_ticks%rowtype := case when tg_op = 'DELETE' then old else new end;
begin
  if auth.uid() is not null
     and public.is_rks_tenant(r.tenant_id)
     and coalesce(public.auth_role(), '') <> 'admin'
     and exists (select 1 from public.lifecycle_steps s where s.id = r.step_id
                  and s.code in ('imp_rates_set', 'exp_rates_set', 'imp_zoho_draft', 'exp_zoho_draft', 'imp_agent_soa', 'exp_agent_soa')) then
    raise exception 'Only an Admin can tick or untick this step (rates, Zoho push and agent SOA are Admin only).' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.guard_money_step_admin() from public, anon, authenticated;

drop trigger if exists guard_money_step_admin on public.ff_lifecycle_ticks;
create trigger guard_money_step_admin before insert or update or delete on public.ff_lifecycle_ticks
  for each row execute function public.guard_money_step_admin();
