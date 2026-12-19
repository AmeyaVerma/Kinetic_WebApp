-- SQL 1980 (RKS staff Finance) on a bare local Postgres with stand-ins for Supabase.   bash tests/finance/staff-db.sh
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create table public.tenants (id uuid primary key);
create table public.profiles (id uuid primary key, status text default 'Active');
create table public.ff_shipments (id uuid primary key default gen_random_uuid(), tenant_id uuid, ref text);
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid, type text default 'AR', doc_kind text, status text, zoho_status text,
  deleted_at timestamptz, is_test boolean default false, cancelled_at timestamptz, erp_ref text, invoice_no text, party_name text, invoice_date date, due_date date,
  currency text default 'INR', subtotal numeric, tax_total numeric, grand_total numeric, total_inr numeric, fx_rate_used numeric, fx_rate numeric,
  ff_shipment_id uuid, zoho_invoice_id text, against_invoice_id uuid, locked_at timestamptz default now());
create table public.invoice_receipts (id uuid primary key default gen_random_uuid(), tenant_id uuid, invoice_id uuid, received_on date, amount numeric, currency text,
  mode text, reference text, tds_amount numeric default 0, is_test boolean default false, voided_at timestamptz, created_at timestamptz default now());
create table public.access_catalogue (key text primary key, company text, page text, label text, kind text, requires text, sort int);
create table public.access_items (key text, company_id uuid, label text, page text, kind text, admin_only boolean, money boolean, needs text, sort int, primary key (company_id, key));
create table public.access_grants (tenant_id uuid, user_id uuid, key text, granted_by text);
create table public.zoho_connections (tenant_id uuid primary key, connected boolean);
create table public.zoho_bank_accounts (tenant_id uuid, account_id text, name text, account_type text, currency text, balance numeric, is_active boolean default true);
create table public.zoho_bank_txns (tenant_id uuid, txn_id text, account_id text, date date, amount numeric, direction text, status text, description text,
  payee text, reference text, currency text, first_seen_at timestamptz default now(), removed_at timestamptz);
create table public.zoho_bank_feed_state (tenant_id uuid primary key, last_viewed_at timestamptz, last_ok_at timestamptz, last_error text, last_error_at timestamptz, fail_count int);
create table public.zoho_bank_feed_runs (tenant_id uuid, started_at timestamptz, finished_at timestamptz);
create or replace function public.zoho_bank_feed_tenant_on(p uuid) returns boolean language sql stable as $$ select p = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid $$;
create or replace function public.zoho_bank_cfg(k text, d text) returns text language sql stable as $$ select d $$;
create or replace function public.zoho_bank_calls_today(p uuid) returns int language sql stable as $$ select 3 $$;
create table if not exists public.zoho_books_docs (
  tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('invoice', 'bill')),
  zoho_id text not null,
  number text not null default '',
  reference text not null default '',
  party_name text not null default '',
  zoho_contact_id text not null default '',
  doc_date date,
  due_date date,
  status text not null default '',
  currency text not null default 'INR',
  exchange_rate numeric not null default 1,
  total numeric not null default 0,
  balance numeric not null default 0,
  sub_total numeric,                 -- before tax, in the document's currency (from the detail read)
  tax_total numeric,
  match_text text not null default '', -- notes, custom fields, line names and descriptions (from the detail read), for matching
  last_modified text not null default '',
  detail_modified text,              -- last_modified of the detail that was read; differs from last_modified = read it again
  ff_shipment_id uuid references public.ff_shipments(id) on delete set null,
  match_on text,                     -- ERP, Booking no., BL, Line booking no., Container, Picked
  match_state text not null default 'none' check (match_state in ('auto', 'suggested', 'ambiguous', 'none', 'picked', 'not_booking')),
  candidates uuid[] not null default '{}',
  picked_by text, picked_at timestamptz,
  first_seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (tenant_id, kind, zoho_id)
);
create or replace function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.tenant', true), '')::uuid $$;
create or replace function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), '') = 'yes' $$;
create or replace function public.is_company_admin(p uuid) returns boolean language sql stable as $$ select public.is_admin() $$;
create or replace function public.is_rks_tenant(p uuid) returns boolean language sql stable as $$ select p = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid $$;
create or replace function public.profit_key(p_key text) returns boolean language sql immutable as $$
  select p_key is not null and (
    exists (select 1 from unnest(array['rep.gp', 'rep.profit', 'rb.rates.profit', 'rb.rates.agent', 'rb.costing', 'agents.money_totals',
      'fin.home', 'fin.overview', 'fin.booking_profit', 'fin.agents', 'fin.drill', 'fin.sales',
      'fin.rep.agent_scorecard', 'fin.rep.customer_profit', 'fin.rep.fx_gain_loss', 'fin.rep.gp_per_teu',
      'fin.rep.margin_alerts', 'fin.rep.leakage', 'cfs.margin']) p where p_key = p or p_key like p || '.%')
    or p_key like 'soa.%' or p_key ~* '(^|[._])(profit|profits|margin|margins|rebate|rebates|gp|pnl|loss)([._]|$)') $$;
create or replace function public.can(k text) returns boolean language sql stable as $$
  select public.is_admin() or (not public.profit_key(k) and exists (select 1 from public.access_grants g where g.tenant_id = public.auth_tenant_id() and g.user_id = auth.uid() and g.key = k)) $$;
create or replace function public.fin_gate(p_keys text[]) returns void language plpgsql stable as $$
begin
  if auth.uid() is not null and (public.is_admin() or exists (select 1 from unnest(p_keys) k where public.can(k))) then return; end if;
  raise exception 'You do not have access to this part of Finance.' using errcode = 'insufficient_privilege';
end $$;
create or replace function public._note_adjust(p_inv uuid) returns numeric language sql stable as $$
  select coalesce(sum(case n.doc_kind when 'Debit Note' then coalesce(n.grand_total, 0) else -coalesce(n.grand_total, 0) end), 0)
    from public.invoices n where n.against_invoice_id = p_inv and n.doc_kind in ('Credit Note', 'Debit Note') and n.deleted_at is null $$;
create or replace function public.zoho_books_can_view() returns boolean language sql stable as $$
  select public.is_admin() or auth.uid() = 'be7d3715-3883-4584-82d2-323e96d64cc8'::uuid $$;
create or replace function public._zoho_books_counts(d public.zoho_books_docs) returns boolean language sql immutable as $$
  select d.removed_at is null and d.match_state in ('auto', 'picked') and d.ff_shipment_id is not null and d.status not in ('void', 'draft') $$;

\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set kin '''346b813c-572d-487a-ba55-e800f04753fd'''
\set sud '''be7d3715-3883-4584-82d2-323e96d64cc8'''
\set staff '''11111111-1111-1111-1111-111111111111'''
insert into public.tenants values (:rks), (:kin);
insert into public.profiles (id) values (:sud), (:staff);
insert into public.access_grants values (:rks, :sud, 'fin.receivables.view', 'x'), (:rks, :sud, 'fin.payables.view', 'x'), (:rks, :sud, 'fin.purchases.view', 'x'),
  (:rks, :staff, 'fin.receivables.view', 'x');
insert into public.ff_shipments (id, tenant_id, ref) values ('aaaaaaaa-0000-0000-0000-000000000001', :rks, 'RKSF2627000001'), ('aaaaaaaa-0000-0000-0000-000000000002', :rks, 'RKSF2627000002');
-- ERP: one invoice part paid with TDS, one paid, one credit note against the first, one cancelled, one test, one Kinetic
insert into public.invoices (id, tenant_id, doc_kind, status, erp_ref, party_name, invoice_date, due_date, subtotal, tax_total, grand_total, total_inr, ff_shipment_id, zoho_invoice_id) values
  ('bbbbbbbb-0000-0000-0000-000000000001', :rks, 'Tax Invoice', 'Issued', 'RKS2627001', 'NITCO', '2026-11-01', '2026-11-15', 100000, 18000, 118000, 118000, 'aaaaaaaa-0000-0000-0000-000000000001', 'Z-ERP-1'),
  ('bbbbbbbb-0000-0000-0000-000000000002', :rks, 'Tax Invoice', 'Paid', 'RKS2627002', 'ACME', '2026-12-01', '2027-01-01', 50000, 9000, 59000, 59000, 'aaaaaaaa-0000-0000-0000-000000000002', null),
  ('bbbbbbbb-0000-0000-0000-000000000003', :rks, 'Credit Note', 'Issued', 'RKSCN001', 'NITCO', '2026-11-10', null, 10000, 1800, 11800, 11800, 'aaaaaaaa-0000-0000-0000-000000000001', null),
  ('bbbbbbbb-0000-0000-0000-000000000004', :rks, 'Tax Invoice', 'Cancelled', 'RKS2627003', 'ACME', '2026-12-02', null, 1, 0, 1, 1, null, null),
  ('bbbbbbbb-0000-0000-0000-000000000005', :kin, 'Tax Invoice', 'Issued', 'KIN001', 'Other', '2026-12-02', '2026-12-05', 1, 0, 999, 999, null, null);
update public.invoices set against_invoice_id = 'bbbbbbbb-0000-0000-0000-000000000001' where id = 'bbbbbbbb-0000-0000-0000-000000000003';
insert into public.invoices (tenant_id, doc_kind, status, erp_ref, party_name, invoice_date, grand_total, is_test) values (:rks, 'Tax Invoice', 'Issued', 'TEST1', 'T', '2026-12-03', 5, true);
insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, tds_amount, currency, mode, reference) values
  (:rks, 'bbbbbbbb-0000-0000-0000-000000000001', '2026-11-20', 50000, 2000, 'INR', 'NEFT', 'UTR1'),
  (:rks, 'bbbbbbbb-0000-0000-0000-000000000002', '2026-12-05', 59000, 0, 'INR', 'NEFT', 'UTR2');
insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, voided_at) values (:rks, 'bbbbbbbb-0000-0000-0000-000000000001', '2026-11-21', 9999, now());
-- Zoho: Z-ERP-1 is the ERP invoice pushed (must not repeat), a Zoho-only USD invoice matched to booking 2, a draft, bills
insert into public.zoho_books_docs (tenant_id, kind, zoho_id, number, reference, party_name, doc_date, due_date, status, currency, exchange_rate, total, balance, ff_shipment_id, match_state) values
  (:rks, 'invoice', 'Z-ERP-1', 'INV-1', '', 'NITCO', '2026-11-01', '2026-11-15', 'overdue', 'INR', 1, 118000, 66000, 'aaaaaaaa-0000-0000-0000-000000000001', 'auto'),
  (:rks, 'invoice', 'Z-2', 'INV-2', 'RKSF2627000002', 'GLOBAL', '2026-12-10', '2026-12-25', 'sent', 'USD', 85, 1000, 1000, 'aaaaaaaa-0000-0000-0000-000000000002', 'auto'),
  (:rks, 'invoice', 'Z-3', 'INV-3', '', 'DRAFTCO', '2026-12-11', null, 'draft', 'INR', 1, 777, 777, null, 'none'),
  (:rks, 'bill', 'B-1', 'BILL-1', 'RKSF2627000001', 'MSC', '2026-11-05', '2026-11-20', 'overdue', 'INR', 1, 80000, 80000, 'aaaaaaaa-0000-0000-0000-000000000001', 'auto'),
  (:rks, 'bill', 'B-2', 'BILL-2', 'HBL9', 'CFS', '2026-12-06', '2026-12-30', 'paid', 'INR', 1, 20000, 0, null, 'none'),
  (:kin, 'bill', 'B-K', 'BILL-K', '', 'X', '2026-12-06', null, 'open', 'INR', 1, 5, 5, null, 'none');
insert into public.zoho_bank_accounts values (:rks, 'A1', 'HDFC current', 'bank', 'INR', 5000000, true);
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency) values
  (:rks, 'T1', 'A1', current_date - 2, 59000, 'in', 'categorized', 'ACME payment', 'ACME', 'UTR2', 'INR'),
  (:kin, 'TK', 'A9', current_date - 2, 1, 'in', 'categorized', 'k', '', '', 'INR');

\i supabase/migrations/1980_rks_staff_finance.sql
\i supabase/migrations/1980_rks_staff_finance.sql

create temp table r(n serial, what text, ok boolean, got text);
grant all on r to public; grant all on sequence r_n_seq to public;
grant select on all tables in schema public to authenticated;
revoke select on public.zoho_bank_accounts, public.zoho_bank_txns from authenticated;
create or replace function pg_temp.as_user(u text, adm text, ten text) returns void language plpgsql as $$
begin perform set_config('t.uid', u, false); perform set_config('t.admin', adm, false); perform set_config('t.tenant', ten, false); end $$;

-- boxes
insert into r(what, ok, got) select 'boxes in catalogue and items, not profit keys', count(*) = 3 and bool_and(not public.profit_key(c.key)) and (select count(*) from public.access_items where key like 'fin.sales_register.%' or key = 'fin.bank.view') = 3, string_agg(c.key, ',') from public.access_catalogue c;
insert into r(what, ok, got) select 'only Sudarshan got the new boxes (twice applied, no repeats)', count(*) = 2 and bool_and(user_id = :sud), count(*)::text from public.access_grants where key in ('fin.sales_register.view', 'fin.bank.view');

set role authenticated;
-- Sudarshan
select pg_temp.as_user(:sud, 'no', :rks);
insert into r(what, ok, got) select 'sales register: ERP invoices and notes plus the Zoho-only invoice, no draft, no cancelled, no test, no Kinetic, no repeat of the pushed one',
  count(*) = 4 and string_agg(number, ',' order by number) = 'INV-2,RKS2627001,RKS2627002,RKSCN001', string_agg(number, ',' order by number) from public.fin_staff_ar('period', '2026-11-01', '2026-12-31');
insert into r(what, ok, got) select 'credit note is negative', total = -11800, total::text from public.fin_staff_ar('period', '2026-11-01', '2026-12-31') where number = 'RKSCN001';
insert into r(what, ok, got) select 'USD Zoho invoice in INR at its rate', total_inr = 85000, total_inr::text from public.fin_staff_ar('period', '2026-11-01', '2026-12-31') where number = 'INV-2';
insert into r(what, ok, got) select 'Sudarshan sees the matched booking on a Zoho invoice', booking_ref = 'RKSF2627000002', coalesce(booking_ref, 'null') from public.fin_staff_ar('period', '2026-11-01', '2026-12-31') where number = 'INV-2';
insert into r(what, ok, got) select 'open: part-paid invoice net of credit note, cash and TDS', count(*) = 2 and sum(balance) filter (where number = 'RKS2627001') = 54200 and max(status) filter (where number = 'RKS2627001') = 'Part paid',
  string_agg(number || '=' || balance || ' ' || status, ', ') from public.fin_staff_ar('open', '2000-01-01', '2100-01-01');
insert into r(what, ok, got) select 'purchase register: RKS bills only, reference and booking shown to Sudarshan', count(*) = 2 and max(booking_ref) = 'RKSF2627000001' and max(reference) = 'RKSF2627000001',
  string_agg(number, ',') from public.fin_staff_ap('period', '2026-11-01', '2026-12-31');
insert into r(what, ok, got) select 'payables open: unpaid bill only', count(*) = 1 and max(status) = 'Overdue', string_agg(number || ' ' || status, ',') from public.fin_staff_ap('open', '2000-01-01', '2100-01-01');
insert into r(what, ok, got) select 'payments received: voided left out, days to collect', count(*) = 2 and min(days_to_collect) = 4, string_agg(invoice_no || ' ' || days_to_collect, ',') from public.fin_staff_receipts('2026-11-01', '2026-12-31');
insert into r(what, ok, got) select 'bank lines for Sudarshan, RKS only', count(*) = 1 and max(account_name) = 'HDFC current', count(*)::text from public.zoho_bank_lines_staff(current_date - 30, current_date);
insert into r(what, ok, got) select 'bank status opens for Sudarshan', (public.zoho_bank_feed_status() ->> 'set_up')::boolean, null;
select public.zoho_bank_feed_seen();

-- another staff member with only the Receivables box
select pg_temp.as_user(:staff, 'no', :rks);
do $$ begin perform * from public.fin_staff_ar('period', '2026-11-01', '2026-12-31'); insert into r(what, ok) values ('other staff refused the sales register', false);
exception when insufficient_privilege then insert into r(what, ok) values ('other staff refused the sales register', true); end $$;
do $$ begin perform * from public.zoho_bank_lines_staff(current_date - 30, current_date); insert into r(what, ok) values ('other staff refused bank lines', false);
exception when insufficient_privilege then insert into r(what, ok) values ('other staff refused bank lines', true); end $$;
do $$ begin perform public.zoho_bank_feed_status(); insert into r(what, ok) values ('other staff refused bank status', false);
exception when others then insert into r(what, ok) values ('other staff refused bank status', true); end $$;
do $$ begin perform * from public.fin_staff_ap('open', '2000-01-01', '2100-01-01'); insert into r(what, ok) values ('other staff refused payables', false);
exception when insufficient_privilege then insert into r(what, ok) values ('other staff refused payables', true); end $$;
insert into r(what, ok, got) select 'other staff with Receivables: open list, but no Zoho booking', count(*) = 2 and bool_and(src = 'erp' or booking_ref is null), string_agg(number || ':' || coalesce(booking_ref, '-'), ',') from public.fin_staff_ar('open', '2000-01-01', '2100-01-01');
do $$ begin perform 1 from public.zoho_bank_accounts; insert into r(what, ok) values ('staff cannot read the balances table', false);
exception when insufficient_privilege then insert into r(what, ok) values ('staff cannot read the balances table', true); end $$;

-- Kinetic Admin: RKS only
select pg_temp.as_user(:sud, 'yes', :kin);
do $$ begin perform * from public.fin_staff_ar('period', '2026-01-01', '2026-12-31'); insert into r(what, ok) values ('Kinetic is refused (RKS only)', false);
exception when insufficient_privilege then insert into r(what, ok) values ('Kinetic is refused (RKS only)', true); end $$;
-- RKS Admin
select pg_temp.as_user('22222222-2222-2222-2222-222222222222', 'yes', :rks);
insert into r(what, ok, got) select 'Admin reads the purchase register', count(*) = 2, count(*)::text from public.fin_staff_ap('period', '2026-11-01', '2026-12-31');
reset role;

insert into r(what, ok, got) select 'anon cannot call', not has_function_privilege('anon', 'public.fin_staff_ar(text,date,date)', 'execute') and not has_function_privilege('anon', 'public.zoho_bank_lines_staff(date,date)', 'execute'), null;

\i supabase/migrations/1980_undo.sql
insert into r(what, ok, got) select 'undo removes the functions and boxes', not exists (select 1 from pg_proc where proname in ('fin_staff_ar', 'fin_staff_ap', 'fin_staff_receipts', 'zoho_bank_lines_staff'))
  and not exists (select 1 from public.access_grants where key in ('fin.sales_register.view', 'fin.bank.view')) and pg_get_functiondef('public.zoho_bank_feed_status'::regproc) not like '%fin.bank.view%', null;

select n, case when ok then 'PASS' else 'FAIL' end, what, got from r order by n;
select case when bool_and(ok) then 'staff-finance-db ok' else 'FAILED' end from r;
