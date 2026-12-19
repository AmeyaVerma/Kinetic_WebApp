-- 1520 (Siddharth, 19 Dec 2026, change 2 of the 11 approved at 6:58 AM IST; RKS and Kinetic both, tenant-scoped).
--   His words (18 Dec): "there should be a system to check tds, tds certificates is a must, tax invoices shouldnt be made without tds
--   certificates (only if the customer has cut tds and paid), you can know it from the amount paid by them" and "No tax invoice will
--   viewed/made or downloaed till TDS letter is uploaded for the same."
--   Approved spec: receipt short by about the TDS rate on the taxable amount (party's TDS section, +/- Rs 10) = "TDS deducted"; then the
--   tax invoice cannot be made, viewed or downloaded until the customer's TDS letter is uploaded on that job ("Waiting for TDS letter").
--   Full payment = no block. Form 16A tracked quarterly in Finance, reminder 15 days after the quarter's filing date if missing.
--   Any other short amount is a normal part payment.
--
--   1. A receipt can now be recorded on a Proforma too (customers pay against the proforma, before the tax invoice exists). The Proforma
--      row becomes the Tax Invoice (create_tax_invoice keeps the same id), so its receipts carry over. A Proforma is never marked Paid;
--      when the Tax Invoice is created and the receipts already settle it, it is created as Paid.
--   2. record_receipt finds TDS by itself: when cash is entered with no TDS, and what is left unpaid is within Rs 10 of the TDS rate on
--      the taxable amount (subtotal, before GST) for the party's TDS section, that rest is recorded as TDS (tds_auto = true).
--      Rates: 194C 1% or 2%, 194J 2% or 10%, 194H 2%, 194I 2% or 10%, 194Q 0.1%; 195 and "No TDS" never match; a party with no section
--      is treated as 194C (freight and handling). Any other short amount stays a part payment.
--   3. TDS letter: ff_doc_files slot TDS_LETTER on the booking (add_tds_letter: Finance into the receipts folder, document uploaders into
--      the booking folder). A job is "Waiting for TDS letter" while any live sales invoice on it has a live receipt with TDS and no
--      TDS letter is on the job. create_tax_invoice refuses then; invoice_tds_block(p_invoice) tells the screens (PDF view, download, the
--      editor) to hold a Tax Invoice back. Reusable: tds_letter_pending(p_ff, p_booking) (yes/no, any staff of the company) and
--      tds_letters_pending() (the list, for change 10's "Docs missing" column).
--   4. Form 16A: tds_form16a (one row per customer, FY and quarter). tds_form16a_list(p_fy) lists every customer-quarter with TDS
--      (receipt date decides the quarter) and its due date: 15 Aug (Q1), 15 Nov (Q2), 15 Feb (Q3), 15 Jun (Q4), i.e. 15 days after the
--      quarter's TDS return date. save_form16a records it (Finance and Admin). The bell (rks_alerts, kind tds_form16a) reminds Finance
--      and Admin every week from the due date until it is in.
--   No profit, margin or cost is read or shown anywhere here.
-- No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1520_undo.sql.

-- 1) the TDS letter slot
alter table public.ff_doc_files drop constraint if exists ff_doc_files_slot_check;
alter table public.ff_doc_files add constraint ff_doc_files_slot_check check (slot = any (array['MBL', 'HBL', 'VGM', 'CLP', 'SHIPPING_BILL', 'DO', 'CAN',
  'FREIGHT_CERT', 'OFFLOADING_LETTER', 'CI_PL', 'SI', 'MSDS', 'AWB', 'HBL_DRAFT', 'DO_REQUEST', 'JOB_ORDER', 'MBL_DRAFT', 'LEO', 'BOOKING_COPY',
  'PRE_ALERT', 'LINE_FREIGHT_INV', 'LINE_LOCAL_INV', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV', 'PAYMENT_PROOF', 'BOOKING_REQUEST_MAIL',
  'INSURANCE_CERT', 'COO', 'PHYTO_CERT', 'LC', 'CRO_FILE', 'STEP_FILE', 'TDS_LETTER']));

alter table public.invoice_receipts add column if not exists tds_auto boolean not null default false;
comment on column public.invoice_receipts.tds_auto is 'The TDS on this receipt was found by record_receipt from a short payment (party TDS section, +/- Rs 10). 1520.';

-- 2) the rates a customer deducts, by its TDS section
create or replace function public.tds_rates_for_section(p_section text) returns numeric[]
language sql immutable set search_path to 'public' as $$
  select case coalesce(nullif(trim(p_section), ''), '194C')
    when '194C' then array[1, 2]::numeric[]
    when '194J' then array[2, 10]::numeric[]
    when '194H' then array[2]::numeric[]
    when '194I' then array[2, 10]::numeric[]
    when '194Q' then array[0.1]::numeric[]
    else array[]::numeric[] end
$$;

-- the matching rate when p_short (in the invoice currency) is the TDS on this invoice, else null
create or replace function public._tds_match(p_invoice uuid, p_short numeric) returns numeric
language plpgsql stable security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_sec text; v_tol numeric; r numeric;
begin
  select * into i from public.invoices where id = p_invoice;
  if not found or coalesce(p_short, 0) <= 0 or coalesce(i.subtotal, 0) <= 0 then return null; end if;
  select tds_section into v_sec from public.parties where id = i.party_id;
  -- Rs 10 either way, in the invoice's own currency
  v_tol := case when coalesce(i.currency, 'INR') = 'INR' or coalesce(i.total_inr, 0) = 0 or coalesce(i.grand_total, 0) = 0 then 10
                else 10 * i.grand_total / i.total_inr end;
  foreach r in array public.tds_rates_for_section(v_sec) loop
    if abs(p_short - round(i.subtotal * r / 100, 2)) <= v_tol then return r; end if;
  end loop;
  return null;
end $$;
revoke all on function public._tds_match(uuid, numeric) from public, anon, authenticated;

-- what the Receipts screen shows before saving: is the rest TDS?
create or replace function public.tds_short_check(p_invoice uuid, p_cash numeric) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_sec text; v_short numeric; v_rate numeric;
begin
  if not public.can_read_invoices() then return null; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then return null; end if;
  select tds_section into v_sec from public.parties where id = i.party_id;
  v_short := round(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id) - coalesce(p_cash, 0), 2);
  v_rate := public._tds_match(i.id, v_short);
  return jsonb_build_object('short', v_short, 'section', coalesce(nullif(trim(v_sec), ''), '194C (not set)'), 'taxable', i.subtotal,
    'match_rate', v_rate, 'tds', case when v_rate is null then null else v_short end,
    'expected', (select coalesce(jsonb_agg(jsonb_build_object('rate', r, 'tds', round(i.subtotal * r / 100, 2))), '[]'::jsonb) from unnest(public.tds_rates_for_section(v_sec)) r));
end $$;
revoke all on function public.tds_short_check(uuid, numeric) from public, anon;
grant execute on function public.tds_short_check(uuid, numeric) to authenticated;

-- 3) record_receipt: Proformas too, and TDS found from a short payment (rest of the function as before)
create or replace function public.record_receipt(p_invoice uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_tds numeric, p_tds_cert text, p_proof_path text, p_proof_name text, p_note text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare i public.invoices%rowtype; v_me text; v_total numeric; v_settled numeric; v_cash numeric := coalesce(p_amount, 0); v_tds numeric := coalesce(p_tds, 0); v_bal numeric; v_id uuid;
        v_short numeric; v_rate numeric; v_auto boolean := false; v_pf boolean;
begin
  if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then raise exception 'Only Finance and Admin record receipts.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() for update;
  if not found or i.deleted_at is not null then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  v_pf := i.type = 'AR' and i.doc_kind = 'Proforma' and coalesce(i.made_in_erp, false); -- 1520: a customer pays against the proforma
  if not v_pf and (i.type <> 'AR' or i.doc_kind not in ('Tax Invoice', 'Debit Note')) then raise exception 'Receipts are recorded against Proformas, Tax Invoices and Debit Notes only.' using errcode = 'restrict_violation'; end if;
  if coalesce(i.status, '') in ('Cancelled', 'Void') or (not v_pf and coalesce(i.status, '') = 'Draft') then raise exception 'A draft or cancelled invoice cannot take a receipt.' using errcode = 'restrict_violation'; end if;
  if p_on is null or p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The receipt date cannot be in the future.' using errcode = 'restrict_violation'; end if;
  if not v_pf and p_on < i.invoice_date then raise exception 'The receipt date cannot be before the invoice date.' using errcode = 'restrict_violation'; end if;
  if v_cash < 0 or v_tds < 0 or v_cash + v_tds <= 0 then raise exception 'Enter an amount received, or a TDS amount, above zero.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_mode, '') not in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other') then raise exception 'Choose how it was paid.' using errcode = 'restrict_violation'; end if;
  if p_mode <> 'Cash' and v_cash > 0 and coalesce(trim(p_reference), '') = '' then raise exception 'Enter the payment reference (UTR or cheque number).' using errcode = 'restrict_violation'; end if;
  if p_proof_path is not null and (split_part(p_proof_path, '/', 1) <> i.tenant_id::text or split_part(p_proof_path, '/', 2) <> 'receipts') then raise exception 'The proof file is not in the receipts folder.' using errcode = 'restrict_violation'; end if;
  v_total := coalesce(i.grand_total, i.total_inr, 0);
  v_settled := public._invoice_settled(i.id);
  -- 1520: cash with no TDS typed, and the rest is about the TDS on the taxable amount = TDS deducted
  if v_tds = 0 and v_cash > 0 then
    v_short := round(v_total - v_settled - v_cash, 2);
    v_rate := public._tds_match(i.id, v_short);
    if v_rate is not null then v_tds := v_short; v_auto := true; end if;
  end if;
  if v_settled + v_cash + v_tds > v_total + 0.005 then raise exception 'That is more than the balance due (%).', to_char(v_total - v_settled, 'FM999999990.00') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, tds_amount, tds_cert_ref, proof_path, proof_name, note, is_test, created_by_name, tds_auto)
  values (i.tenant_id, i.id, p_on, v_cash, i.currency, p_mode, nullif(trim(p_reference), ''), v_tds, nullif(trim(p_tds_cert), ''), p_proof_path, p_proof_name, nullif(trim(p_note), ''), coalesce(i.is_test, false), coalesce(v_me, 'Finance'), v_auto)
  returning id into v_id;
  v_bal := public._invoice_balance(i.id);
  if v_bal <= 0.005 and not v_pf then
    update public.invoices set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(v_me, 'Finance'), paid_approved_by = coalesce(v_me, 'Finance'), paid_reference = nullif(trim(p_reference), ''),
           paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
     where id = i.id;
  end if;
  return jsonb_build_object('receipt', v_id, 'balance', v_bal, 'paid', v_bal <= 0.005, 'tds', v_tds, 'tds_auto', v_auto, 'tds_rate', v_rate,
    'tds_letter_pending', v_tds > 0 and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id));
end $function$;
revoke all on function public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text) from public, anon;
grant execute on function public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text) to authenticated;

-- 4) the TDS letter rule, in one place (a job is an RKS/Kinetic freight booking, ff_shipments, or a Kinetic NVOCC booking, bookings)
create or replace function public._tds_job_cut(p_tenant uuid, p_ff uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select (p_ff is not null or p_booking is not null) and exists (
    select 1 from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
     where i.tenant_id = p_tenant and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and r.voided_at is null and r.tds_amount > 0
       and ((p_ff is not null and i.ff_shipment_id = p_ff) or (p_booking is not null and i.booking_id = p_booking)))
$$;
create or replace function public._tds_letter_in(p_tenant uuid, p_ff uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select (p_ff is not null and exists (select 1 from public.ff_doc_files d where d.tenant_id = p_tenant and d.ff_shipment_id = p_ff and d.slot = 'TDS_LETTER' and d.deleted_at is null))
      or (p_booking is not null and exists (select 1 from public.booking_documents d where d.tenant_id = p_tenant and d.booking_id = p_booking and d.doc_type = 'TDS_LETTER'))
$$;
create or replace function public._tds_letter_pending(p_tenant uuid, p_ff uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public._tds_job_cut(p_tenant, p_ff, p_booking) and not public._tds_letter_in(p_tenant, p_ff, p_booking)
$$;
revoke all on function public._tds_job_cut(uuid, uuid, uuid), public._tds_letter_in(uuid, uuid, uuid), public._tds_letter_pending(uuid, uuid, uuid) from public, anon, authenticated;

-- yes/no for any staff of the company (no amounts): the Docs missing column (change 10) and the booking screens use it
create or replace function public.tds_letter_pending(p_ff uuid, p_booking uuid default null) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or public.auth_role() in ('customer', 'agent') then return false; end if;
  return public._tds_letter_pending(public.auth_tenant_id(), p_ff, p_booking);
end $$;
revoke all on function public.tds_letter_pending(uuid, uuid) from public, anon;
grant execute on function public.tds_letter_pending(uuid, uuid) to authenticated;

-- every job of the company still waiting for a TDS letter; the INR amount only for people who read accounts
create or replace function public.tds_letters_pending() returns table (ff_shipment_id uuid, booking_id uuid, job_ref text, party_name text, tds_inr numeric, first_cut_on date)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_money boolean := public.can_read_accounts();
begin
  if auth.uid() is null or public.auth_role() in ('customer', 'agent') then return; end if;
  return query
  select j.ff, j.bk, coalesce(f.ref, b.booking_ref), j.party, case when v_money then j.tds_inr end, j.first_on
    from (select i.ff_shipment_id ff, i.booking_id bk, min(i.party_name) party,
                 round(sum(r.tds_amount * case when coalesce(i.grand_total, 0) = 0 or coalesce(i.total_inr, 0) = 0 then 1 else i.total_inr / i.grand_total end), 2) tds_inr,
                 min(r.received_on) first_on
            from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
           where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
             and r.voided_at is null and r.tds_amount > 0 and (i.ff_shipment_id is not null or i.booking_id is not null)
           group by i.ff_shipment_id, i.booking_id) j
    left join public.ff_shipments f on f.id = j.ff
    left join public.bookings b on b.id = j.bk
   where not public._tds_letter_in(v_t, j.ff, j.bk)
   order by j.first_on;
end $$;
revoke all on function public.tds_letters_pending() from public, anon;
grant execute on function public.tds_letters_pending() to authenticated;

-- the booking screens: is TDS cut, is the letter in, which receipts (amounts only for people who read invoices)
create or replace function public.tds_letter_status(p_ff uuid, p_booking uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_cut boolean; v_letter jsonb; v_rows jsonb;
begin
  if auth.uid() is null or public.auth_role() in ('customer', 'agent') then return null; end if;
  v_cut := public._tds_job_cut(v_t, p_ff, p_booking);
  select jsonb_build_object('id', d.id, 'name', d.file_name, 'path', d.storage_path, 'at', d.uploaded_at, 'by', d.uploaded_by_name) into v_letter
    from public.ff_doc_files d where p_ff is not null and d.tenant_id = v_t and d.ff_shipment_id = p_ff and d.slot = 'TDS_LETTER' and d.deleted_at is null
   order by d.version desc limit 1;
  if v_letter is null and p_booking is not null then
    select jsonb_build_object('id', d.id, 'name', d.doc_type, 'path', d.storage_path, 'at', d.uploaded_at, 'by', d.uploaded_by) into v_letter
      from public.booking_documents d where d.tenant_id = v_t and d.booking_id = p_booking and d.doc_type = 'TDS_LETTER' order by d.uploaded_at desc limit 1;
  end if;
  if public.can_read_invoices() then
    select coalesce(jsonb_agg(jsonb_build_object('invoice', coalesce(i.erp_ref, i.invoice_no), 'kind', i.doc_kind, 'currency', i.currency, 'tds', r.tds_amount,
             'on', r.received_on, 'auto', r.tds_auto) order by r.received_on), '[]'::jsonb) into v_rows
      from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and r.voided_at is null and r.tds_amount > 0
       and ((p_ff is not null and i.ff_shipment_id = p_ff) or (p_booking is not null and i.booking_id = p_booking));
  end if;
  return jsonb_build_object('cut', v_cut, 'letter', v_letter, 'pending', v_cut and v_letter is null, 'receipts', v_rows);
end $$;
revoke all on function public.tds_letter_status(uuid, uuid) from public, anon;
grant execute on function public.tds_letter_status(uuid, uuid) to authenticated;

-- the reason a Tax Invoice is held back (PDF view and download, the open invoice), or null
create or replace function public.invoice_tds_block(p_invoice uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare i public.invoices%rowtype;
begin
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found or i.type <> 'AR' or coalesce(i.doc_kind, '') <> 'Tax Invoice' then return null; end if;
  if not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) then return null; end if;
  return 'Waiting for TDS letter. ' || coalesce(i.party_name, 'The customer') || ' cut TDS on this booking, so the Tax Invoice cannot be viewed or downloaded until their TDS letter is uploaded on the booking.';
end $$;
revoke all on function public.invoice_tds_block(uuid) from public, anon;
grant execute on function public.invoice_tds_block(uuid) to authenticated;

-- upload the TDS letter onto the booking: Finance (receipts folder) or anyone who uploads booking documents (booking folder)
create or replace function public.add_tds_letter(p_ff uuid, p_path text, p_name text, p_size bigint, p_type text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_ver int; v_me text; v_ext text; v_name text; v_t uuid := public.auth_tenant_id();
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_path like v_t::text || '/receipts/tds-letters/' || p_ff::text || '/%' then
    if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then raise exception 'Only Finance and Admin can upload the TDS letter here.' using errcode = 'insufficient_privilege'; end if;
  elsif p_path like v_t::text || '/' || p_ff::text || '/TDS_LETTER/%' then
    if not public.acc_gate('rb.documents.upload.use', false) then raise exception 'You do not have access to upload documents. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  else raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'ff-doc-files' and name = p_path) then raise exception 'That file has not been uploaded.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_size, 0) > 15728640 then raise exception 'A file can be at most 15 MB.' using errcode = 'check_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'check_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = 'TDS_LETTER';
  select name into v_me from public.profiles where id = auth.uid();
  v_ext := lower(substring(coalesce(p_name, '') from '\.([A-Za-z0-9]{1,5})$'));
  v_name := regexp_replace(s.ref, '[^A-Za-z0-9]+', '-', 'g') || '_TDS_LETTER_v' || v_ver || case when v_ext is not null then '.' || v_ext else '' end;
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
  values (s.tenant_id, p_ff, 'TDS_LETTER', v_ver, 'upload', 'Uploaded', v_name, p_type, p_size, p_path, auth.uid(), coalesce(v_me, 'Staff'));
  return v_ver;
end $$;
revoke all on function public.add_tds_letter(uuid, text, text, bigint, text) from public, anon;
grant execute on function public.add_tds_letter(uuid, text, text, bigint, text) to authenticated;

-- 5) create_tax_invoice: no Tax Invoice while the job waits for a TDS letter; a fully settled Proforma becomes a Paid Tax Invoice
do $$
declare d text; n text;
  a1 text := $a$  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then raise exception 'Add at least one item first.' using errcode = 'restrict_violation'; end if;$a$;
  b1 text := $b$  perform set_config('app.erp_invoice_fn', '', true);
end $b$;
begin
  d := pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure);
  if position('_tds_letter_pending' in d) > 0 then raise notice '1520: create_tax_invoice already checks the TDS letter'; return; end if;
  if position(a1 in d) = 0 or position(b1 in d) = 0 then raise exception '1520: create_tax_invoice text not as expected; nothing changed'; end if;
  n := replace(d, a1, a1 || $x$
  -- 1520: the customer cut TDS on this job, so no Tax Invoice until their TDS letter is on the booking
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') = 'Proforma' and public._tds_letter_pending(inv.tenant_id, inv.ff_shipment_id, inv.booking_id) then
    raise exception 'Waiting for TDS letter. The customer cut TDS on this booking: upload their TDS letter on the booking first, then create the Tax Invoice.' using errcode = 'restrict_violation';
  end if;$x$);
  n := replace(n, b1, $y$  -- 1520: receipts taken on the Proforma already settle it, so the Tax Invoice is created as Paid
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') = 'Proforma' and exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null)
     and public._invoice_balance(inv.id) <= 0.005 then
    update public.invoices set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(v_me, 'Finance'), paid_approved_by = coalesce(v_me, 'Finance'),
           paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null)
     where id = inv.id;
  end if;
$y$ || b1);
  execute n;
end $$;

-- 6) Form 16A, per customer, financial year and quarter
create table if not exists public.tds_form16a (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  party_id uuid not null references public.parties(id),
  fy_code text not null check (fy_code ~ '^[0-9]{4}$'),
  quarter smallint not null check (quarter between 1 and 4),
  cert_no text,
  received_on date,
  file_path text,
  file_name text,
  saved_by uuid default auth.uid(),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  unique (tenant_id, party_id, fy_code, quarter)
);
alter table public.tds_form16a enable row level security;
drop policy if exists "read tds_form16a" on public.tds_form16a;
create policy "read tds_form16a" on public.tds_form16a for select using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_accounts()));
-- no write policy: save_form16a writes it
grant select on public.tds_form16a to authenticated;
drop trigger if exists tds_form16a_audit on public.tds_form16a;
create trigger tds_form16a_audit after insert or update or delete on public.tds_form16a for each row execute function public.audit_row_change();

-- the quarter of a date, and when Form 16A for it is due (15 days after the quarter's TDS return date)
create or replace function public.tds_quarter_of(p_on date) returns smallint
language sql immutable set search_path to 'public' as $$
  select (case when extract(month from p_on) between 4 and 6 then 1 when extract(month from p_on) between 7 and 9 then 2
               when extract(month from p_on) between 10 and 12 then 3 else 4 end)::smallint
$$;
create or replace function public.form16a_due_on(p_fy text, p_quarter int) returns date
language sql immutable set search_path to 'public' as $$
  select case p_quarter when 1 then make_date(2000 + left(p_fy, 2)::int, 8, 15) when 2 then make_date(2000 + left(p_fy, 2)::int, 11, 15)
                        when 3 then make_date(2001 + left(p_fy, 2)::int, 2, 15) else make_date(2001 + left(p_fy, 2)::int, 6, 15) end
$$;

-- TDS per customer and quarter (internal: rks_alerts and the list below read it)
create or replace function public._tds_by_quarter(p_tenant uuid) returns table (party_id uuid, party_name text, fy_code text, quarter smallint, tds_inr numeric, receipts integer)
language sql stable security definer set search_path to 'public' as $$
  select i.party_id, min(coalesce(p.display_name, p.legal_name, i.party_name)), public.fy_code(r.received_on::timestamptz), public.tds_quarter_of(r.received_on),
         round(sum(r.tds_amount * case when coalesce(i.grand_total, 0) = 0 or coalesce(i.total_inr, 0) = 0 then 1 else i.total_inr / i.grand_total end), 2), count(*)::int
    from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id left join public.parties p on p.id = i.party_id
   where i.tenant_id = p_tenant and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
     and r.voided_at is null and r.tds_amount > 0 and not coalesce(r.is_test, false) and i.party_id is not null
   group by i.party_id, public.fy_code(r.received_on::timestamptz), public.tds_quarter_of(r.received_on)
$$;
revoke all on function public._tds_by_quarter(uuid) from public, anon, authenticated;

create or replace function public.tds_form16a_list(p_fy text default null)
returns table (party_id uuid, party_name text, fy_code text, quarter smallint, tds_inr numeric, receipts integer, due_on date, status text,
               cert_no text, received_on date, file_path text, file_name text, saved_by_name text, saved_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not (public.can_read_accounts() or public.can('fin.taxes.view')) then return; end if;
  return query
  select coalesce(q.party_id, f.party_id), coalesce(q.party_name, p.display_name, p.legal_name), coalesce(q.fy_code, f.fy_code), coalesce(q.quarter, f.quarter),
         coalesce(q.tds_inr, 0), coalesce(q.receipts, 0), public.form16a_due_on(coalesce(q.fy_code, f.fy_code), coalesce(q.quarter, f.quarter)),
         case when f.id is not null then 'Received' when public.form16a_due_on(q.fy_code, q.quarter) <= v_today then 'Missing' else 'Not due yet' end,
         f.cert_no, f.received_on, f.file_path, f.file_name, f.saved_by_name, f.saved_at
    from public._tds_by_quarter(v_t) q
    full join (select * from public.tds_form16a x where x.tenant_id = v_t) f on f.party_id = q.party_id and f.fy_code = q.fy_code and f.quarter = q.quarter
    left join public.parties p on p.id = f.party_id
   where p_fy is null or coalesce(q.fy_code, f.fy_code) = p_fy
   order by 3 desc, 4 desc, 2;
end $$;
revoke all on function public.tds_form16a_list(text) from public, anon;
grant execute on function public.tds_form16a_list(text) to authenticated;

create or replace function public.save_form16a(p_party uuid, p_fy text, p_quarter int, p_cert text, p_on date, p_path text, p_name text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_me text; v_id uuid;
begin
  if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then raise exception 'Only Finance and Admin record Form 16A.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.parties where id = p_party and tenant_id = v_t) then raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(p_fy, '') !~ '^[0-9]{4}$' or p_quarter not between 1 and 4 then raise exception 'Choose the financial year and quarter.' using errcode = 'restrict_violation'; end if;
  if p_path is null and coalesce(trim(p_cert), '') = '' then raise exception 'Upload the Form 16A or enter its certificate number.' using errcode = 'restrict_violation'; end if;
  if p_path is not null and p_path not like v_t::text || '/receipts/form16a/%' then raise exception 'The file is not in the Form 16A folder.' using errcode = 'restrict_violation'; end if;
  if p_on is not null and p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The received date cannot be in the future.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.tds_form16a as t (tenant_id, party_id, fy_code, quarter, cert_no, received_on, file_path, file_name, saved_by, saved_by_name, saved_at)
  values (v_t, p_party, p_fy, p_quarter, nullif(trim(p_cert), ''), coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date), p_path, nullif(trim(p_name), ''), auth.uid(), coalesce(v_me, 'Finance'), now())
  on conflict (tenant_id, party_id, fy_code, quarter) do update set
    cert_no = coalesce(excluded.cert_no, t.cert_no), received_on = excluded.received_on,
    file_path = coalesce(excluded.file_path, t.file_path), file_name = case when excluded.file_path is not null then excluded.file_name else t.file_name end,
    saved_by = excluded.saved_by, saved_by_name = excluded.saved_by_name, saved_at = now()
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.save_form16a(uuid, text, int, text, date, text, text) from public, anon;
grant execute on function public.save_form16a(uuid, text, int, text, date, text, text) to authenticated;

-- 7) the bell: Finance and Admin, every week from the due date until the Form 16A is in
do $$
declare d text; n text; br text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if position('tds_form16a' in d) > 0 then raise notice '1520: rks_alerts already reminds Form 16A'; return; end if;
  if position('v_fin' in d) = 0 then raise exception '1520: rks_alerts text not as expected (no v_fin); nothing changed'; end if;
  br := $b$    union all
    -- 1520: Form 16A not in, from 15 days after the quarter's TDS return date
    select 'tds_form16a'::text, 'amber'::text,
           ('Form 16A not received: ' || coalesce(q.party_name, 'a customer'))::text,
           ('Q' || q.quarter || ' FY 20' || left(q.fy_code, 2) || '-' || right(q.fy_code, 2) || ' · TDS ₹' || to_char(q.tds_inr, 'FM99,99,99,990.00') || ' · due ' || to_char(public.form16a_due_on(q.fy_code, q.quarter), 'DD Mon YYYY'))::text,
           '/finance/taxes'::text,
           ('f16a-' || q.party_id || '-' || q.fy_code || '-' || q.quarter || '-w' || ((((now() at time zone 'Asia/Kolkata')::date) - public.form16a_due_on(q.fy_code, q.quarter)) / 7))::text
      from public._tds_by_quarter(v_ten) q
     where (v_fin or v_admin) and public.form16a_due_on(q.fy_code, q.quarter) <= ((now() at time zone 'Asia/Kolkata')::date)
       and not exists (select 1 from public.tds_form16a f where f.tenant_id = v_ten and f.party_id = q.party_id and f.fy_code = q.fy_code and f.quarter = q.quarter)
$b$;
  n := replace(d, E'    union all\n    select ''quote_expiring''', br || E'    union all\n    select ''quote_expiring''');
  if n = d then raise exception '1520: rks_alerts text not as expected (no quote_expiring branch); nothing changed'; end if;
  execute n;
end $$;
