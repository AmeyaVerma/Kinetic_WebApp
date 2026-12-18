-- 0632_t5_soa_option_b
-- SOA option B (confirmed 11 Dec): months move Draft -> Matched -> Approved -> Sent -> Settled.
-- AGENT months reuse soa_months (Draft, Finalised = Approved, Completed = Settled); the only new facts are "Sent": who and when.
-- CUSTOMER months have no table yet: soa_customer_months keeps the step for a customer and month; the figures come from invoices and invoice_receipts.
-- Admin only everywhere, cut by RLS and by the functions below. Additive; rollback = drop the two columns, the table and the functions.

alter table public.soa_months add column if not exists sent_at timestamptz;
alter table public.soa_months add column if not exists sent_by text;
alter table public.soa_months add column if not exists sent_note text;

create table if not exists public.soa_customer_months (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  party_id uuid not null references public.parties(id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  status text not null default 'Draft' check (status in ('Draft', 'Matched', 'Approved', 'Sent', 'Settled')),
  currency text not null default 'INR',
  matched_by text, matched_at timestamptz,
  approved_by text, approved_at timestamptz,
  sent_by text, sent_at timestamptz, sent_note text,
  settled_by text, settled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, party_id, month, currency)
);
alter table public.soa_customer_months enable row level security;
drop policy if exists "soa customer admin all" on public.soa_customer_months;
create policy "soa customer admin all" on public.soa_customer_months for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');

-- Mark an approved agent month as sent (Admin only; only after Finalised).
create or replace function public.soa_mark_sent(p_month uuid, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare m public.soa_months;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can mark a statement as sent.' using errcode = 'insufficient_privilege'; end if;
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That statement does not exist.' using errcode = 'no_data_found'; end if;
  if m.status not in ('Finalised', 'Completed') then raise exception 'Approve the statement first, then mark it as sent.' using errcode = 'restrict_violation'; end if;
  update public.soa_months set sent_at = now(), sent_by = (select name from public.profiles where id = auth.uid()), sent_note = nullif(trim(coalesce(p_note, '')), '') where id = p_month;
end $$;
revoke all on function public.soa_mark_sent(uuid, text) from public;
grant execute on function public.soa_mark_sent(uuid, text) to authenticated;

-- Move a customer month one step (Admin only). Steps go in order; Settled can be set from Sent only.
create or replace function public.soa_customer_step(p_party uuid, p_month date, p_currency text, p_to text, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare cur text; me text; order_ text[] := array['Draft', 'Matched', 'Approved', 'Sent', 'Settled'];
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change a statement.' using errcode = 'insufficient_privilege'; end if;
  if p_to <> all (order_) then raise exception 'Unknown step.' using errcode = 'check_violation'; end if;
  select name into me from public.profiles where id = auth.uid();
  insert into public.soa_customer_months (party_id, month, currency) values (p_party, date_trunc('month', p_month)::date, coalesce(p_currency, 'INR'))
    on conflict (tenant_id, party_id, month, currency) do nothing;
  select status into cur from public.soa_customer_months where tenant_id = public.auth_tenant_id() and party_id = p_party and month = date_trunc('month', p_month)::date and currency = coalesce(p_currency, 'INR');
  if array_position(order_, p_to) <> array_position(order_, cur) + 1 and p_to <> 'Draft' then raise exception 'A statement moves one step at a time (now %).', cur using errcode = 'restrict_violation'; end if;
  update public.soa_customer_months set status = p_to,
    matched_by = case when p_to = 'Matched' then me else matched_by end, matched_at = case when p_to = 'Matched' then now() else matched_at end,
    approved_by = case when p_to = 'Approved' then me else approved_by end, approved_at = case when p_to = 'Approved' then now() else approved_at end,
    sent_by = case when p_to = 'Sent' then me else sent_by end, sent_at = case when p_to = 'Sent' then now() else sent_at end, sent_note = case when p_to = 'Sent' then nullif(trim(coalesce(p_note, '')), '') else sent_note end,
    settled_by = case when p_to = 'Settled' then me else settled_by end, settled_at = case when p_to = 'Settled' then now() else settled_at end
  where tenant_id = public.auth_tenant_id() and party_id = p_party and month = date_trunc('month', p_month)::date and currency = coalesce(p_currency, 'INR');
end $$;
revoke all on function public.soa_customer_step(uuid, date, text, text, text) from public;
grant execute on function public.soa_customer_step(uuid, date, text, text, text) to authenticated;
