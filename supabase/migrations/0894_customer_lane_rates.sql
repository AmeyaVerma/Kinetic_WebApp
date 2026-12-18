-- 0894 (Siddharth 124): a customer's contracted lane rates, kept in the database with port, container size and line.
-- File only: NOT applied. No begin/commit inside, so the rolled-back proof can wrap it.
-- Before this, "Add lane rate" kept the rate only in the browser (customer_accounts has no column for it), with free-text
-- origin/destination and one USD figure. A sell rate is money: Admin only, per company, by RLS. Staff never read it.
-- Until this runs, the Commercial terms tab shows the lane-rate box with a note that it saves once this file is applied.

create table if not exists public.customer_lane_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  party_id uuid not null references public.parties(id) on delete cascade,
  origin text not null,
  destination text not null,
  container_type text not null,
  line_name text,
  currency text not null default 'USD' check (currency in ('USD', 'INR')),
  rate numeric(14,2) not null check (rate > 0),
  valid_until date,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists customer_lane_rates_party on public.customer_lane_rates (tenant_id, party_id);
alter table public.customer_lane_rates enable row level security;
drop policy if exists customer_lane_rates_admin on public.customer_lane_rates;
create policy customer_lane_rates_admin on public.customer_lane_rates for all to authenticated
  using (public.is_company_admin(tenant_id) and tenant_id = (select public.auth_tenant_id()))
  with check (public.is_company_admin(tenant_id) and tenant_id = (select public.auth_tenant_id()));
revoke all on public.customer_lane_rates from anon;
grant select, insert, update, delete on public.customer_lane_rates to authenticated;
