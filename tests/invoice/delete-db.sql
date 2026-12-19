-- SQL 1940 (Admin Delete for created RKS invoices) on a bare local Postgres, with stand-ins for Supabase and the live functions it
-- patches (copied from live on 19 Dec). Run: bash tests/invoice/delete-db.sh
\set ON_ERROR_STOP 1
\set QUIET 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;

create table public.tenants (id uuid primary key, name text);
create table public.profiles (id uuid primary key, name text);
create or replace function public.auth_role() returns text language sql stable as $$ select nullif(current_setting('t.role', true), '') $$;
create or replace function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.tenant', true), '')::uuid $$;
create or replace function public.is_rks_tenant(p_tenant uuid) returns boolean language sql stable as $$ select exists (select 1 from public.tenants t where t.id = p_tenant and t.name ilike 'rks%') $$;
create or replace function public.ff_rules_tenant(p_tenant uuid) returns boolean language sql stable as $$ select true $$;
create or replace function public.period_is_closed(p_tenant uuid, p_day date) returns boolean language sql stable as $$ select p_day <= coalesce(nullif(current_setting('t.closed_to', true), '')::date, '1900-01-01') $$;
create or replace function public.acc_gate(k text, d boolean) returns boolean language sql stable as $$ select coalesce(d, false) or public.auth_role() in ('admin', 'finance') $$;
create or replace function public.acc_gate_any(k text[], d boolean) returns boolean language sql stable as $$ select coalesce(d, false) or public.auth_role() in ('admin', 'finance') $$;
create or replace function public.can_read_accounts() returns boolean language sql stable as $$ select true $$;
create or replace function public.is_staff() returns boolean language sql stable as $$ select true $$;
create or replace function public.portal_kind() returns text language sql stable as $$ select null::text $$;
create or replace function public.portal_party_id() returns uuid language sql stable as $$ select null::uuid $$;

create table public.invoices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, invoice_no text, erp_ref text, doc_kind text, type text default 'AR', status text,
  party_id uuid, party_name text, currency text default 'INR', fx_rate numeric default 1, fx_rate_used numeric, grand_total numeric, total_inr numeric,
  invoice_date date default current_date, due_date date, created_at timestamptz default now(), made_in_erp boolean default true, locked_at timestamptz,
  tax_invoice_at timestamptz, deleted_at timestamptz, deleted_by text, delete_reason text, zoho_invoice_id text, zoho_invoice_number text, zoho_status text,
  zoho_pushed_at timestamptz, zoho_push_attempt timestamptz, zoho_push_attempts int, paid_at timestamptz, paid_amount numeric,
  published_to_portal boolean default false, against_invoice_id uuid, ff_shipment_id uuid, booking_id uuid, cancelled_at timestamptz,
  is_test boolean default false, receipt_path text);
create table public.invoice_lines (id uuid primary key default gen_random_uuid(), invoice_id uuid, particulars text);
create table public.invoice_receipts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, invoice_id uuid not null, received_on date not null default current_date,
  amount numeric not null, currency text not null default 'INR', mode text not null default 'Bank transfer', reference text, tds_amount numeric not null default 0,
  proof_path text, created_at timestamptz not null default now(), voided_at timestamptz, voided_by_name text, void_reason text);
create table public.party_advances (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, party_id uuid not null, direction text not null check (direction in ('Received', 'Paid')),
  paid_on date not null, currency text not null default 'INR', amount numeric not null check (amount > 0), fx_rate numeric not null default 1 check (fx_rate > 0),
  amount_inr numeric not null check (amount_inr > 0), mode text not null default 'Bank transfer', reference text, note text, created_by uuid,
  created_by_name text, created_at timestamptz not null default now(), voided_at timestamptz, voided_by_name text, void_reason text);
create table public.party_advance_uses (id uuid primary key default gen_random_uuid(), tenant_id uuid, advance_id uuid, receipt_id uuid, payment_id uuid, amount_inr numeric, created_by_name text);
create table public.ff_shipments (id uuid primary key, tenant_id uuid, booking_type text, deleted_at timestamptz);
create table public.ff_step_dates (tenant_id uuid, ff_shipment_id uuid, step_code text, step_date date, source text, updated_by_name text, version int default 1,
  updated_at timestamptz default now(), unique (ff_shipment_id, step_code));
create table public.untick_log (ff uuid, code text);
create or replace function public.ff_auto_untick(p_ff uuid, p_code text, p_by text, p_reason text) returns void language sql as $$ insert into public.untick_log values (p_ff, p_code) $$;
create or replace function public.ff_auto_tick(p_ff uuid, p_code text, p_date date, p_by text) returns void language sql as $$
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, updated_by_name) select s.tenant_id, p_ff, p_code, p_date, p_by from public.ff_shipments s where s.id = p_ff
  on conflict (ff_shipment_id, step_code) do update set step_date = excluded.step_date, updated_by_name = excluded.updated_by_name $$;
create table public.customer_accounts (party_id uuid, tenant_id uuid, credit_limit numeric, credit_currency text, cash_in_advance_only boolean);
create table public.fx_rates (tenant_id uuid, currency text, rate_date date, rate_inr numeric);
create table public.zoho_payment_suggestions (id uuid primary key default gen_random_uuid(), tenant_id uuid, invoice_id uuid, amount numeric, paid_on date, reference text, status text);

-- live definitions (19 Dec 2026), as pg_get_functiondef prints them
CREATE OR REPLACE FUNCTION public._invoice_settled(p_inv uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO 'public'
AS $function$
  select coalesce(sum(amount + tds_amount), 0) from public.invoice_receipts where invoice_id = p_inv and voided_at is null
$function$
;
CREATE OR REPLACE FUNCTION public._invoice_balance(p_inv uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO 'public'
AS $function$
  select round(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id), 2) from public.invoices i where i.id = p_inv
$function$
;
CREATE OR REPLACE FUNCTION public._advance_unapplied(p_adv uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select a.amount_inr - coalesce((
    select sum(u.amount_inr) from public.party_advance_uses u
      left join public.invoice_receipts r on r.id = u.receipt_id
     where u.advance_id = a.id and (u.receipt_id is null or r.voided_at is null)), 0)
    from public.party_advances a where a.id = p_adv
$function$
;
CREATE OR REPLACE FUNCTION public.account_statement(p_party uuid)
 RETURNS TABLE(invoice_id uuid, invoice_no text, doc_kind text, invoice_date date, due_date date, currency text, total_inr numeric, status text, paid_at timestamp with time zone, paid_amount numeric, has_receipt boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.portal_kind() = 'customer' then
    if p_party is distinct from public.portal_party_id() then return; end if;
  elsif not public.acc_gate_any(array['acc.invoices.view','cust.statement.view'], public.can_read_accounts()) then
    return;
  end if;
  return query
    select i.id, i.invoice_no, i.doc_kind, i.invoice_date, i.due_date, i.currency, i.total_inr, i.status, i.paid_at, i.paid_amount,
           (i.receipt_path is not null)
      from public.invoices i
     where i.tenant_id = public.auth_tenant_id() and i.party_id = p_party
       and (public.portal_kind() is null or (i.published_to_portal and coalesce(i.status, '') <> 'Cancelled'))
     order by i.invoice_date desc nulls last, i.invoice_no;
end $function$
;
CREATE OR REPLACE FUNCTION public.credit_position(p_party uuid, p_tenant uuid)
 RETURNS TABLE(over_limit boolean, limit_inr numeric, used_inr numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ca record; v_used numeric := 0; v_limit numeric; v_rate numeric;
begin
  over_limit := false; limit_inr := null; used_inr := 0;
  if p_party is null or p_tenant is null then return next; return; end if;
  select a.credit_limit, a.credit_currency, coalesce(a.cash_in_advance_only, false) as cia into ca
    from public.customer_accounts a where a.party_id = p_party and a.tenant_id = p_tenant limit 1;
  if not found then return next; return; end if;
  select coalesce(sum(i.total_inr), 0) into v_used from public.invoices i
   where i.party_id = p_party and i.tenant_id = p_tenant and i.paid_at is null
     and coalesce(i.status, '') <> 'Cancelled' and not i.is_test;
  used_inr := v_used;
  if ca.credit_limit is not null then
    if coalesce(ca.credit_currency, 'INR') = 'INR' then v_limit := ca.credit_limit;
    else
      select r.rate_inr into v_rate from public.fx_rates r
       where r.tenant_id = p_tenant and r.currency = ca.credit_currency and r.rate_date <= current_date
       order by r.rate_date desc limit 1;
      v_limit := case when v_rate is null then null else ca.credit_limit * v_rate end;
    end if;
    limit_inr := v_limit;
  end if;
  over_limit := (ca.cia and v_used > 0) or (v_limit is not null and v_used > v_limit);
  return next;
end $function$
;
CREATE OR REPLACE FUNCTION public.customer_credit(p_party uuid)
 RETURNS TABLE(credit_limit numeric, credit_currency text, cash_in_advance boolean, used_inr numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.unpaid_release_invoices(p_booking uuid, p_ff uuid)
 RETURNS TABLE(id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.id, i.erp_ref, i.zoho_invoice_number, i.grand_total, i.currency from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff))
$function$
;
CREATE OR REPLACE FUNCTION public.zoho_payment_suggestions_all()
 RETURNS TABLE(id uuid, invoice_id uuid, invoice_no text, party_name text, ff_shipment_id uuid, amount numeric, paid_on date, reference text, balance numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then return; end if;
  return query
    select s.id, s.invoice_id, i.invoice_no, i.party_name, i.ff_shipment_id, s.amount, s.paid_on, s.reference, public._invoice_balance(i.id)
      from public.zoho_payment_suggestions s join public.invoices i on i.id = s.invoice_id
     where s.tenant_id = public.auth_tenant_id() and s.status = 'Pending'
     order by s.paid_on nulls last, i.invoice_no;
end $function$
;
CREATE OR REPLACE FUNCTION public.ff_invoice_step_sync(p_ff uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; v_fr date; v_lo date; v_rcpt date; v_tot numeric; v_rec numeric; v_n int; pre text;
begin
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found or s.booking_type is null or not public.ff_rules_tenant(s.tenant_id) then return; end if;
  pre := case when s.booking_type = 'Import' then 'imp_' else 'exp_' end;
  select min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ilike '%freight%')),
         min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars not ilike '%freight%')),
         count(*), coalesce(sum(i.total_inr), 0)
    into v_fr, v_lo, v_n, v_tot from public.invoices i
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false;
  if v_fr is not null then perform public.ff_auto_tick(p_ff, case when pre = 'imp_' then 'imp_cust_freight_inv' else 'exp_freight_invoice' end, v_fr, 'Invoicing'); end if;
  if v_lo is not null then perform public.ff_auto_tick(p_ff, case when pre = 'imp_' then 'imp_cust_local_inv' else 'exp_local_invoice' end, v_lo, 'Invoicing'); end if;
  select max(r.received_on), coalesce(sum(case when r.currency = 'INR' or r.currency is null then r.amount else r.amount * coalesce(i.fx_rate, 1) end), 0)
    into v_rcpt, v_rec from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and i.is_test = false and r.voided_at is null;
  if v_rcpt is not null then
    if v_n > 0 and v_tot - v_rec <= 0.005 then perform public.ff_auto_tick(p_ff, pre || 'payment', v_rcpt, 'Invoicing');
    else
      insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
      values (s.tenant_id, p_ff, pre || 'payment', v_rcpt, 'Invoicing', 'Invoicing')
      on conflict (ff_shipment_id, step_code) do update set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now()
        where public.ff_step_dates.step_date is distinct from excluded.step_date;
    end if;
  end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare inv public.invoices%rowtype; v_me text;
begin
  if not public.acc_gate('acc.invoice.delete.use', public.auth_role() = 'admin') then
    raise exception 'Only an Admin can delete an invoice.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for deleting this invoice.' using errcode = 'restrict_violation'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and deleted_at is null;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null or inv.doc_kind = 'Tax Invoice' then
    raise exception 'A Tax Invoice cannot be deleted. Cancel it with a Credit Note.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set deleted_at = now(), deleted_by = coalesce(v_me, 'Admin'), delete_reason = trim(p_reason) where id = inv.id;
  perform set_config('app.erp_invoice_fn', '', true);
end $function$
;
CREATE OR REPLACE FUNCTION public.restore_invoice(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  if not public.acc_gate('acc.invoice.restore.use', false) then raise exception 'Only Finance or an Admin can restore an invoice.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set deleted_at = null, deleted_by = null, delete_reason = null
   where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null and deleted_at > now() - interval '30 days';
  get diagnostics n = row_count;
  perform set_config('app.erp_invoice_fn', '', true);
  if n = 0 then raise exception 'That invoice cannot be restored (not deleted, or deleted more than 30 days ago).' using errcode = 'no_data_found'; end if;
end $function$
;

-- data
insert into public.tenants values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS Global Logistics'), ('346b813c-572d-487a-ba55-e800f04753fd', 'Kinetic Line');
insert into public.profiles values ('00000000-0000-0000-0000-00000000000a', 'Ameya'), ('00000000-0000-0000-0000-00000000000f', 'Accounts');
insert into public.ff_shipments values ('f0000000-0000-0000-0000-000000000001', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'Import', null);
-- A: created, paid, not in Zoho (like RKS2627058)
insert into public.invoices (id, tenant_id, erp_ref, invoice_no, doc_kind, status, party_id, party_name, grand_total, total_inr, locked_at, tax_invoice_at, paid_at, paid_amount, ff_shipment_id)
values ('a0000000-0000-0000-0000-000000000001', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS2627058', 'RKS2627058', 'Tax Invoice', 'Paid', 'b0000000-0000-0000-0000-000000000001', 'NITCO LTD', 35492, 35492, now(), now(), now(), 35492, 'f0000000-0000-0000-0000-000000000001');
insert into public.invoice_lines (invoice_id, particulars) values ('a0000000-0000-0000-0000-000000000001', 'Documentation charges');
insert into public.invoice_receipts (id, tenant_id, invoice_id, amount, reference, proof_path) values ('c0000000-0000-0000-0000-000000000001', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'a0000000-0000-0000-0000-000000000001', 35492, 'UTR1', 'x.pdf');
insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, updated_by_name) values
  ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'f0000000-0000-0000-0000-000000000001', 'imp_cust_local_inv', current_date, 'Invoicing'),
  ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'f0000000-0000-0000-0000-000000000001', 'imp_payment', current_date, 'Invoicing'),
  ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'f0000000-0000-0000-0000-000000000001', 'imp_do', current_date, 'Ameya');
-- Z: in Zoho; N: has a credit note; P: in a closed period; U: unpaid created (for the lists)
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, locked_at, zoho_invoice_id, zoho_invoice_number)
values ('a0000000-0000-0000-0000-00000000000b', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS2627010', 'Tax Invoice', 'Approved', 'b0000000-0000-0000-0000-000000000001', 100, 100, now(), 'Z1', 'INV-010');
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, locked_at)
values ('a0000000-0000-0000-0000-00000000000c', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS2627011', 'Tax Invoice', 'Approved', 'b0000000-0000-0000-0000-000000000001', 100, 100, now());
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, locked_at, against_invoice_id)
values ('a0000000-0000-0000-0000-00000000000d', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKSCN001', 'Credit Note', 'Approved', 'b0000000-0000-0000-0000-000000000001', 50, 50, now(), 'a0000000-0000-0000-0000-00000000000c');
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, locked_at, invoice_date)
values ('a0000000-0000-0000-0000-00000000000e', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS2626900', 'Tax Invoice', 'Approved', 'b0000000-0000-0000-0000-000000000001', 100, 100, now(), '2026-03-31');
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, locked_at, ff_shipment_id)
values ('a0000000-0000-0000-0000-000000000010', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'RKS2627012', 'Tax Invoice', 'Approved', 'b0000000-0000-0000-0000-000000000002', 700, 700, now(), 'f0000000-0000-0000-0000-000000000001');
insert into public.customer_accounts values ('b0000000-0000-0000-0000-000000000002', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 10000, 'INR', false);
insert into public.zoho_payment_suggestions (tenant_id, invoice_id, amount, status) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'a0000000-0000-0000-0000-000000000010', 700, 'Pending');
-- K: a Kinetic draft deleted earlier, unpaid (Kinetic lists must still count it as before)
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, deleted_at)
values ('a0000000-0000-0000-0000-000000000020', '346b813c-572d-487a-ba55-e800f04753fd', null, 'Proforma', 'Draft', 'b0000000-0000-0000-0000-000000000003', 300, 300, now());
insert into public.customer_accounts values ('b0000000-0000-0000-0000-000000000003', '346b813c-572d-487a-ba55-e800f04753fd', 10000, 'INR', false);
insert into public.invoices (id, tenant_id, erp_ref, doc_kind, status, party_id, grand_total, total_inr, locked_at)
values ('a0000000-0000-0000-0000-000000000021', '346b813c-572d-487a-ba55-e800f04753fd', 'KL001', 'Tax Invoice', 'Approved', 'b0000000-0000-0000-0000-000000000003', 300, 300, now());

create temp table k_before as select * from public.credit_position('b0000000-0000-0000-0000-000000000003', '346b813c-572d-487a-ba55-e800f04753fd');

\i supabase/migrations/1940_rks_admin_delete_invoice.sql
\i supabase/migrations/1940_rks_admin_delete_invoice.sql

create temp table results (n serial, name text, ok boolean, detail text);
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return null; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.who(r text, uid text, t text) returns void language sql as $$
  select set_config('t.role', r, false), set_config('t.uid', uid, false), set_config('t.tenant', t, false) $$;
\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set kin '''346b813c-572d-487a-ba55-e800f04753fd'''
\set admin '''00000000-0000-0000-0000-00000000000a'''
\set fin '''00000000-0000-0000-0000-00000000000f'''
\set A '''a0000000-0000-0000-0000-000000000001'''

-- refusals
select pg_temp.who('finance', :fin, :rks);
insert into results (name, ok, detail) select 'Accounts cannot delete', e like 'Only an Admin%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000001', 'Wrong customer: test', 'void')$$) e;
insert into results (name, ok, detail) select 'Accounts cannot preview', e like 'Only an Admin%', e from pg_temp.err($$select public.rks_invoice_delete_preview('a0000000-0000-0000-0000-000000000001')$$) e;
insert into results (name, ok, detail) select 'Accounts cannot set deleted_at directly on a created invoice', e like 'A created invoice is deleted with Delete%', e from pg_temp.err($$update public.invoices set deleted_at = now() where id = 'a0000000-0000-0000-0000-000000000001'$$) e;
insert into results (name, ok, detail) select 'old delete_invoice still refuses a Tax Invoice', e like 'A Tax Invoice cannot be deleted%', e from pg_temp.err($$select public.delete_invoice('a0000000-0000-0000-0000-000000000001', 'Wrong customer: test')$$) e;
select pg_temp.who('admin', :admin, :rks);
insert into results (name, ok, detail) select 'reason is required', e like 'Pick a reason%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000001', 'x', 'void')$$) e;
insert into results (name, ok, detail) select 'payment choice is required', e like 'Choose what happens%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000001', 'Wrong customer: test', 'keep')$$) e;
insert into results (name, ok, detail) select 'in Zoho: refused', e like 'This invoice is in Zoho as INV-010%Credit Note%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-00000000000b', 'Wrong customer: test', 'void')$$) e;
insert into results (name, ok, detail) select 'in Zoho: the preview says why', (public.rks_invoice_delete_preview('a0000000-0000-0000-0000-00000000000b') ->> 'blocked') like 'This invoice is in Zoho%', null;
insert into results (name, ok, detail) select 'credit note against it: refused', e like '%credit or debit note against it (RKSCN001)%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-00000000000c', 'Wrong customer: test', 'void')$$) e;
select set_config('t.closed_to', '2026-03-31', false);
insert into results (name, ok, detail) select 'closed period: refused', e like '%closed period%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-00000000000e', 'Wrong customer: test', 'void')$$) e;
select set_config('t.closed_to', '', false);
update public.invoices set zoho_push_attempt = now() where id = 'a0000000-0000-0000-0000-000000000010';
insert into results (name, ok, detail) select 'Zoho push in progress: refused', e like 'A Zoho push of this invoice started%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000010', 'Wrong customer: test', 'void')$$) e;
update public.invoices set zoho_push_attempt = now() - interval '1 hour' where id = 'a0000000-0000-0000-0000-000000000010';
select pg_temp.who('admin', :admin, :kin);
insert into results (name, ok, detail) select 'Kinetic invoice: refused', e like 'This Delete is for RKS invoices only%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000021', 'Wrong customer: test', 'void')$$) e;
select pg_temp.who('admin', :admin, :rks);

-- preview of A
insert into results (name, ok, detail) select 'preview shows number, customer, amount, one payment', p ->> 'number' = 'RKS2627058' and p ->> 'party' = 'NITCO LTD' and (p ->> 'total')::numeric = 35492
  and jsonb_array_length(p -> 'receipts') = 1 and p ->> 'blocked' is null, p::text from (select public.rks_invoice_delete_preview('a0000000-0000-0000-0000-000000000001') p) x;

-- delete A, payments voided
create temp table res as select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000001', 'Wrong customer: raised on the wrong party', 'void') r;
insert into results (name, ok, detail) select 'A is soft-deleted with who and why', deleted_at is not null and deleted_by = 'Ameya' and delete_reason like 'Wrong customer%', deleted_by from public.invoices where id = :A;
insert into results (name, ok, detail) select 'number and figures untouched', erp_ref = 'RKS2627058' and grand_total = 35492 and locked_at is not null, erp_ref from public.invoices where id = :A;
insert into results (name, ok, detail) select 'its receipt is voided with the reason', voided_at is not null and void_reason like 'Invoice RKS2627058 deleted: Wrong customer%', void_reason from public.invoice_receipts where id = 'c0000000-0000-0000-0000-000000000001';
insert into results (name, ok, detail) select 'result counts', (r ->> 'receipts_voided')::int = 1 and (r ->> 'credit_made')::int = 0, r::text from res;
insert into results (name, ok, detail) select 'log row with snapshot', count(*) = 1 and bool_and(payments = 'void' and jsonb_array_length(snapshot -> 'lines') = 1 and jsonb_array_length(snapshot -> 'receipts') = 1
  and snapshot -> 'invoice' ->> 'erp_ref' = 'RKS2627058' and deleted_by_name = 'Ameya' and receipts_voided = array['c0000000-0000-0000-0000-000000000001'::uuid]), count(*)::text
  from public.invoice_delete_log where invoice_id = :A;
insert into results (name, ok, detail) select 'booking: local invoice and payment unticked, other steps kept',
  (select count(*) from public.untick_log where code in ('imp_cust_local_inv', 'imp_payment', 'imp_cust_freight_inv')) = 3
  and not exists (select 1 from public.ff_step_dates where step_code in ('imp_cust_local_inv', 'imp_payment'))
  and exists (select 1 from public.ff_step_dates where step_code = 'imp_do'), (select string_agg(code, ',') from public.untick_log);
insert into results (name, ok, detail) select 'cannot delete twice', e like '%already deleted%', e from pg_temp.err($$select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000001', 'Wrong customer: test', 'void')$$) e;

-- a deleted invoice stays as it was
insert into results (name, ok, detail) select 'no new payment on it', e like 'This invoice is deleted%', e from pg_temp.err($$insert into public.invoice_receipts (tenant_id, invoice_id, amount, reference, proof_path) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'a0000000-0000-0000-0000-000000000001', 1, 'u', 'p')$$) e;
insert into results (name, ok, detail) select 'cannot be pushed or published', e like 'This invoice is deleted%', e from pg_temp.err($$update public.invoices set zoho_push_attempt = now() where id = 'a0000000-0000-0000-0000-000000000001'$$) e;
insert into results (name, ok, detail) select 'no credit note against it', e like 'That invoice is deleted%', e from pg_temp.err($$insert into public.invoices (tenant_id, doc_kind, against_invoice_id, grand_total) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'Credit Note', 'a0000000-0000-0000-0000-000000000001', 1)$$) e;

-- restore
select pg_temp.who('finance', :fin, :rks);
insert into results (name, ok, detail) select 'Accounts cannot restore a created invoice', e like 'Only an Admin can restore%', e from pg_temp.err($$select public.restore_invoice('a0000000-0000-0000-0000-000000000001')$$) e;
select pg_temp.who('admin', :admin, :rks);
select public.restore_invoice(:A);
insert into results (name, ok, detail) select 'restore: invoice back, receipt back, log closed', i.deleted_at is null and r.voided_at is null and l.restored_at is not null and l.restored_by_name = 'Ameya', null
  from public.invoices i, public.invoice_receipts r, public.invoice_delete_log l where i.id = :A and r.id = 'c0000000-0000-0000-0000-000000000001' and l.invoice_id = :A;
insert into results (name, ok, detail) select 'restore: booking steps ticked again', exists (select 1 from public.ff_step_dates where step_code = 'imp_cust_local_inv') and exists (select 1 from public.ff_step_dates where step_code = 'imp_payment'), null;

-- delete A keeping the payment as customer credit
create temp table res2 as select public.rks_admin_delete_invoice(:A, 'Duplicate: raised twice', 'credit') r;
insert into results (name, ok, detail) select 'credit: one advance for the paid amount', count(*) = 1 and bool_and(a.amount = 35492 and a.direction = 'Received' and a.party_id = 'b0000000-0000-0000-0000-000000000001' and a.reference = 'UTR1' and a.voided_at is null), count(*)::text
  from public.party_advances a join public.invoice_delete_log l on a.id = any (l.advances_made) where l.invoice_id = :A and l.restored_at is null;
-- Finance uses part of that credit on another invoice; then the restore must refuse
insert into public.party_advance_uses (advance_id, amount_inr) select unnest(advances_made), 100 from public.invoice_delete_log where invoice_id = :A and restored_at is null;
insert into results (name, ok, detail) select 'restore refused once the credit is used', e like 'Some of the customer credit%', e from pg_temp.err($$select public.restore_invoice('a0000000-0000-0000-0000-000000000001')$$) e;
delete from public.party_advance_uses;
select public.restore_invoice(:A);
insert into results (name, ok, detail) select 'restore voids the credit made', bool_and(a.voided_at is not null), count(*)::text
  from public.party_advances a join public.invoice_delete_log l on a.id = any (l.advances_made) where l.invoice_id = :A and l.payments = 'credit';

-- a payment that came from an advance goes back to that advance, not into a new one
insert into public.party_advances (id, tenant_id, party_id, direction, paid_on, amount, amount_inr) values ('d0000000-0000-0000-0000-000000000001', :rks, 'b0000000-0000-0000-0000-000000000002', 'Received', current_date, 700, 700);
insert into public.invoice_receipts (id, tenant_id, invoice_id, amount, reference, proof_path) values ('c0000000-0000-0000-0000-000000000002', :rks, 'a0000000-0000-0000-0000-000000000010', 700, 'Advance', 'p');
insert into public.party_advance_uses (advance_id, receipt_id, amount_inr) values ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', 700);
insert into results (name, ok, detail) select 'advance fully used before', public._advance_unapplied('d0000000-0000-0000-0000-000000000001') = 0, null;
create temp table res3 as select public.rks_admin_delete_invoice('a0000000-0000-0000-0000-000000000010', 'Wrong amount: re-raising', 'credit') r;
insert into results (name, ok, detail) select 'from an advance: back to it, no new credit', (r ->> 'back_to_advance')::int = 1 and (r ->> 'credit_made')::int = 0 and public._advance_unapplied('d0000000-0000-0000-0000-000000000001') = 700, r::text from res3;
insert into public.party_advance_uses (advance_id, payment_id, amount_inr) values ('d0000000-0000-0000-0000-000000000001', gen_random_uuid(), 700);
insert into results (name, ok, detail) select 'restore refused once that advance is spent elsewhere', e like 'The advance this invoice was paid from%', e from pg_temp.err($$select public.restore_invoice('a0000000-0000-0000-0000-000000000010')$$) e;

-- lists drop deleted RKS invoices (RKS2627012 is deleted now and was unpaid 700)
insert into results (name, ok, detail) select 'customer statement drops it', not exists (select 1 from public.account_statement('b0000000-0000-0000-0000-000000000002') where invoice_id = 'a0000000-0000-0000-0000-000000000010'), null;
insert into results (name, ok, detail) select 'credit used drops it', (select used_inr from public.credit_position('b0000000-0000-0000-0000-000000000002', :rks)) = 0
  and (select used_inr from public.customer_credit('b0000000-0000-0000-0000-000000000002')) = 0, null;
insert into results (name, ok, detail) select 'unpaid release list drops it', not exists (select 1 from public.unpaid_release_invoices(null, 'f0000000-0000-0000-0000-000000000001') where id = 'a0000000-0000-0000-0000-000000000010'), null;
insert into results (name, ok, detail) select 'Zoho payment suggestions drop it', not exists (select 1 from public.zoho_payment_suggestions_all() where invoice_id = 'a0000000-0000-0000-0000-000000000010'), null;
insert into results (name, ok, detail) select 'Kinetic credit used unchanged', (select used_inr from public.credit_position('b0000000-0000-0000-0000-000000000003', :kin)) = (select used_inr from k_before), null;
select pg_temp.who('admin', :admin, :kin);
insert into results (name, ok, detail) select 'Kinetic draft delete still works', pg_temp.err($$update public.invoices set deleted_at = null where id = 'a0000000-0000-0000-0000-000000000020'$$) is null
  and pg_temp.err($$select public.delete_invoice('a0000000-0000-0000-0000-000000000020', 'Draft no longer needed')$$) is null, null;

-- undo, then apply again
\i supabase/migrations/1940_undo.sql
insert into results (name, ok, detail) select 'undo removes the functions and the patches', not exists (select 1 from pg_proc where proname in ('rks_admin_delete_invoice', 'rks_invoice_delete_preview', 'guard_rks_deleted_invoice'))
  and pg_get_functiondef('public.credit_position(uuid,uuid)'::regprocedure) not like '%is_rks_tenant%'
  and pg_get_functiondef('public.zoho_payment_suggestions_all()'::regprocedure) not like '%is_rks_tenant%', null;
\i supabase/migrations/1940_rks_admin_delete_invoice.sql
insert into results (name, ok, detail) select 'applies again after undo', exists (select 1 from pg_proc where proname = 'rks_admin_delete_invoice'), null;

\set QUIET 0
select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail from results order by n;
select case when bool_and(ok) then 'delete-db ok' else 'delete-db FAILED' end from results;
