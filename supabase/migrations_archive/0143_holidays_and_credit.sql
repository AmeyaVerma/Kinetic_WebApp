-- Round 2 part B, second batch.
--   REQ-055  the holiday calendar is a table (it was a hard-coded 2026 demo list)
--   REQ-048  credit limit and credit used for a customer, for the booking form

create table if not exists public.holidays (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  holiday_date date not null,
  name         text not null check (length(trim(name)) > 0),
  created_at   timestamptz not null default now(),
  unique (tenant_id, holiday_date)
);
alter table public.holidays enable row level security;
drop policy if exists "read holidays" on public.holidays;
create policy "read holidays" on public.holidays for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_staff());
drop policy if exists "write holidays" on public.holidays;
create policy "write holidays" on public.holidays for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.can_write_hr())
  with check (tenant_id = public.auth_tenant_id() and public.can_write_hr());

-- Credit limit (from the customer account) and what is unpaid (invoice records not paid or cancelled).
create or replace function public.customer_credit(p_party uuid)
returns table (credit_limit numeric, credit_currency text, cash_in_advance boolean, used_inr numeric)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not (public.is_staff()) then return; end if;
  return query
    select ca.credit_limit, ca.credit_currency, coalesce(ca.cash_in_advance_only, false),
           coalesce((select sum(i.total_inr) from public.invoices i
                      where i.party_id = p_party and i.tenant_id = public.auth_tenant_id()
                        and i.paid_at is null and coalesce(i.status, '') <> 'Cancelled' and not i.is_test), 0)
      from public.customer_accounts ca
     where ca.party_id = p_party and ca.tenant_id = public.auth_tenant_id()
     limit 1;
end $$;
revoke all on function public.customer_credit(uuid) from public, anon;
grant execute on function public.customer_credit(uuid) to authenticated;
