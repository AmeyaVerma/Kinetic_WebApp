-- 2804 (Siddharth, 22 Dec, access plan): Sudarshan ticks the invoice steps only; Dhananjay ticks every step except the invoice steps.
-- At RKS and Kinetic, for anyone but an Admin:
--   * an invoice step (lifecycle_steps.invoicing: line invoices received, invoices raised, payment received) needs the
--     "rb.lifecycle.invoice_steps.use" tick (Dhananjay no longer holds it since SQL 2800);
--   * people on lifecycle_invoice_only (Sudarshan) may tick, untick, skip or date only the invoice steps.
-- The Admin-only steps (rates set, Zoho push, agent SOA: guard_money_step_admin) are unchanged. Undo: 2804_undo.sql.
create table if not exists public.lifecycle_invoice_only (user_id uuid primary key references public.profiles(id) on delete cascade, note text);
alter table public.lifecycle_invoice_only enable row level security;
revoke all on public.lifecycle_invoice_only from anon, authenticated;
insert into public.lifecycle_invoice_only values ('be7d3715-3883-4584-82d2-323e96d64cc8', 'Sudarshan Birwedkar') on conflict do nothing;

create or replace function public.guard_step_owner() returns trigger
 language plpgsql security definer set search_path = public as $$
declare v_ten uuid; v_inv boolean;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if tg_table_name = 'ff_lifecycle_ticks' then
    v_ten := coalesce(new.tenant_id, old.tenant_id);
    select s.invoicing into v_inv from public.lifecycle_steps s where s.id = coalesce(new.step_id, old.step_id);
  else
    v_ten := coalesce(new.tenant_id, old.tenant_id);
    v_inv := public.is_invoice_step_code(coalesce(new.step_code, old.step_code));
  end if;
  if not public.ff_rules_tenant(v_ten) or coalesce(public.auth_role(), '') = 'admin' then return coalesce(new, old); end if;
  if coalesce(v_inv, false) and not public.can('rb.lifecycle.invoice_steps.use') then
    raise exception 'Invoice steps are ticked by Accounts. Ask Sudarshan or an Admin.' using errcode = '42501';
  end if;
  if not coalesce(v_inv, false) and exists (select 1 from public.lifecycle_invoice_only o where o.user_id = auth.uid()) then
    raise exception 'You tick the invoice steps only. Operations ticks this step.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists a2_guard_step_owner on public.ff_lifecycle_ticks;
create trigger a2_guard_step_owner before insert or update or delete on public.ff_lifecycle_ticks for each row execute function public.guard_step_owner();
drop trigger if exists a2_guard_step_owner on public.ff_step_dates;
create trigger a2_guard_step_owner before insert or update or delete on public.ff_step_dates for each row execute function public.guard_step_owner();
