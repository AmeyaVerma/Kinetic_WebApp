-- A second run stops here and changes nothing; 3800_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3800 and signature = '(done)') then raise exception '3800 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- Our files are written on top of the ERP's 3500 to 3758. Without those they would run, and the ERP files would stop half way later.
do $erp$ begin if not exists (select 1 from public._functions_before where migration = 3756 and signature = '(done)') then raise exception '3800: run the ERP files 3500 to 3758 first (docs/release/claude-rks-portal-new-ui.md). Nothing was changed.'; end if; end $erp$;
-- 3800 (Siddharth, 26 Dec 2026): customer portal "Pay now" and the HBL draft answer by mail.
-- 1. Pay now: the customer sees our bank details, pays by bank transfer, then gives one UTR for one or several invoices. No gateway, and nothing
--    here marks an invoice paid: Finance checks the bank and records the receipt as before. Finance gets a bell notice.
-- 2. HBL draft: until customers use the portal they answer by mail, so staff tick "Customer confirmed on mail". On RKS a draft is approved in the ERP only
--    after the customer approved it (portal or mail).
insert into public._functions_before (migration, signature, body)
select 3800, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('rks_portal_report_payment', 'approve_ff_doc_file', 'rks_hbl_draft_reviews', 'tg_period_lock', 'rks_portal_decide_hbl_draft', 'rks_send_hbl_draft_to_portal') on conflict do nothing;

-- 1. Pay now ---------------------------------------------------------------------------------------------------------
-- A customer's report still waits for Finance: made, not paid, and no receipt recorded since.
create or replace function public._portal_report_open(p_inv uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices i where i.id = p_inv and i.reported_at is not null and i.paid_at is null
    and not exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.created_at > i.reported_at))
$$;
revoke all on function public._portal_report_open(uuid) from public, anon, authenticated;

-- What is left to pay on each invoice the customer already sees (part payments, TDS and credit notes taken off).
create or replace function public.rks_portal_payable()
returns table(id uuid, balance numeric, payable boolean, settled_on date, report_open boolean, reported_on date, reported_amount numeric, reported_reference text)
language sql stable security definer set search_path to 'public' as $$
  select i.id, b.bal, b.bal > 0.005 and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note') and not o.open,
         case when b.bal <= 0.005 then coalesce((select max(r.received_on) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null), i.paid_at::date) end,
         o.open, case when o.open then i.reported_paid_on end, case when o.open then i.reported_amount end, case when o.open then i.reported_reference end
    from public.rks_portal_invoices() x join public.invoices i on i.id = x.id
   cross join lateral (select case when i.paid_at is not null then 0 else coalesce(public._invoice_balance(i.id), 0) end bal) b
   cross join lateral (select public._portal_report_open(i.id) open) o
$$;

-- Our bank details, from Settings (the same ones printed on the invoice); the dollar account from the bank master. Only for logins that see invoices.
create or replace function public.rks_portal_bank() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); c record; u record; v_usd jsonb;
begin
  if public.rks_portal_party() is null or not public.portal_role_can('accounts') then return null; end if;
  select s.legal_name, s.bank_name, s.bank_account, s.bank_ifsc into c from public.company_settings s where s.tenant_id = v_t limit 1;
  select coalesce(b.usd_bank_name, b.name) bank, b.usd_account_no acc, b.usd_swift swift into u from public.master_banks b
   where b.tenant_id = v_t and b.active and nullif(btrim(b.usd_account_no), '') is not null order by b.is_default desc limit 1;
  if found then v_usd := jsonb_build_object('bank', u.bank, 'account', u.acc, 'swift', u.swift); end if;
  return jsonb_build_object('beneficiary', c.legal_name,
    'inr', case when nullif(btrim(c.bank_account), '') is not null then jsonb_build_object('bank', c.bank_name, 'account', c.bank_account, 'ifsc', c.bank_ifsc) end,
    'usd', v_usd);
end $$;

-- One transfer, one UTR, one or several invoices of one currency. All or nothing.
create or replace function public.rks_portal_report_payments(p_items jsonb, p_paid_on date, p_reference text, p_proof_path text default null)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_ref text := btrim(coalesce(p_reference, '')); v_today date := (now() at time zone 'Asia/Kolkata')::date;
        v_ids uuid[]; v_n int; v_cur text[]; v_total numeric; v_party text; v_list text; v_link text; e record; u record; i public.invoices%rowtype; v_bal numeric;
begin
  if public.rks_portal_party() is null or not public.portal_role_can('accounts') then
    raise exception 'Your login cannot report payments. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Choose at least one invoice.' using errcode = 'check_violation'; end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'Choose 100 invoices or fewer.' using errcode = 'check_violation'; end if;
  if p_paid_on is null or p_paid_on > v_today or p_paid_on < v_today - 365 then raise exception 'Enter the date you paid.' using errcode = 'check_violation'; end if;
  if v_ref !~ '^[A-Za-z0-9/_ -]{6,60}$' then raise exception 'Enter the full UTR or cheque number.' using errcode = 'check_violation'; end if;
  select array_agg(public.try_uuid(x ->> 'invoice')), count(distinct x ->> 'invoice') into v_ids, v_n from jsonb_array_elements(p_items) x;
  if v_n <> cardinality(v_ids) then raise exception 'The same invoice is chosen twice.' using errcode = 'check_violation'; end if;
  -- lock first, then check, so two people of the same customer cannot report the same invoice at once
  perform 1 from public.invoices where id = any (v_ids) order by id for update;
  if (select count(*) from public.rks_portal_invoices() x where x.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'That invoice was not found.' using errcode = 'no_data_found'; end if;
  select array_agg(distinct coalesce(x.currency, 'INR')) into v_cur from public.invoices x where x.id = any (v_ids);
  if cardinality(v_cur) > 1 then raise exception 'Pay rupee and dollar invoices separately.' using errcode = 'check_violation'; end if;
  if p_proof_path is not null and not exists (select 1 from unnest(v_ids) z where p_proof_path like v_t::text || '/payment-proofs/' || z::text || '/%') then
    raise exception 'The proof file is not stored for this invoice.' using errcode = 'check_violation'; end if;

  -- a closed booking or month is locked for changes; a report changes no figure on it. Transaction-only, and put back below.
  perform set_config('app.booking_close', '1', true), set_config('app.payment_report', '1', true);
  for e in select public.try_uuid(x ->> 'invoice') id, round((x ->> 'amount')::numeric, 2) amt from jsonb_array_elements(p_items) x loop
    select * into i from public.invoices where id = e.id;
    if i.doc_kind not in ('Proforma', 'Tax Invoice', 'Debit Note') then raise exception 'A credit note is not paid.' using errcode = 'restrict_violation'; end if;
    if i.paid_at is not null then raise exception 'Invoice % is already paid.', coalesce(i.zoho_invoice_number, i.invoice_no) using errcode = 'restrict_violation'; end if;
    if public._portal_report_open(i.id) then raise exception 'You have already told us about the payment for %. We are checking it.', coalesce(i.zoho_invoice_number, i.invoice_no) using errcode = 'restrict_violation'; end if;
    v_bal := public._invoice_balance(i.id);
    if e.amt is null or e.amt <= 0 then raise exception 'Enter the amount you paid for %.', coalesce(i.zoho_invoice_number, i.invoice_no) using errcode = 'check_violation'; end if;
    if e.amt > v_bal + 0.005 then raise exception 'The amount for % is more than what is left to pay (%).', coalesce(i.zoho_invoice_number, i.invoice_no), to_char(v_bal, 'FM999999990.00') using errcode = 'check_violation'; end if;
    update public.invoices set reported_paid_on = p_paid_on, reported_amount = e.amt, reported_reference = v_ref, reported_proof_path = p_proof_path,
           reported_at = clock_timestamp(), reported_by = auth.uid() where id = e.id;
  end loop;
  perform set_config('app.booking_close', '', true), set_config('app.payment_report', '', true);

  -- the people who record receipts get one notice for the whole transfer
  select sum(x.reported_amount), string_agg(coalesce(x.zoho_invoice_number, x.invoice_no), ', ' order by x.invoice_no) into v_total, v_list from public.invoices x where x.id = any (v_ids);
  select '/freight/' || x.ff_shipment_id || '?tab=invoicing' into v_link from public.invoices x where x.id = any (v_ids) and x.ff_shipment_id is not null order by x.invoice_no limit 1;
  select coalesce(p.display_name, p.legal_name) into v_party from public.parties p where p.id = public.rks_portal_party();
  for u in select distinct m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
            where m.tenant_id = v_t and coalesce(p.status, 'Active') = 'Active' and public.access_new(v_t, m.user_id, m.role, 'acc.receipts.use') loop
    perform public.notify_user(v_t, u.user_id, 'payment_reported', 'Customer says paid: ' || coalesce(v_party, 'customer'),
      v_cur[1] || ' ' || to_char(v_total, 'FM999,999,999,990.00') || ' · UTR ' || v_ref || ' · ' || left(v_list, 200) || '. Check the bank, then record the payment.', v_link);
  end loop;
  return cardinality(v_ids);
end $$;

-- The call for one invoice of a page that was not reloaded: the same checks, or it would write over the UTR that Finance is checking.
create or replace function public.rks_portal_report_payment(p_invoice uuid, p_paid_on date, p_amount numeric, p_reference text, p_proof_path text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.rks_portal_report_payments(jsonb_build_array(jsonb_build_object('invoice', p_invoice, 'amount', p_amount)), p_paid_on, p_reference, p_proof_path);
end $$;

-- What we have received, on the invoices this login sees. Nothing of a voided receipt, and none of our notes.
create or replace function public.portal_receipts()
returns table(id uuid, invoice_no text, booking_ref text, received_on date, currency text, amount numeric, tds_amount numeric, mode text, reference text)
language sql stable security definer set search_path to 'public' as $$
  select r.id, x.invoice_no, x.booking_ref, r.received_on, r.currency, r.amount, r.tds_amount, r.mode, r.reference
    from public.rks_portal_invoices() x join public.invoice_receipts r on r.invoice_id = x.id
   where r.voided_at is null and not coalesce(r.is_test, false) order by r.received_on desc, r.created_at desc
$$;

-- Staff: the money is not in our bank (wrong UTR, transfer failed). The invoice goes back to "To pay" on the portal and the customer is told.
create or replace function public.rks_payment_report_reject(p_invoice uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_why text := btrim(coalesce(p_reason, '')); u uuid;
begin
  if coalesce(public.auth_role(), '') in ('', 'customer', 'agent') or not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then
    raise exception 'Only Finance and Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  if length(v_why) < 3 then raise exception 'Say what is wrong, so the customer can put it right.' using errcode = 'check_violation'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() for update;
  if not found or i.reported_at is null then raise exception 'There is no payment report on this invoice.' using errcode = 'no_data_found'; end if;
  if i.paid_at is not null then raise exception 'This invoice is already paid.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.booking_close', '1', true), set_config('app.payment_report', '1', true);
  update public.invoices set reported_paid_on = null, reported_amount = null, reported_reference = null, reported_proof_path = null, reported_at = null, reported_by = null where id = i.id;
  perform set_config('app.booking_close', '', true), set_config('app.payment_report', '', true);
  if i.party_id is not null and i.published_to_portal then
    -- only the logins that see invoices (Admin, Accounts)
    for u in select distinct pa.user_id from public.portal_accounts pa where pa.tenant_id = i.tenant_id and pa.kind = 'customer' and pa.party_id = i.party_id and coalesce(pa.portal_role, 'Admin') in ('Admin', 'Accounts') loop
      perform public.portal_notify(i.tenant_id, u, 'payment_not_found', 'We could not find your payment for ' || coalesce(i.zoho_invoice_number, i.invoice_no),
        'UTR ' || coalesce(i.reported_reference, '-') || ': ' || left(v_why, 300) || ' Please check it and tell us again.', '/invoices');
    end loop;
  end if;
end $$;

-- 2. HBL draft: "Customer confirmed on mail", a tick ------------------------------------------------------------------------
alter table public.ff_hbl_draft_reviews add column if not exists decided_via text check (decided_via in ('Portal', 'Mail')), add column if not exists recorded_by_name text;
comment on column public.ff_hbl_draft_reviews.decided_via is 'Mail: staff ticked that the customer confirmed on mail (recorded_by_name). Null or Portal: the customer answered on the portal.';

drop function if exists public.rks_hbl_draft_reviews(uuid);
create function public.rks_hbl_draft_reviews(p_ff uuid)
returns table(id uuid, doc_file_id uuid, version integer, sent_at timestamptz, sent_by_name text, status text, decided_at timestamptz, decided_by_name text,
              decided_by_party text, correction text, withdrawn_at timestamptz, withdrawn_by_name text, decided_via text, recorded_by_name text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if public.auth_role() in ('customer', 'agent') or not public.can_read_ff() then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  return query
  select r.id, r.doc_file_id, r.version, r.sent_at, r.sent_by_name, r.status, r.decided_at, r.decided_by_name, r.decided_by_party,
         r.correction, r.withdrawn_at, r.withdrawn_by_name, r.decided_via, r.recorded_by_name
    from public.ff_hbl_draft_reviews r
   where r.ff_shipment_id = p_ff and r.tenant_id = v_t
   order by r.sent_at desc;
end $$;

create or replace function public.rks_hbl_draft_mail_tick(p_file uuid, p_confirmed boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
declare f public.ff_doc_files%rowtype; r public.ff_hbl_draft_reviews%rowtype; v_t uuid := public.auth_tenant_id(); v_me text; v_id uuid; v_party text;
begin
  if coalesce(public.auth_role(), '') in ('', 'customer', 'agent') or not public.acc_gate('rb.documents.share_portal.use', false) then
    raise exception 'You do not have access to tick this. Ask an Admin to tick "Share a document with the customer portal" for you.' using errcode = 'insufficient_privilege'; end if;
  select * into f from public.ff_doc_files where id = p_file and tenant_id = v_t and deleted_at is null for update;
  if not found then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if f.slot <> 'HBL_DRAFT' then raise exception 'Only an HBL draft is confirmed by the customer.' using errcode = 'restrict_violation'; end if;
  if f.status = 'Superseded' then raise exception 'There is a newer HBL draft. Tick that one.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_confirmed, false) and exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = f.ff_shipment_id and d.slot = 'HBL_DRAFT' and d.version > f.version and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then
    raise exception 'There is a newer HBL draft. Tick that one.' using errcode = 'restrict_violation'; end if;
  if public.ff_booking_locked(f.ff_shipment_id) and public.auth_role() <> 'admin' then raise exception 'This booking is closed. Only an Admin can change it.' using errcode = 'restrict_violation'; end if;
  select coalesce(p.name, p.email, 'Staff') into v_me from public.profiles p where p.id = auth.uid();
  select * into r from public.ff_hbl_draft_reviews x where x.doc_file_id = f.id and x.tenant_id = v_t and x.status <> 'Withdrawn' order by x.sent_at desc limit 1 for update;
  if coalesce(p_confirmed, false) then
    if r.status = 'Approved' then return; end if;
    if r.status = 'Correction' and public.is_rks_tenant(v_t) then raise exception 'The customer asked for a correction on this draft. Upload the corrected draft first.' using errcode = 'restrict_violation'; end if;
    if r.status = 'Waiting' then v_id := r.id;
    else
      insert into public.ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version, sent_by, sent_by_name, status, sent_at)
      values (v_t, f.ff_shipment_id, f.id, f.version, auth.uid(), v_me, 'Approved', clock_timestamp()) returning id into v_id;
    end if;
    select coalesce(p.display_name, p.legal_name) into v_party from public.ff_shipments s join public.parties p on p.id = coalesce(s.booking_party_id, public.try_uuid(s.customer_id)) where s.id = f.ff_shipment_id;
    update public.ff_hbl_draft_reviews set status = 'Approved', decided_at = now(), decided_by = auth.uid(), decided_by_name = coalesce(v_party, 'Customer'), decided_by_party = v_party,
           correction = null, decided_via = 'Mail', recorded_by_name = v_me where id = v_id;
    -- an older draft that still waits on the portal is not asked any more
    update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = v_me where ff_shipment_id = f.ff_shipment_id and tenant_id = v_t and id <> v_id and status = 'Waiting';
  else
    -- only a tick is taken off; an answer the customer gave on the portal stays theirs
    if r.status is distinct from 'Approved' or r.decided_via is distinct from 'Mail' then raise exception 'There is no mail tick to take off.' using errcode = 'restrict_violation'; end if;
    update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now(), withdrawn_by_name = v_me where id = r.id;
    if f.approved_at is not null then
      perform set_config('app.booking_close', '1', true);
      update public.ff_doc_files set approved_at = null, approved_by_name = null where id = f.id;
      perform set_config('app.booking_close', '', true);
    end if;
  end if;
end $$;

-- Changes inside existing functions. Each looks for one exact line of the live body and stops the whole update if it is not there exactly once.
do $x$
declare c record; d text; n int;
begin
  for c in select * from (values
    -- our approval of an RKS HBL draft waits for the customer's
    ('approve_ff_doc_file', $a$  select name into v_me from public.profiles where id = auth.uid();$a$, $b$  -- 3800: on RKS the customer approves the HBL draft first (portal or mail)
  if p_approved and f.slot = 'HBL_DRAFT' and public.is_rks_tenant(f.tenant_id)
     and coalesce((select r.status from public.ff_hbl_draft_reviews r where r.doc_file_id = f.id and r.status <> 'Withdrawn' order by r.sent_at desc limit 1), '') <> 'Approved' then
    raise exception 'The customer has not approved this HBL draft yet. Tick "Customer confirmed on mail" first.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();$b$),
    -- a correction asked on the portal takes our approval back
    ('rks_portal_decide_hbl_draft', $a$  select * into f from public.ff_shipments where id = r.ff_shipment_id;$a$, $b$  if not p_approve then -- 3800
    perform set_config('app.booking_close', '1', true);
    update public.ff_doc_files set approved_at = null, approved_by_name = null where id = r.doc_file_id and approved_at is not null;
    perform set_config('app.booking_close', '', true);
  end if;
  select * into f from public.ff_shipments where id = r.ff_shipment_id;$b$),
    -- showing a draft the customer already approved does not ask them again
    ('rks_send_hbl_draft_to_portal', $a$  if v_id is not null then return v_id; end if;$a$, $b$  if v_id is not null then return v_id; end if;
  select x.id into v_id from (select r.id, r.status from public.ff_hbl_draft_reviews r where r.doc_file_id = p_file and r.status <> 'Withdrawn' order by r.sent_at desc limit 1) x where x.status = 'Approved'; -- 3800
  if v_id is not null then return v_id; end if;
  if public.is_rks_tenant(v_t) and coalesce((select r.status from public.ff_hbl_draft_reviews r where r.doc_file_id = p_file and r.status <> 'Withdrawn' order by r.sent_at desc limit 1), '') = 'Correction' then
    raise exception 'The customer asked for a correction on this draft. Upload the corrected draft first.' using errcode = 'restrict_violation'; end if;$b$),
    -- a payment report touches only the reported_ columns, so a closed month does not stop it
    ('tg_period_lock', $a$  if tg_table_name = 'invoices' then$a$, $b$  if tg_table_name = 'invoices' and tg_op = 'UPDATE' and coalesce(current_setting('app.payment_report', true), '') = '1' then return new; end if; -- 3800
  if tg_table_name = 'invoices' then$b$)
  ) v(fn, a, b) loop
    select count(*), max(pg_get_functiondef(p.oid)) into n, d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = c.fn;
    if n <> 1 or length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception '3800: % is not as expected', c.fn; end if;
    execute replace(d, c.a, c.b);
  end loop;
end $x$;

do $g$ declare s text; begin
  foreach s in array array['rks_portal_payable()', 'portal_receipts()', 'rks_portal_bank()', 'rks_portal_report_payments(jsonb,date,text,text)', 'rks_payment_report_reject(uuid,text)',
                           'rks_hbl_draft_reviews(uuid)', 'rks_hbl_draft_mail_tick(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', s);
    execute format('grant execute on function public.%s to authenticated', s);
  end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (3800, '(done)', 'select 1');
notify pgrst, 'reload schema';
