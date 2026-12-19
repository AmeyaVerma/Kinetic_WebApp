-- SQL 2010 (bank matching) on a bare local Postgres with stand-ins for Supabase.   bash tests/finance/bank-match-db.sh
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create extension if not exists pgcrypto;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
create table public.tenants (id uuid primary key);
create table public.profiles (id uuid primary key, name text, status text default 'Active');
create or replace function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.tenant', true), '')::uuid $$;
create or replace function public.auth_role() returns text language sql stable as $$ select nullif(current_setting('t.role', true), '') $$;
create or replace function public.is_admin() returns boolean language sql stable as $$ select public.auth_role() = 'admin' $$;
create or replace function public.acc_gate(k text, legacy boolean) returns boolean language sql stable as $$
  select case when k = 'fin.bank.view' then coalesce(current_setting('t.bank', true), '') = 'on'
              when k = 'acc.receipts.use' then public.auth_role() in ('admin', 'finance')
              when k = 'acc.receipts.void.use' then public.auth_role() = 'admin' else coalesce(legacy, false) end $$;
create or replace function public.can(k text) returns boolean language sql stable as $$ select public.acc_gate(k, false) $$;
create table public.ff_shipments (id uuid primary key default gen_random_uuid(), tenant_id uuid, ref text, hbl_no text, mbl_no text, deleted_at timestamptz);
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid, type text default 'AR', doc_kind text, status text,
  deleted_at timestamptz, is_test boolean default false, cancelled_at timestamptz, erp_ref text, invoice_no text, proforma_no text, zoho_invoice_number text,
  party_name text, invoice_date date, currency text default 'INR', subtotal numeric, grand_total numeric, total_inr numeric, ff_shipment_id uuid, booking_id uuid, made_in_erp boolean default true);
create or replace function public._tds_letter_pending(t uuid, f uuid, b uuid) returns boolean language sql stable as $$ select false $$;
create table public.invoice_receipts (id uuid primary key default gen_random_uuid(), tenant_id uuid, invoice_id uuid, received_on date, amount numeric, currency text,
  mode text, reference text, tds_amount numeric default 0, proof_path text, proof_name text, note text, voided_at timestamptz, voided_by_name text, void_reason text,
  created_at timestamptz default now());
create table public.vendor_bills (id uuid primary key default gen_random_uuid(), tenant_id uuid, ff_shipment_id uuid, vendor_name text, bill_no text, vendor_invoice_no text,
  bill_date date, amount numeric, amount_inr numeric, currency text default 'INR', status text, tds_amount numeric);
create table public.zoho_books_docs (tenant_id uuid, kind text, zoho_id text, number text default '', party_name text default '', doc_date date, status text default 'open',
  currency text default 'INR', exchange_rate numeric default 1, total numeric default 0, sub_total numeric, ff_shipment_id uuid, match_on text, removed_at timestamptz,
  primary key (tenant_id, kind, zoho_id));
create table public.zoho_bank_txns (tenant_id uuid not null references public.tenants(id), txn_id text not null, account_id text default 'A1', date date not null,
  amount numeric not null, direction text not null, status text default '', description text not null default '', payee text not null default '', reference text not null default '',
  currency text not null default 'INR', removed_at timestamptz, primary key (tenant_id, txn_id));
create or replace function public._invoice_balance(p uuid) returns numeric language sql stable as $$
  select round(coalesce(i.grand_total, i.total_inr, 0) - coalesce((select sum(r.amount + r.tds_amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null), 0), 2)
    from public.invoices i where i.id = p $$;
-- record_receipt / void_receipt: the parts 2010 relies on (the box, the balance, the voiding)
create or replace function public.record_receipt(p_invoice uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_tds numeric, p_tds_cert text,
  p_proof_path text, p_proof_name text, p_note text) returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.invoices; v_id uuid;
begin
  if not public.acc_gate('acc.receipts.use', false) then raise exception 'Only Finance and Admin record receipts.'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if i.doc_kind <> 'Proforma' and p_on < i.invoice_date then raise exception 'The receipt date cannot be before the invoice date.'; end if;
  if coalesce(trim(p_reference), '') = '' then raise exception 'Enter the payment reference.'; end if;
  if p_amount + p_tds > public._invoice_balance(i.id) + 0.005 then raise exception 'That is more than the balance due.'; end if;
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, tds_amount, proof_path, proof_name, note)
  values (i.tenant_id, i.id, p_on, p_amount, i.currency, p_mode, p_reference, p_tds, p_proof_path, p_proof_name, p_note) returning id into v_id;
  return jsonb_build_object('receipt', v_id, 'balance', public._invoice_balance(i.id));
end $$;
create or replace function public.void_receipt(p_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.acc_gate('acc.receipts.void.use', false) then raise exception 'Only an Admin can void a receipt.'; end if;
  update public.invoice_receipts set voided_at = now(), voided_by_name = 'Admin', void_reason = p_reason where id = p_id and tenant_id = public.auth_tenant_id() and voided_at is null;
  return '{}'::jsonb;
end $$;

\i supabase/migrations/2010_bank_matching.sql

-- data ------------------------------------------------------------------------------------------------------------------------
insert into public.tenants values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into public.profiles (id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Ameya'), ('aaaaaaaa-0000-0000-0000-000000000002', 'Staff');
insert into public.ff_shipments (id, tenant_id, ref, hbl_no) values
  ('5a000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'RKSF2627000018', 'HBLX900123'),
  ('5a000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'RKSF2627000019', null),
  ('5a000000-0000-0000-0000-000000000009', '22222222-2222-2222-2222-222222222222', 'OTHER0001', null);
insert into public.invoices (id, tenant_id, doc_kind, status, erp_ref, party_name, invoice_date, subtotal, grand_total, ff_shipment_id) values
  ('1a000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Proforma', 'Approved', 'RKS/PF/2627/010', 'NITCO LIMITED', current_date - 5, 100000, 118000, '5a000000-0000-0000-0000-000000000001'),
  ('1a000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Tax Invoice', 'Approved', 'RKS2627077', 'ACME TRADERS', current_date - 3, 42373, 50000, '5a000000-0000-0000-0000-000000000002'),
  ('1a000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Tax Invoice', 'Approved', 'RKS2627078', 'USD BUYER', current_date - 3, 1000, 1180, null),
  ('1a000000-0000-0000-0000-000000000009', '22222222-2222-2222-2222-222222222222', 'Tax Invoice', 'Approved', 'OTH001', 'NITCO LIMITED', current_date - 3, 100000, 118000, null);
update public.invoices set currency = 'USD' where id = '1a000000-0000-0000-0000-000000000003';
insert into public.zoho_books_docs (tenant_id, kind, zoho_id, number, party_name, doc_date, total, sub_total, ff_shipment_id) values
  ('11111111-1111-1111-1111-111111111111', 'bill', 'Z1', 'MAEU-INV-5521', 'MAERSK LINE INDIA', current_date - 4, 25000, 21186.44, '5a000000-0000-0000-0000-000000000001');
insert into public.vendor_bills (id, tenant_id, ff_shipment_id, vendor_name, bill_no, bill_date, amount, amount_inr, status, tds_amount) values
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '5a000000-0000-0000-0000-000000000002', 'SPEEDY CFS', 'VB-7', current_date - 2, 10000, 10000, 'Approved', 200);
insert into public.zoho_bank_txns (tenant_id, txn_id, date, amount, direction, description, payee, reference) values
  ('11111111-1111-1111-1111-111111111111', 'L1', current_date, 118000, 'in', 'NEFT IN', 'NITCO LTD', 'S0001'),
  ('11111111-1111-1111-1111-111111111111', 'L2', current_date, 116000, 'in', 'NEFT IN', 'Someone', 'S0002'),
  ('11111111-1111-1111-1111-111111111111', 'L3', current_date, 30000, 'in', 'NEFT/RKSF2627000018/ADV', '', 'S0003'),
  ('11111111-1111-1111-1111-111111111111', 'L4', current_date, 25000, 'out', 'RTGS MAERSK', 'MAERSK LINE', 'S0004'),
  ('11111111-1111-1111-1111-111111111111', 'L5', current_date, 100000, 'in', 'IMPS', 'ACME TRADERS', 'S0005'),
  ('11111111-1111-1111-1111-111111111111', 'L6', current_date, 9800, 'out', 'NEFT SPEEDY', 'SPEEDY CFS', ''),
  ('22222222-2222-2222-2222-222222222222', 'X1', current_date, 118000, 'in', 'NEFT', 'NITCO', 'S9');

create or replace function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$
begin if c then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
create or replace function pg_temp.err(q text, want text, label text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL % (no error)', label;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if position(want in sqlerrm) = 0 then raise exception 'FAIL % (got: %)', label, sqlerrm; end if;
  raise notice 'PASS %', label;
end $$;

-- staff without the bank box ---------------------------------------------------------------------------------------------------
select set_config('t.uid', 'aaaaaaaa-0000-0000-0000-000000000002', false), set_config('t.tenant', '11111111-1111-1111-1111-111111111111', false),
       set_config('t.role', 'staff', false), set_config('t.bank', '', false);
select pg_temp.err($$select public.bank_match_state(current_date - 30)$$, 'Only people who can see the bank lines', 'staff without the box cannot read matches');
select pg_temp.ok((public.bank_lines_for_invoice('1a000000-0000-0000-0000-000000000001') ->> 'allowed') = 'false', 'Paid picker says not allowed to staff without the box');
select pg_temp.err($$select public.bank_record_receipt('L1', '1a000000-0000-0000-0000-000000000001', 118000, null, null, null, 0, null, null, null)$$, 'Only people who can see', 'staff without the box cannot match');
select pg_temp.ok(public.bank_links_for_booking('5a000000-0000-0000-0000-000000000001') is null, 'booking links hidden without the box');

-- staff with the bank box but not the receipts box: can tie to a booking, cannot record a payment ---------------------------------
select set_config('t.bank', 'on', false);
select pg_temp.err($$select public.bank_record_receipt('L1', '1a000000-0000-0000-0000-000000000001', 118000, null, null, null, 0, null, null, null)$$, 'Only Finance and Admin', 'the receipts box is still needed to record a payment');
select pg_temp.ok((select count(*) = 0 from public.bank_txn_links), 'nothing linked after the refused payment');

-- Admin ----------------------------------------------------------------------------------------------------------------------
select set_config('t.uid', 'aaaaaaaa-0000-0000-0000-000000000001', false), set_config('t.role', 'admin', false), set_config('t.bank', '', false);
do $$ declare s jsonb := public.bank_match_state(current_date - 30); begin
  perform pg_temp.ok(s -> 'L1' -> 'suggestions' -> 0 ->> 'invoice_id' = '1a000000-0000-0000-0000-000000000001', 'L1 (amount and name) suggests the NITCO proforma first');
  perform pg_temp.ok((s -> 'L1' -> 'suggestions' -> 0 ->> 'score')::int >= 60, 'L1 suggestion is Medium or High');
  perform pg_temp.ok(position('customer name' in s -> 'L1' -> 'suggestions' -> 0 ->> 'reasons') > 0, 'L1 reason names the customer');
  perform pg_temp.ok(position('less 2% TDS' in s -> 'L2' -> 'suggestions' -> 0 ->> 'reasons') > 0, 'L2 (balance less 2% TDS) suggests the proforma');
  perform pg_temp.ok(s -> 'L3' -> 'suggestions' -> 0 ->> 'invoice_id' = '1a000000-0000-0000-0000-000000000001'
                     and position('booking no.' in s -> 'L3' -> 'suggestions' -> 0 ->> 'reasons') > 0, 'L3 (booking no. in the text) suggests the proforma');
  perform pg_temp.ok((s -> 'L3' -> 'suggestions' -> 0 ->> 'amount')::numeric = 30000, 'L3 suggestion amount is the line, not the balance');
  perform pg_temp.ok(s -> 'L4' -> 'suggestions' -> 0 ->> 'bill_ref' = 'Z1' and s -> 'L4' -> 'suggestions' -> 0 ->> 'booking_ref' = 'RKSF2627000018', 'L4 money out suggests the Zoho bill on its booking');
  perform pg_temp.ok(s -> 'L6' -> 'suggestions' -> 0 ->> 'bill_ref' = 'b0000000-0000-0000-0000-000000000001', 'L6 (bill less TDS) suggests the ERP bill');
  perform pg_temp.ok(not (s ? 'X1'), 'another company''s line is not shown');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(s -> 'L1' -> 'suggestions') g where g ->> 'invoice_id' in ('1a000000-0000-0000-0000-000000000003', '1a000000-0000-0000-0000-000000000009')),
                     'a USD invoice and another company''s invoice are never suggested');
end $$;
select pg_temp.ok((select count(*) = 0 from public.invoice_receipts), 'suggestions record nothing');

-- approve L1 -> proforma
do $$ declare r jsonb := public.bank_record_receipt('L1', '1a000000-0000-0000-0000-000000000001', 118000, null, null, null, 0, null, null, null); begin
  perform pg_temp.ok((r ->> 'left')::numeric = 0, 'L1 fully used');
  perform pg_temp.ok((select reference = 'S0001' and received_on = current_date and mode = 'Bank transfer' from public.invoice_receipts where id = (r ->> 'receipt')::uuid), 'payment has the bank reference as UTR and the bank date');
  perform pg_temp.ok((select booking_id = '5a000000-0000-0000-0000-000000000001' and doc_no = 'RKS/PF/2627/010' from public.bank_txn_links where id = (r ->> 'link')::uuid), 'link carries the booking and invoice no.');
end $$;
select pg_temp.ok(public._invoice_balance('1a000000-0000-0000-0000-000000000001') = 0, 'proforma balance is now 0');
select pg_temp.ok(public._rks_pay_missing('1a000000-0000-0000-0000-000000000001') = '{}', 'a payment matched to the bank needs no payment advice file (gate clear)');
insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, reference) values ('11111111-1111-1111-1111-111111111111', '1a000000-0000-0000-0000-000000000003', current_date, 10, 'U1');
select pg_temp.ok('Payment advice pending' = any (public._rks_pay_missing('1a000000-0000-0000-0000-000000000003')), 'a payment typed by hand with no file still needs its advice');
select pg_temp.err($$select public.bank_link_booking('L1', '5a000000-0000-0000-0000-000000000001', 1, null, null, null)$$, 'Only 0.00 of this bank line', 'a used line cannot be used again');
select pg_temp.ok(not coalesce(public.bank_match_state(current_date - 30) -> 'L2' -> 'suggestions' @> '[{"invoice_id":"1a000000-0000-0000-0000-000000000001"}]', false), 'a paid invoice is no longer suggested');

-- split L5: 50,000 to the Tax Invoice, 50,000 to a booking (advance)
select pg_temp.ok((public.bank_record_receipt('L5', '1a000000-0000-0000-0000-000000000002', 50000, null, null, 'UTR555', 0, 'x/receipts/a.pdf', 'a.pdf', null) ->> 'left')::numeric = 50000, 'L5 half to the invoice');
select pg_temp.ok((select reference from public.invoice_receipts where invoice_id = '1a000000-0000-0000-0000-000000000002') = 'UTR555', 'a typed UTR wins over the bank reference');
select pg_temp.ok((public.bank_link_booking('L5', '5a000000-0000-0000-0000-000000000002', 50000, null, null, 'Advance') ->> 'left')::numeric = 0, 'L5 other half to a booking');
select pg_temp.err($$select public.bank_link_booking('L5', '5a000000-0000-0000-0000-000000000002', 0.5, null, null, null)$$, 'Only 0.00', 'the parts never add up to more than the line');

-- money out
select pg_temp.err($$select public.bank_record_receipt('L4', '1a000000-0000-0000-0000-000000000002', 100, null, null, null, 0, null, null, null)$$, 'Only money in can pay an invoice', 'money out cannot pay an invoice');
select pg_temp.err($$select public.bank_link_booking('L2', null, 100, 'zoho', 'Z1', null)$$, 'Only money out can pay a bill', 'money in cannot pay a bill');
select pg_temp.err($$select public.bank_link_booking('L4', '5a000000-0000-0000-0000-000000000002', 25000, 'zoho', 'Z1', null)$$, 'on another booking', 'a bill on another booking is refused');
do $$ declare r jsonb := public.bank_link_booking('L4', null, 25000, 'zoho', 'Z1', null); begin
  perform pg_temp.ok((select booking_id = '5a000000-0000-0000-0000-000000000001' and kind = 'bill' from public.bank_txn_links where id = (r ->> 'link')::uuid), 'L4 pays the Zoho bill and takes its booking');
end $$;
insert into public.zoho_bank_txns (tenant_id, txn_id, date, amount, direction) values ('11111111-1111-1111-1111-111111111111', 'L7', current_date, 5000, 'out');
select pg_temp.err($$select public.bank_link_booking('L7', null, 5000, 'zoho', 'Z1', null)$$, 'more than is left on the bill', 'a bill cannot be paid twice over');
select pg_temp.err($$select public.bank_link_booking('L7', null, 10, null, null, null)$$, 'Pick a booking', 'a plain link needs a booking');
select pg_temp.err($$select public.bank_link_booking('L7', '5a000000-0000-0000-0000-000000000009', 10, null, null, null)$$, 'does not exist', 'another company''s booking is refused');
select pg_temp.err($$select public.bank_link_booking('X1', '5a000000-0000-0000-0000-000000000001', 10, null, null, null)$$, 'not in the feed', 'another company''s line is refused');
select pg_temp.err($$select public.bank_record_receipt('L2', '1a000000-0000-0000-0000-000000000009', 100, null, null, null, 0, null, null, null)$$, 'does not exist', 'another company''s invoice is refused');

-- on the booking
select pg_temp.ok(jsonb_array_length(public.bank_links_for_booking('5a000000-0000-0000-0000-000000000001')) = 2, 'booking 018 shows the receipt and the bill payment');

-- unlink the receipt link: the payment is voided, the line is free again, the invoice is open again
select pg_temp.err($$select public.bank_unlink((select id from public.bank_txn_links where txn_id = 'L1'), '')$$, 'A reason is required', 'unlink needs a reason');
select public.bank_unlink((select id from public.bank_txn_links where txn_id = 'L1'), 'wrong customer');
select pg_temp.ok(public._bank_txn_left('11111111-1111-1111-1111-111111111111', 'L1') = 118000, 'L1 free again after unlink');
select pg_temp.ok((select voided_at is not null and void_reason like 'Bank match removed: wrong customer' from public.invoice_receipts where invoice_id = '1a000000-0000-0000-0000-000000000001'), 'its payment is voided with the reason');
select pg_temp.ok(public._invoice_balance('1a000000-0000-0000-0000-000000000001') = 118000, 'proforma is open again');
select pg_temp.ok('Payment pending' = any (public._rks_pay_missing('1a000000-0000-0000-0000-000000000001')), 'the gate is closed again after unlink');

-- void the Tax Invoice payment from the Paid sidebar: L5 half is freed; put it back: the link comes back
select public.void_receipt((select id from public.invoice_receipts where invoice_id = '1a000000-0000-0000-0000-000000000002'), 'typo');
select pg_temp.ok(public._bank_txn_left('11111111-1111-1111-1111-111111111111', 'L5') = 50000, 'voiding the payment elsewhere frees its part of the line');
update public.invoice_receipts set voided_at = null, voided_by_name = null, void_reason = null where invoice_id = '1a000000-0000-0000-0000-000000000002';
select pg_temp.ok(public._bank_txn_left('11111111-1111-1111-1111-111111111111', 'L5') = 0, 'a payment put back takes its bank line back');
delete from public.invoice_receipts where invoice_id = '1a000000-0000-0000-0000-000000000002';
select pg_temp.ok(public._bank_txn_left('11111111-1111-1111-1111-111111111111', 'L5') = 50000, 'a deleted payment frees its part of the line');

-- a non-Admin with the bank box cannot void through unlink (void_receipt stays Admin only); plain links they can remove
select set_config('t.uid', 'aaaaaaaa-0000-0000-0000-000000000002', false), set_config('t.role', 'finance', false), set_config('t.bank', 'on', false);
select public.bank_record_receipt('L1', '1a000000-0000-0000-0000-000000000001', 118000, null, null, null, 0, null, null, null);
select pg_temp.err($$select public.bank_unlink((select id from public.bank_txn_links where txn_id = 'L1' and removed_at is null), 'oops')$$, 'Only an Admin can void', 'finance cannot undo a payment link');
select pg_temp.ok(public._bank_txn_left('11111111-1111-1111-1111-111111111111', 'L1') = 0, 'and the line stays used');
select public.bank_unlink((select id from public.bank_txn_links where txn_id = 'L5' and kind = 'booking' and removed_at is null), 'not an advance');
select pg_temp.ok(public._bank_txn_left('11111111-1111-1111-1111-111111111111', 'L5') = 100000, 'finance can remove a booking link');

-- the Paid picker for the Tax Invoice: L5 (amount 100000) is free; best first
do $$ declare p jsonb := public.bank_lines_for_invoice('1a000000-0000-0000-0000-000000000002'); begin
  perform pg_temp.ok(p ->> 'allowed' = 'true', 'picker allowed with the box');
  perform pg_temp.ok(p -> 'lines' -> 0 ->> 'txn_id' = 'L5', 'the line naming the customer comes first');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(p -> 'lines') x where x ->> 'txn_id' in ('L1', 'L4', 'X1')), 'used lines, money out and other companies are not offered');
end $$;
select pg_temp.ok(jsonb_array_length(public.bank_invoice_search('nitco', 'INR')) = 0, 'search does not list a paid invoice');
select pg_temp.ok(jsonb_array_length(public.bank_invoice_search('2627077', 'INR')) = 1, 'search by invoice number');
select pg_temp.ok(jsonb_array_length(public.bank_invoice_search('2627078', 'INR')) = 0, 'search keeps to the line''s currency');
select pg_temp.ok(jsonb_array_length(public.bank_booking_search('000018') -> 0 -> 'bills') = 1, 'booking search lists its bills');
select pg_temp.ok(jsonb_array_length(public.bank_booking_search('OTHER')) = 0, 'booking search keeps to the company');

-- a Tax Invoice dated after the bank line: payment dated on the invoice, bank date in the note
insert into public.zoho_bank_txns (tenant_id, txn_id, date, amount, direction, reference) values ('11111111-1111-1111-1111-111111111111', 'L8', current_date - 10, 1000, 'in', 'R8');
select set_config('t.role', 'admin', false);
select public.bank_record_receipt('L8', '1a000000-0000-0000-0000-000000000002', 1000, null, null, null, 0, null, null, null);
select pg_temp.ok((select received_on = current_date - 3 and note like '%bank line of%' from public.invoice_receipts where reference = 'R8'), 'payment dated on the invoice when the bank date is earlier');

select 'bank-match-db ok';
