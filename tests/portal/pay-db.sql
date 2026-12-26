-- SQL 3800 on a bare local Postgres with stand-ins for the tables and helpers it leans on.   bash tests/portal/pay-db.sh
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
-- people: 01 admin, 02 finance, 03 documentation, 04 staff without ticks, 11 customer Admin, 12 customer Operations, 21 another customer
create function public.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function public.try_uuid(t text) returns uuid language plpgsql immutable as $$ begin return t::uuid; exception when others then return null; end $$;
create table public._functions_before (migration int not null, signature text not null, body text not null, kept_at timestamptz not null default now(), primary key (migration, signature));
insert into public._functions_before values (3756, '(done)', 'select 1'); -- 3800 stops when the ERP files have not run
create table public.memberships (tenant_id uuid, user_id uuid, role text);
create table public.profiles (id uuid primary key, name text, email text, status text default 'Active');
create table public.parties (id uuid primary key, display_name text, legal_name text);
create table public.portal_accounts (user_id uuid, tenant_id uuid, party_id uuid, portal_role text, kind text default 'customer');
create table public.company_settings (tenant_id uuid, legal_name text, bank_name text, bank_account text, bank_ifsc text);
create table public.master_banks (tenant_id uuid, name text, active boolean, is_default boolean, usd_bank_name text, usd_account_no text, usd_swift text);
create table public.notifications (tenant_id uuid, user_id uuid, type text, title text, body text, link text);
create table public.ff_shipments (id uuid primary key, tenant_id uuid, ref text, booking_party_id uuid, customer_id text, closed boolean default false, port_of_loading text, destination text);
create table public.invoices (id uuid primary key, tenant_id uuid, invoice_no text, zoho_invoice_number text, zoho_invoice_id text, erp_ref text, doc_kind text default 'Tax Invoice', type text default 'AR', made_in_erp boolean default true, locked_at timestamptz default now(),
  deleted_at timestamptz, cancelled_at timestamptz, customer_po_number text, pdf_path text, receipt_path text, receipt_name text, due_date date, total_inr numeric, booking_id uuid, ff_shipment_id uuid, party_id uuid, currency text default 'INR', grand_total numeric, invoice_date date default current_date, created_at timestamptz default now(),
  paid_at timestamptz, published_to_portal boolean default true, reported_paid_on date, reported_amount numeric, reported_reference text, reported_proof_path text, reported_at timestamptz, reported_by uuid);
create table public.invoice_receipts (invoice_id uuid, received_on date, amount numeric, voided_at timestamptz, created_at timestamptz default clock_timestamp(), id uuid default gen_random_uuid(), currency text default 'INR', tds_amount numeric default 0, mode text default 'Bank transfer', reference text, note text, is_test boolean default false);
create table public.ff_doc_files (id uuid primary key, tenant_id uuid, ff_shipment_id uuid, slot text, version int, status text default 'Uploaded', deleted_at timestamptz, approved_at timestamptz, approved_by_name text, visible_to_portal boolean default false, prev_use_id uuid, uploaded_at timestamptz default now());
create table public.ff_hbl_draft_reviews (id uuid primary key default gen_random_uuid(), tenant_id uuid, ff_shipment_id uuid, doc_file_id uuid, version int, sent_at timestamptz not null default now(), sent_by uuid, sent_by_name text,
  status text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Correction', 'Withdrawn')), decided_at timestamptz, decided_by uuid, decided_by_name text, decided_by_party text, correction text, withdrawn_at timestamptz, withdrawn_by_name text);
create function public.auth_tenant_id() returns uuid language sql stable as $$ select public.u(100) $$;
create function public.auth_role() returns text language sql stable as $$ select case when exists (select 1 from public.portal_accounts where user_id = auth.uid()) then 'customer' else (select role from public.memberships where user_id = auth.uid()) end $$;
create function public.access_new(t uuid, usr uuid, r text, k text) returns boolean language sql stable as $$ select r = 'admin' or (r = 'finance' and k like 'acc.%') or (r = 'documentation' and k like 'rb.documents.%') $$;
create function public.acc_gate(k text, l boolean) returns boolean language sql stable as $$ select coalesce(public.access_new(null, auth.uid(), public.auth_role(), k), false) $$;
create function public.can_write_accounts() returns boolean language sql stable as $$ select false $$;
create function public.can_read_ff() returns boolean language sql stable as $$ select true $$;
create function public.is_rks_tenant(p uuid) returns boolean language sql stable as $$ select true $$;
create function public.ff_booking_locked(p uuid) returns boolean language sql stable as $$ select closed from public.ff_shipments where id = p $$;
create function public.rks_portal_party() returns uuid language sql stable security definer as $$ select party_id from public.portal_accounts where user_id = auth.uid() $$;
create function public.portal_role_can(a text) returns boolean language sql stable security definer as $$ select portal_role in ('Admin', 'Accounts') from public.portal_accounts where user_id = auth.uid() $$;
create function public._invoice_balance(p uuid) returns numeric language sql stable as $$ select i.grand_total - coalesce((select sum(amount) from public.invoice_receipts r where r.invoice_id = i.id and voided_at is null), 0) from public.invoices i where i.id = p $$;
create function public.notify_user(a uuid, b uuid, c text, d text, e text, f text) returns void language sql as $$ insert into public.notifications values (a, b, c, d, e, f) $$;
create function public.portal_notify(a uuid, b uuid, c text, d text, e text, f text) returns void language sql as $$ insert into public.notifications values (a, b, c, d, e, f) $$;
create function public.portal_notify_party(a uuid, p uuid, k text, c text, d text, e text, f text) returns void language sql as $$ insert into public.notifications select a, user_id, c, d, e, f from public.portal_accounts where party_id = p $$;
create table public.notification_outbox (tenant_id uuid, event_type text, channel text, recipient text, recipient_user uuid, subject text, body text, entity_type text, entity_id text, status text, provider text, last_error text);
create table public.closed_months (tenant_id uuid, m date);
create function public.period_is_closed(t uuid, d date) returns boolean language sql stable as $$ select exists (select 1 from public.closed_months where tenant_id = t and m = date_trunc('month', d)) $$;
create function public.portal_kind() returns text language sql stable security definer as $$ select 'customer' from public.portal_accounts where user_id = auth.uid() $$;
create function public._tds_letter_pending(a uuid, b uuid, c uuid) returns boolean language sql stable as $$ select false $$;
-- live bodies, 26 Dec 2026
CREATE OR REPLACE FUNCTION public.rks_portal_invoices()
 RETURNS TABLE(id uuid, invoice_no text, doc_kind text, booking_ref text, invoice_date date, due_date date, currency text, amount numeric, paid_at timestamp with time zone, has_pdf boolean, reported_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.doc_kind, s.ref, i.invoice_date, i.due_date, i.currency,
         coalesce(i.grand_total, i.total_inr), i.paid_at, i.pdf_path is not null, i.reported_at
    from public.invoices i
    left join public.ff_shipments s on s.id = i.ff_shipment_id
   where public.rks_portal_party() is not null and public.portal_role_can('accounts') -- 3332
     and i.tenant_id = public.auth_tenant_id()
     and i.type = 'AR'
     and i.party_id = public.rks_portal_party()
     and i.published_to_portal
     and i.cancelled_at is null and i.deleted_at is null
     -- 1521: a Tax Invoice waiting for the customer's TDS letter stays off the portal
     and not (i.doc_kind = 'Tax Invoice' and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))
   order by i.invoice_date desc
$function$;
create function public._portal_invoice_ids() returns setof uuid language sql stable security definer as $$ select x.id from public.rks_portal_invoices() x $$;
CREATE OR REPLACE FUNCTION public.portal_invoice_file(p_invoice uuid)
 RETURNS TABLE(tenant_id uuid, label text, pdf_path text, receipt_path text, receipt_name text, paid_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.tenant_id, coalesce(i.zoho_invoice_id, i.invoice_no), i.pdf_path, i.receipt_path, i.receipt_name, i.paid_at
    from public.invoices i
   where i.id = p_invoice
     and i.id in (select public._portal_invoice_ids())
$function$;
create function public.portal_party_id() returns uuid language sql stable security definer as $$ select public.rks_portal_party() $$;
create function public.rks_portal_owns_ff(p uuid) returns boolean language sql stable as $$ select booking_party_id = public.rks_portal_party() from public.ff_shipments where id = p $$;
create function public.set_ff_doc_portal(p uuid, v boolean) returns void language sql as $$ update public.ff_doc_files set visible_to_portal = v where id = p $$;
create function public._hbl_draft_check(t uuid, f uuid) returns jsonb language sql as $$ select null::jsonb $$;
-- live body, 26 Dec 2026
create function public.rks_hbl_draft_reviews(p_ff uuid) returns table(id uuid) language sql as $$ select id from public.ff_hbl_draft_reviews where ff_shipment_id = p_ff $$;
CREATE OR REPLACE FUNCTION public.approve_ff_doc_file(p_id uuid, p_approved boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.ff_doc_files%rowtype; v_me text;
begin
  if not public.acc_gate('rb.documents.approve_file.use', false) then raise exception 'You do not have access to approve documents. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  select * into f from public.ff_doc_files where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if f.status = 'Superseded' then raise exception 'A superseded version cannot be approved.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_doc_files set approved_at = case when p_approved then now() end, approved_by_name = case when p_approved then coalesce(v_me, 'Staff') end where id = p_id;
end $function$;
-- live bodies, 26 Dec 2026
CREATE OR REPLACE FUNCTION public.rks_portal_decide_hbl_draft(p_review uuid, p_approve boolean, p_correction text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.ff_hbl_draft_reviews%rowtype; f public.ff_shipments%rowtype; v_role text; v_name text; v_party text; v_note text;
        v_title text; v_body text; u record;
begin
  if coalesce(public.portal_kind(), '') <> 'customer' then raise exception 'Only the customer can answer an HBL draft.' using errcode = 'insufficient_privilege'; end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  if coalesce(v_role, 'Admin') not in ('Admin', 'Operations', 'Booker') then raise exception 'Your login cannot answer HBL drafts. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.ff_hbl_draft_reviews where id = p_review and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.rks_portal_owns_ff(r.ff_shipment_id) then raise exception 'That draft was not found.' using errcode = 'no_data_found'; end if;
  if r.status <> 'Waiting' then raise exception 'This draft has already been answered or was taken back.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.ff_doc_files d where d.id = r.doc_file_id and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then
    raise exception 'This draft is no longer on the portal.' using errcode = 'restrict_violation';
  end if;
  v_note := nullif(btrim(coalesce(p_correction, '')), '');
  if not p_approve and (v_note is null or length(v_note) < 3) then raise exception 'Type what needs correcting.' using errcode = 'check_violation'; end if;
  if v_note is not null and length(v_note) > 2000 then raise exception 'Keep the correction under 2000 characters.' using errcode = 'check_violation'; end if;
  select coalesce(p.name, p.email) into v_name from public.profiles p where p.id = auth.uid();
  select coalesce(p.display_name, p.legal_name) into v_party from public.parties p where p.id = public.portal_party_id();
  update public.ff_hbl_draft_reviews
     set status = case when p_approve then 'Approved' else 'Correction' end, decided_at = now(), decided_by = auth.uid(),
         decided_by_name = coalesce(v_name, 'Customer'), decided_by_party = v_party, correction = case when p_approve then null else v_note end
   where id = r.id;

  select * into f from public.ff_shipments where id = r.ff_shipment_id;
  v_title := case when p_approve then 'HBL draft approved by customer: ' else 'HBL draft correction from customer: ' end || coalesce(f.ref, '');
  v_body := coalesce(v_name, 'Customer') || coalesce(' (' || v_party || ')', '') || ' · version ' || r.version
            || case when p_approve then ' approved.' else ': ' || left(v_note, 300) end;
  for u in select distinct m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
            where m.tenant_id = r.tenant_id and coalesce(p.status, 'Active') = 'Active'
              and (m.role in ('admin', 'documentation') or m.user_id = r.sent_by) loop
    insert into public.notifications (tenant_id, user_id, type, title, body, link)
    values (r.tenant_id, u.user_id, 'hbl_draft_review', v_title, v_body, '/freight/' || r.ff_shipment_id || '?tab=documents');
  end loop;
end $function$;
CREATE OR REPLACE FUNCTION public.rks_send_hbl_draft_to_portal(p_file uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f public.ff_doc_files%rowtype; v_me text; v_id uuid; v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; u record; v_n int := 0;
  v_line text; -- 1580
begin
  select * into f from public.ff_doc_files where id = p_file and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if f.slot <> 'HBL_DRAFT' then raise exception 'Only an HBL draft goes to the customer for approval.' using errcode = 'restrict_violation'; end if;
  if f.status = 'Superseded' then raise exception 'A superseded version cannot be sent. Send the newest HBL draft.' using errcode = 'restrict_violation'; end if;
  perform public.set_ff_doc_portal(p_file, true);
  select id into v_id from public.ff_hbl_draft_reviews where doc_file_id = p_file and status = 'Waiting';
  if v_id is not null then return v_id; end if;
  select coalesce(name, email) into v_me from public.profiles where id = auth.uid();
  update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = coalesce(v_me, 'Staff')
   where ff_shipment_id = f.ff_shipment_id and tenant_id = v_t and status = 'Waiting';
  insert into public.ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version, sent_by, sent_by_name)
  values (v_t, f.ff_shipment_id, f.id, f.version, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;
  select * into s from public.ff_shipments where id = f.ff_shipment_id;
  if public.is_rks_tenant(v_t) then v_line := public._hbl_draft_check(v_t, f.id) ->> 'line'; end if; -- 1580
  for u in select distinct pa.user_id, nullif(trim(p.email), '') as email
             from public.portal_accounts pa join public.profiles p on p.id = pa.user_id
            where pa.tenant_id = v_t and pa.kind = 'customer' and nullif(trim(p.email), '') is not null
              and pa.party_id in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text)) loop
    insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status, provider)
    values (v_t, 'hbl_draft_sent', 'email', u.email, u.user_id,
            'HBL draft for ' || coalesce(s.ref, 'your booking') || ' is ready for your approval',
            'Dear customer,' || E'\n\n' || 'The draft house bill of lading (version ' || f.version || ') for booking ' || coalesce(s.ref, '')
              || coalesce(' (' || s.port_of_loading || ' to ' || s.destination || ')', '') || ' is ready for you to check.' || E'\n\n'
              || 'Please sign in to the RKS customer portal and open HBL drafts to approve it or tell us what to correct.' || E'\n\n'
              || 'RKS Global Logistics'
              || coalesce(E'\n\n' || v_line, ''), -- 1580
            'ff_hbl_draft_reviews', v_id::text, 'Queued', 'off:system@rks-global.com');
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    insert into public.notification_outbox (tenant_id, event_type, channel, recipient, subject, body, entity_type, entity_id, status, provider, last_error)
    values (v_t, 'hbl_draft_sent', 'email', null, 'HBL draft for ' || coalesce(s.ref, 'your booking') || ' is ready for your approval',
            'No portal login with an email for the booking party.', 'ff_hbl_draft_reviews', v_id::text, 'Skipped', 'off:system@rks-global.com',
            'The booking party has no portal login with an email.');
  end if;
  return v_id;
end $function$;
CREATE OR REPLACE FUNCTION public.tg_period_lock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_old date; v_new date; v_tenant uuid;
begin
  if tg_table_name = 'invoices' then
    if tg_op <> 'INSERT' then v_old := coalesce(old.invoice_date, old.created_at::date); v_tenant := old.tenant_id; end if;
    if tg_op <> 'DELETE' then v_new := coalesce(new.invoice_date, new.created_at::date); v_tenant := new.tenant_id; end if;
  elsif tg_table_name = 'ff_shipments' then
    if tg_op <> 'INSERT' and coalesce(old.lc_closed, false) and old.period_unlocked_at is null then v_old := old.created_at::date; v_tenant := old.tenant_id; end if;
    if tg_op = 'UPDATE' and coalesce(new.lc_closed, false) and coalesce(old.lc_closed, false) and old.period_unlocked_at is null then v_new := new.created_at::date; end if;
    if tg_op = 'UPDATE' then
      if old.deleted_at is distinct from new.deleted_at then v_new := null; end if;
    end if;
  elsif tg_table_name = 'soa_giveback' then
    select m.month, m.tenant_id into v_old, v_tenant from public.soa_months m where m.id = case when tg_op = 'INSERT' then new.soa_id else old.soa_id end;
    v_new := v_old;
  end if;
  if (v_old is not null and public.period_is_closed(v_tenant, v_old)) or (v_new is not null and public.period_is_closed(v_tenant, v_new)) then
    raise exception 'This record is dated in a closed period. Ask an Admin to reopen the period first.' using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;
create function public.can(k text) returns boolean language sql stable as $$ select public.acc_gate(k, false) $$;
create function public._rks_appr_fingerprint(p uuid) returns text language sql stable as $$ select grand_total::text from public.invoices where id = p $$;
create function public._rks_appr_on(t uuid, k text) returns boolean language sql stable as $$ select k = 'Proforma' $$;
create table public.approved (id uuid, amt numeric);
create function public._rks_appr_ok(p uuid, k text) returns boolean language sql stable as $$ select exists (select 1 from public.approved a join public.invoices i using (id) where i.id = p and a.amt = i.grand_total) $$;
create schema storage;
create table storage.objects (bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(n text) returns text[] language sql immutable as $$ select (string_to_array(n, '/'))[1:cardinality(string_to_array(n, '/')) - 1] $$;
grant usage on schema storage, auth to authenticated; grant insert on storage.objects to authenticated;
-- stands in for guard_closed_booking
create function public.closed_guard() returns trigger language plpgsql as $$ begin
  if coalesce(current_setting('app.booking_close', true), '') <> '1' and public.ff_booking_locked(new.ff_shipment_id) and public.auth_role() <> 'admin' then raise exception 'This booking is closed.'; end if; return new; end $$;
create trigger t before update on public.invoices for each row execute function public.closed_guard();
create trigger t2 before update on public.invoices for each row execute function public.tg_period_lock();
create trigger t3 before update on public.ff_doc_files for each row execute function public.closed_guard();

insert into public.memberships values (u(100), u(1), 'admin'), (u(100), u(2), 'finance'), (u(100), u(3), 'documentation'), (u(100), u(4), 'staff');
insert into public.profiles (id, name) values (u(1), 'Admin'), (u(2), 'Finance'), (u(3), 'Docs'), (u(4), 'Plain'), (u(11), 'Cust Admin'), (u(12), 'Cust Ops'), (u(21), 'Other');
insert into public.parties values (u(200), 'Demo Customer', null), (u(201), 'Other Customer', null);
insert into public.portal_accounts values (u(11), u(100), u(200), 'Admin'), (u(12), u(100), u(200), 'Operations'), (u(21), u(100), u(201), 'Admin');
insert into public.company_settings values (u(100), 'Demo Co', 'Demo Bank', '000111', 'DEMO0001');
insert into public.master_banks values (u(100), 'Demo Bank', true, true, null, '000222', null);
insert into public.ff_shipments values (u(300), u(100), 'DEMO1', u(200), null, false), (u(301), u(100), 'DEMO2', u(200), null, true);
insert into public.invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total) values (u(401), u(100), 'A1', u(300), u(200), 1000), (u(402), u(100), 'A2', u(301), u(200), 500), (u(403), u(100), 'OTHER', u(300), u(201), 700),
  (u(406), u(100), 'A6', u(300), u(200), 300);
insert into public.invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, currency) values (u(404), u(100), 'USD1', u(300), u(200), 90, 'USD');
insert into public.invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind) values (u(405), u(100), 'CN1', u(300), u(200), 50, 'Credit Note');
insert into public.invoice_receipts (invoice_id, received_on, amount) values (u(401), current_date, 400);
update public.invoices set invoice_date = date '2020-01-15' where id = u(402);
insert into public.closed_months values (u(100), date '2020-01-01');
insert into public.ff_doc_files (id, tenant_id, ff_shipment_id, slot, version) values (u(500), u(100), u(300), 'HBL_DRAFT', 1), (u(501), u(100), u(300), 'CAN', 1), (u(502), u(100), u(301), 'HBL_DRAFT', 1);

set check_function_bodies = off;
\ir live-3800.sql
set check_function_bodies = on;
\ir ../../supabase/migrations/3800_portal_pay_now_and_hbl_by_mail.sql
\ir ../../supabase/proofs/3800_proof.sql

create function public.who(n int) returns void language sql as $$ select set_config('t.uid', public.u(n)::text, false) $$;
create function public.ok(what text, yes boolean) returns void language plpgsql as $$ begin if yes is not true then raise exception 'FAIL %', what; end if; raise notice 'PASS %', what; end $$;
create function public.refused(what text, q text, like_ text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then
    if sqlerrm not ilike '%' || like_ || '%' then raise exception 'FAIL % gave: %', what, sqlerrm; end if; raise notice 'PASS % (%)', what, sqlerrm; return; end;
  raise exception 'FAIL % was allowed', what; end $$;
create function public.pay(items text, ref text default 'UTR1234567', d date default current_date - 1, proof text default null) returns text language sql as $$
  select format('select public.rks_portal_report_payments(%L::jsonb, %L, %L, %L)', items, d, ref, proof) $$;
create function public.it(n int, a numeric) returns text language sql as $$ select format('{"invoice":"%s","amount":%s}', public.u(n), a) $$;

-- bank details
select who(11); select ok('customer Admin sees the bank', rks_portal_bank() -> 'inr' ->> 'account' = '000111' and rks_portal_bank() -> 'usd' ->> 'account' = '000222' and rks_portal_bank() ->> 'beneficiary' = 'Demo Co');
select who(12); select ok('customer Operations sees no bank', rks_portal_bank() is null); select ok('nor any amount', not exists (select 1 from rks_portal_payable()));
select who(4); select ok('staff do not use the portal call', rks_portal_bank() is null);
-- what is left to pay
select who(11);
select ok('part payment is taken off', (select balance = 600 and payable from rks_portal_payable() where id = u(401)));
select ok('credit note cannot be paid', (select not payable from rks_portal_payable() where id = u(405)));
select ok('no other customer''s invoice', not exists (select 1 from rks_portal_payable() where id = u(403)));
-- refusals leave nothing behind
select refused('another customer''s invoice', pay('[' || it(401, 600) || ',' || it(403, 700) || ']'), 'not found');
select refused('dollar with rupee', pay('[' || it(401, 600) || ',' || it(404, 90) || ']'), 'separately');
select refused('more than is left', pay('[' || it(402, 500) || ',' || it(401, 601) || ']'), 'more than what is left');
select refused('credit note', pay('[' || it(405, 50) || ']'), 'credit note');
select refused('same invoice twice', pay('[' || it(401, 100) || ',' || it(401, 100) || ']'), 'twice');
select refused('short UTR', pay('[' || it(401, 600) || ']', '123'), 'UTR');
select refused('future date', pay('[' || it(401, 600) || ']', 'UTR1234567', current_date + 3), 'date');
select refused('zero', pay('[' || it(401, 0) || ']'), 'amount');
select refused('nothing chosen', pay('[]'), 'at least one');
select refused('proof of another invoice', pay('[' || it(401, 600) || ']', 'UTR1234567', current_date, u(100) || '/payment-proofs/' || u(406) || '/x.pdf'), 'proof');
select ok('nothing was saved by a refused report', not exists (select 1 from invoices where reported_at is not null) and not exists (select 1 from notifications));
-- the call for one invoice of an older page: the same checks, and it cannot write over a report
select refused('older call: more than is left', format('select rks_portal_report_payment(%L, current_date, 9999999, %L)', u(402), 'UTR9999999'), 'more than what is left'); select refused('older call: a short UTR', format('select rks_portal_report_payment(%L, current_date, 500, %L)', u(402), 'zzzz'), 'full UTR');
select refused('older call: a credit note', format('select rks_portal_report_payment(%L, current_date, 50, %L)', u(405), 'UTR9999999'), 'credit note'); select refused('older call: another customer''s', format('select rks_portal_report_payment(%L, current_date, 50, %L)', u(403), 'UTR9999999'), 'not found');
-- receipts
select ok('receipts of their own invoices', (select count(*) = 1 and bool_and(invoice_no = 'A1' and booking_ref = 'DEMO1' and amount = 400) from portal_receipts()));
select who(12); select ok('no receipts for a login that sees no invoices', not exists (select 1 from portal_receipts())); select who(21); select ok('nor for another customer', not exists (select 1 from portal_receipts())); select who(1); select ok('staff do not use it', not exists (select 1 from portal_receipts()));
select who(12); select refused('customer Operations', pay('[' || it(401, 600) || ']'), 'cannot report');
select who(1); select refused('staff', pay('[' || it(401, 600) || ']'), 'cannot report');
select refused('the closed month still holds for any other change', format('update invoices set grand_total = 1 where id = %L', u(402)), 'closed period');
-- one UTR for two invoices, one of them on a closed booking and in a closed month
select who(11); do $$ begin execute pay('[' || it(401, 600) || ',' || it(402, 500) || ']', ' UTR1234567 ', current_date - 1, u(100) || '/payment-proofs/' || u(401) || '/x.pdf'); end $$;
select ok('both carry the UTR', (select count(*) = 2 and sum(reported_amount) = 1100 from invoices where reported_reference = 'UTR1234567' and paid_at is null));
select ok('the switches are off again', coalesce(current_setting('app.booking_close', true), '') = '' and coalesce(current_setting('app.payment_report', true), '') = '');
select ok('admin and finance get one notice each', (select count(*) = 2 and bool_and(body like 'INR 1,100.00%A1, A2%') from notifications where type = 'payment_reported'));
select ok('shows as sent', (select report_open and not payable and reported_reference = 'UTR1234567' from rks_portal_payable() where id = u(401)));
select refused('told twice', pay('[' || it(401, 600) || ']'), 'already told'); select refused('nor through the older call', format('select rks_portal_report_payment(%L, current_date, 700, %L)', u(401), 'OTHER12345'), 'already told');
-- Finance records part of it: the rest can be paid again
insert into invoice_receipts (invoice_id, received_on, amount) values (u(401), current_date, 200);
select ok('after a receipt the rest is open again', (select balance = 400 and payable and not report_open from rks_portal_payable() where id = u(401)));
-- Finance cannot find the money
select who(3); select refused('documentation cannot reject', format('select rks_payment_report_reject(%L, %L)', u(406), 'wrong UTR'), 'Only Finance');
select who(11); select refused('customer cannot reject', format('select rks_payment_report_reject(%L, %L)', u(406), 'wrong UTR'), 'Only Finance');
do $$ begin execute pay('[' || it(406, 300) || ']', 'WRONG12345'); end $$;
select who(2); select refused('reason needed', format('select rks_payment_report_reject(%L, %L)', u(406), ''), 'Say what');
select rks_payment_report_reject(u(406), 'No credit with this UTR.');
select ok('5: a login that sees no invoices hears nothing of it', not exists (select 1 from notifications n join portal_accounts a on a.user_id = n.user_id where n.type = 'payment_not_found' and a.portal_role not in ('Admin', 'Accounts')) and exists (select 1 from portal_accounts a where a.party_id = u(200) and a.portal_role not in ('Admin', 'Accounts')));
select ok('customer is told, with the UTR', exists (select 1 from notifications where type = 'payment_not_found' and body like '%WRONG12345%No credit%'));
select who(11); select ok('and can pay again', (select payable from rks_portal_payable() where id = u(406)));
select who(2); select rks_payment_report_reject(u(402), 'No credit with this UTR.'); select who(11);
select ok('Finance can send back one on a closed booking and month', (select payable from rks_portal_payable() where id = u(402)));

-- HBL draft
select who(3);
select refused('our approval waits for the customer', format('select approve_ff_doc_file(%L, true)', u(500)), 'has not approved');
do $$ begin perform approve_ff_doc_file(u(501), true); end $$; select ok('other documents are not touched by the rule', (select approved_at is not null from ff_doc_files where id = u(501)));
select who(4); select refused('needs access', format('select rks_hbl_draft_mail_tick(%L, true)', u(500)), 'access');
select who(11); select refused('customer cannot tick', format('select rks_hbl_draft_mail_tick(%L, true)', u(500)), 'access');
select who(3);
select refused('not on another document', format('select rks_hbl_draft_mail_tick(%L, true)', u(501)), 'Only an HBL draft');
select refused('closed booking', format('select rks_hbl_draft_mail_tick(%L, true)', u(502)), 'closed');
select refused('nothing to take off', format('select rks_hbl_draft_mail_tick(%L, false)', u(500)), 'no mail tick');
insert into ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version, sent_at) values (u(100), u(300), u(500), 1, now() - interval '2 days');
select refused('still waiting', format('select approve_ff_doc_file(%L, true)', u(500)), 'has not approved');
do $$ begin perform rks_hbl_draft_mail_tick(u(500), true); perform rks_hbl_draft_mail_tick(u(500), true); end $$;
select ok('the tick lands on the waiting round, once', (select count(*) = 1 and bool_and(status = 'Approved' and decided_via = 'Mail' and recorded_by_name = 'Docs' and decided_by_party = 'Demo Customer') from ff_hbl_draft_reviews));
do $$ begin perform approve_ff_doc_file(u(500), true); end $$;
select ok('now we can approve', (select approved_by_name = 'Docs' from ff_doc_files where id = u(500)));
do $$ begin perform rks_hbl_draft_mail_tick(u(500), false); end $$;
select ok('tick off takes our approval back', (select approved_at is null from ff_doc_files where id = u(500)) and not exists (select 1 from ff_hbl_draft_reviews where status <> 'Withdrawn'));
-- answers on the portal
do $$ begin perform rks_hbl_draft_mail_tick(u(500), true); perform approve_ff_doc_file(u(500), true); perform rks_send_hbl_draft_to_portal(u(500)); end $$;
select ok('showing an approved draft does not ask again', not exists (select 1 from ff_hbl_draft_reviews where status = 'Waiting') and (select approved_at is not null and visible_to_portal from ff_doc_files where id = u(500)));
insert into ff_hbl_draft_reviews (id, tenant_id, ff_shipment_id, doc_file_id, version, sent_at) values (u(600), u(100), u(300), u(500), 1, clock_timestamp());
select who(11); do $$ begin perform rks_portal_decide_hbl_draft(u(600), false, 'Wrong port'); end $$;
select ok('a correction on the portal takes our approval back', (select approved_at is null from ff_doc_files where id = u(500)));
select refused('customer cannot approve for us', format('select approve_ff_doc_file(%L, true)', u(500)), 'access');
select who(3); select refused('a correction is not an approval', format('select approve_ff_doc_file(%L, true)', u(500)), 'has not approved');
select refused('a corrected draft is not ticked again: a new one is uploaded', format('select rks_hbl_draft_mail_tick(%L, true)', u(500)), 'corrected draft first');
insert into ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version, sent_at, status) values (u(100), u(300), u(500), 1, clock_timestamp(), 'Approved');
select refused('a portal yes cannot be unticked', format('select rks_hbl_draft_mail_tick(%L, false)', u(500)), 'no mail tick');

-- 3801: the customer's PDF
\ir ../../supabase/migrations/3801_portal_invoice_pdf.sql
\ir ../../supabase/proofs/3801_proof.sql
insert into invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind, locked_at, invoice_date) values (u(410), u(100), 'PF1', u(301), u(200), 800, 'Proforma', null, date '2020-01-10');
insert into approved values (u(410), 800);
create function put(n text) returns void language plpgsql as $$ begin set local role authenticated; insert into storage.objects values ('booking-documents', n); reset role; end $$;
create function want(n int) returns text language sql as $$ select path from public.rks_portal_pdf_wanted(array[public.u(n)]) $$;
select who(3); select ok('documentation is asked for nothing', want(410) is null);
select who(11); select ok('nor is the customer', want(410) is null); select ok('no PDF yet', (select not has_pdf from rks_portal_invoices() where id = u(410)));
select who(2); select set_config('t.path', want(410), false); select ok('Finance is asked for the copy', current_setting('t.path') like u(301) || '/portal-invoices/' || u(410) || '/%.pdf');
select refused('not another file name', format('select put(%L)', u(301) || '/portal-invoices/' || u(410) || '/x.pdf'), 'row-level security');
select refused('nothing uploaded', format('select rks_portal_pdf_keep(%L, %L)', u(410), current_setting('t.path')), 'did not arrive');
select who(11); select refused('customer cannot save one', format('select put(%L)', current_setting('t.path')), 'row-level security');
select refused('customer cannot keep one', format('select rks_portal_pdf_keep(%L, %L)', u(410), current_setting('t.path')), 'access');
select who(2); select put(current_setting('t.path')); select ok('kept, on a closed booking and month', rks_portal_pdf_keep(u(410), current_setting('t.path'))); select ok('nothing more is wanted', want(410) is null);
select who(11); select ok('the customer can open it', (select has_pdf from rks_portal_invoices() where id = u(410)) and (select pdf_path = current_setting('t.path') from portal_invoice_file(u(410))));
select who(21); select ok('another customer cannot', not exists (select 1 from portal_invoice_file(u(410))));
-- the proforma is changed after approval, approved again, then made a Tax Invoice
select who(1); select set_config('app.payment_report', '1', false); update invoices set grand_total = 900 where id = u(410);
select who(11); select ok('a changed proforma leaves the portal until it is approved', not exists (select 1 from rks_portal_invoices() where id = u(410)));
select who(2); select ok('and no copy is made of it', want(410) is null); insert into approved values (u(410), 900);
select who(11); select ok('approved again: back, without the old PDF', (select not has_pdf and amount = 900 from rks_portal_invoices() where id = u(410)) and (select pdf_path is null from portal_invoice_file(u(410))));
select who(2); select ok('a new copy is wanted', want(410) <> current_setting('t.path')); select ok('the old one is not taken', not rks_portal_pdf_keep(u(410), current_setting('t.path')));
select set_config('t.path', want(410), false); select put(want(410)); select rks_portal_pdf_keep(u(410), want(410));
select who(1); update invoices set doc_kind = 'Tax Invoice', locked_at = now(), invoice_no = 'TI1' where id = u(410); select set_config('app.payment_report', '', false);
select who(2); select ok('as a Tax Invoice it needs its own copy', want(410) <> current_setting('t.path'));
update invoices set pdf_path = 'x/hand.pdf' where id = u(401); select ok('a PDF attached by hand is left alone', want(401) is null);
select who(11); select ok('and still opens', (select pdf_path = 'x/hand.pdf' from portal_invoice_file(u(401)))); select who(3);
\ir rules-db.sql
\ir ../../supabase/migrations/3801_undo.sql
select ok('3801 undone', to_regprocedure('public.rks_portal_pdf_wanted(uuid[])') is null and not exists (select 1 from invoices where pdf_path like '%portal-invoices%') and not exists (select 1 from _functions_before where migration = 3801));

\ir ../../supabase/migrations/3800_undo.sql
do $$ begin perform approve_ff_doc_file(u(500), true); end $$;
select ok('undo puts the old functions back', (select approved_at is not null from ff_doc_files where id = u(500)) and to_regprocedure('public.rks_portal_bank()') is null and to_regprocedure('public.portal_receipts()') is not null and (select array_agg(migration) = array[3756] from _functions_before));
\echo pay-db ok
