-- 2808 (Siddharth, 22 Dec, access plan): the 2804 rule on Kinetic NVOCC bookings too. Their lifecycle lives in booking_milestones
-- (step ticks), container_activity_marks (box dates) and kl_step_plans (planned dates). For anyone but an Admin at Kinetic:
--   * the invoice steps (freight_invoice, local_invoice, payment_received) need the "rb.lifecycle.invoice_steps.use" tick;
--   * people on lifecycle_invoice_only (Sudarshan) may tick, date or plan only those steps.
-- Admin-only steps (agent SOA, close) are unchanged. Undo: 2808_undo.sql.
create or replace function public.guard_kl_step_owner() returns trigger
 language plpgsql security definer set search_path = public as $$
declare v_ten uuid; v_key text; v_inv boolean;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  v_ten := coalesce(new.tenant_id, old.tenant_id, public.auth_tenant_id());
  if not public.kl_tenant(v_ten) or coalesce(public.auth_role(), '') = 'admin' then return coalesce(new, old); end if;
  v_key := case when tg_table_name = 'kl_step_plans' then coalesce(new.step_key, old.step_key) else coalesce(new.key, old.key) end;
  v_inv := v_key in ('freight_invoice', 'local_invoice', 'payment_received');
  if v_inv and not public.can('rb.lifecycle.invoice_steps.use') then
    raise exception 'Invoice steps are ticked by Accounts. Ask Sudarshan or an Admin.' using errcode = '42501';
  end if;
  if not v_inv and exists (select 1 from public.lifecycle_invoice_only o where o.user_id = auth.uid()) then
    raise exception 'You tick the invoice steps only. Operations ticks this step.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists a2_guard_kl_step_owner on public.booking_milestones;
create trigger a2_guard_kl_step_owner before insert or update or delete on public.booking_milestones for each row execute function public.guard_kl_step_owner();
drop trigger if exists a2_guard_kl_step_owner on public.container_activity_marks;
create trigger a2_guard_kl_step_owner before insert or update or delete on public.container_activity_marks for each row execute function public.guard_kl_step_owner();
drop trigger if exists a2_guard_kl_step_owner on public.kl_step_plans;
create trigger a2_guard_kl_step_owner before insert or update or delete on public.kl_step_plans for each row execute function public.guard_kl_step_owner();
