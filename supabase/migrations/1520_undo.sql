-- 1520 undo: puts back record_receipt, create_tax_invoice and rks_alerts as before 1520 and drops what 1520 added.
-- Receipts already taken on Proformas, and TDS letters already uploaded, stay in the tables (the rows are kept; only the rules go).
begin;
-- record_receipt as it was before 1520 (live text, 19 Dec 2026)
create or replace function public.record_receipt(p_invoice uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_tds numeric, p_tds_cert text, p_proof_path text, p_proof_name text, p_note text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare i public.invoices%rowtype; v_me text; v_total numeric; v_settled numeric; v_cash numeric := coalesce(p_amount, 0); v_tds numeric := coalesce(p_tds, 0); v_bal numeric; v_id uuid;
begin
  if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then raise exception 'Only Finance and Admin record receipts.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() for update;
  if not found or i.deleted_at is not null then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if i.type <> 'AR' or i.doc_kind not in ('Tax Invoice', 'Debit Note') then raise exception 'Receipts are recorded against Tax Invoices and Debit Notes only.' using errcode = 'restrict_violation'; end if;
  if coalesce(i.status, '') in ('Cancelled', 'Void', 'Draft') then raise exception 'A draft or cancelled invoice cannot take a receipt.' using errcode = 'restrict_violation'; end if;
  if p_on is null or p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The receipt date cannot be in the future.' using errcode = 'restrict_violation'; end if;
  if p_on < i.invoice_date then raise exception 'The receipt date cannot be before the invoice date.' using errcode = 'restrict_violation'; end if;
  if v_cash < 0 or v_tds < 0 or v_cash + v_tds <= 0 then raise exception 'Enter an amount received, or a TDS amount, above zero.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_mode, '') not in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other') then raise exception 'Choose how it was paid.' using errcode = 'restrict_violation'; end if;
  if p_mode <> 'Cash' and v_cash > 0 and coalesce(trim(p_reference), '') = '' then raise exception 'Enter the payment reference (UTR or cheque number).' using errcode = 'restrict_violation'; end if;
  if p_proof_path is not null and (split_part(p_proof_path, '/', 1) <> i.tenant_id::text or split_part(p_proof_path, '/', 2) <> 'receipts') then raise exception 'The proof file is not in the receipts folder.' using errcode = 'restrict_violation'; end if;
  v_total := coalesce(i.grand_total, i.total_inr, 0);
  v_settled := public._invoice_settled(i.id);
  if v_settled + v_cash + v_tds > v_total + 0.005 then raise exception 'That is more than the balance due (%).', to_char(v_total - v_settled, 'FM999999990.00') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, tds_amount, tds_cert_ref, proof_path, proof_name, note, is_test, created_by_name)
  values (i.tenant_id, i.id, p_on, v_cash, i.currency, p_mode, nullif(trim(p_reference), ''), v_tds, nullif(trim(p_tds_cert), ''), p_proof_path, p_proof_name, nullif(trim(p_note), ''), coalesce(i.is_test, false), coalesce(v_me, 'Finance'))
  returning id into v_id;
  v_bal := public._invoice_balance(i.id);
  if v_bal <= 0.005 then
    update public.invoices set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(v_me, 'Finance'), paid_approved_by = coalesce(v_me, 'Finance'), paid_reference = nullif(trim(p_reference), ''),
           paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
     where id = i.id;
  end if;
  return jsonb_build_object('receipt', v_id, 'balance', v_bal, 'paid', v_bal <= 0.005);
end $function$;

-- create_tax_invoice: take out the two 1520 blocks (the text between the 1520 markers)
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure);
  if position('_tds_letter_pending' in d) = 0 then raise notice '1520 undo: create_tax_invoice has no TDS check'; return; end if;
  n := regexp_replace(d, E'\\n  -- 1520: the customer cut TDS on this job.*?\\n  end if;', '', 's');
  n := regexp_replace(n, E'  -- 1520: receipts taken on the Proforma already settle it.*?\\n  end if;\\n', '', 's');
  if position('_tds_letter_pending' in n) > 0 or position('1520' in n) > 0 then raise exception '1520 undo: could not take the blocks out of create_tax_invoice'; end if;
  execute n;
end $$;

-- rks_alerts: take out the Form 16A branch
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if position('tds_form16a' in d) = 0 then raise notice '1520 undo: rks_alerts has no Form 16A branch'; return; end if;
  n := regexp_replace(d, E'    union all\\n    -- 1520: Form 16A not in.*?f\\.quarter = q\\.quarter\\)\\n', '', 's');
  if position('tds_form16a' in n) > 0 then raise exception '1520 undo: could not take the Form 16A branch out of rks_alerts'; end if;
  execute n;
end $$;

drop function if exists public.save_form16a(uuid, text, int, text, date, text, text);
drop function if exists public.tds_form16a_list(text);
drop function if exists public._tds_by_quarter(uuid);
drop function if exists public.form16a_due_on(text, int);
drop function if exists public.tds_quarter_of(date);
drop table if exists public.tds_form16a;
drop function if exists public.add_tds_letter(uuid, text, text, bigint, text);
drop function if exists public.invoice_tds_block(uuid);
drop function if exists public.tds_letter_status(uuid, uuid);
drop function if exists public.tds_letters_pending();
drop function if exists public.tds_letter_pending(uuid, uuid);
drop function if exists public._tds_letter_pending(uuid, uuid, uuid);
drop function if exists public._tds_letter_in(uuid, uuid, uuid);
drop function if exists public._tds_job_cut(uuid, uuid, uuid);
drop function if exists public.tds_short_check(uuid, numeric);
drop function if exists public._tds_match(uuid, numeric);
drop function if exists public.tds_rates_for_section(text);
alter table public.invoice_receipts drop column if exists tds_auto;
-- TDS_LETTER rows block the old slot check, so they are kept as deleted rows of another slot only if any exist; check first:
--   select count(*) from public.ff_doc_files where slot = 'TDS_LETTER';  -- must be 0 before the next two lines
alter table public.ff_doc_files drop constraint if exists ff_doc_files_slot_check;
alter table public.ff_doc_files add constraint ff_doc_files_slot_check check (slot = any (array['MBL', 'HBL', 'VGM', 'CLP', 'SHIPPING_BILL', 'DO', 'CAN',
  'FREIGHT_CERT', 'OFFLOADING_LETTER', 'CI_PL', 'SI', 'MSDS', 'AWB', 'HBL_DRAFT', 'DO_REQUEST', 'JOB_ORDER', 'MBL_DRAFT', 'LEO', 'BOOKING_COPY',
  'PRE_ALERT', 'LINE_FREIGHT_INV', 'LINE_LOCAL_INV', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV', 'PAYMENT_PROOF', 'BOOKING_REQUEST_MAIL',
  'INSURANCE_CERT', 'COO', 'PHYTO_CERT', 'LC', 'CRO_FILE', 'STEP_FILE']));
commit;
