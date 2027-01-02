-- 0218: F3b Rates for Admin only (brief RKS_F3_BOOKING_CHANGES, K4). NOT APPLIED: waits for Ameya's yes.
--  * Buy and Rebate to agent live in their own table with Admin-only RLS (a staff call returns no rows and cannot write).
--  * Every Admin change of Sell, Buy or Rebate is written with old and new values to an Admin-only audit table (not the shared audit_log, so staff History never shows it).
--  * Sell stays in ff_rate_lines (it prefills invoices; the booking wizard still saves it). The Costing tab is removed in the app; its data (costing_reviews, vendor bills) is untouched.

create table if not exists public.ff_rate_costs (
  rate_line_id uuid primary key references public.ff_rate_lines(id) on delete cascade,
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  buy_rate numeric not null default 0 check (buy_rate >= 0),
  rebate_rate numeric not null default 0 check (rebate_rate >= 0),
  updated_at timestamptz not null default now()
);
alter table public.ff_rate_costs enable row level security;
drop policy if exists "admin only rate costs" on public.ff_rate_costs;
create policy "admin only rate costs" on public.ff_rate_costs for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin')
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');

create table if not exists public.ff_rate_audit (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  rate_line_id uuid,
  ff_shipment_id uuid,
  field text not null,
  old_value numeric,
  new_value numeric,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
alter table public.ff_rate_audit enable row level security;
drop policy if exists "admin only rate audit" on public.ff_rate_audit;
create policy "admin only rate audit" on public.ff_rate_audit for select using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');
-- no insert/update/delete rule: rows are written by the triggers below only

create or replace function public.audit_rate_costs() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid;
begin
  select ff_shipment_id into v_ff from public.ff_rate_lines where id = new.rate_line_id;
  if tg_op = 'INSERT' or new.buy_rate is distinct from old.buy_rate then
    insert into public.ff_rate_audit (tenant_id, rate_line_id, ff_shipment_id, field, old_value, new_value) values (new.tenant_id, new.rate_line_id, v_ff, 'Buy', case when tg_op = 'UPDATE' then old.buy_rate end, new.buy_rate);
  end if;
  if tg_op = 'INSERT' or new.rebate_rate is distinct from old.rebate_rate then
    insert into public.ff_rate_audit (tenant_id, rate_line_id, ff_shipment_id, field, old_value, new_value) values (new.tenant_id, new.rate_line_id, v_ff, 'Rebate to agent', case when tg_op = 'UPDATE' then old.rebate_rate end, new.rebate_rate);
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists aa_audit_rate_costs on public.ff_rate_costs;
create trigger aa_audit_rate_costs before insert or update on public.ff_rate_costs for each row execute function public.audit_rate_costs();

create or replace function public.audit_rate_sell() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.sell_rate is distinct from old.sell_rate then
    insert into public.ff_rate_audit (tenant_id, rate_line_id, ff_shipment_id, field, old_value, new_value) values (new.tenant_id, new.id, new.ff_shipment_id, 'Sell', old.sell_rate, new.sell_rate);
  end if;
  return new;
end $$;
drop trigger if exists aa_audit_rate_sell on public.ff_rate_lines;
create trigger aa_audit_rate_sell after update on public.ff_rate_lines for each row execute function public.audit_rate_sell();
