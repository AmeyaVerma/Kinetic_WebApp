-- 0238 (RKS, after TEST of 3487b46). NOT APPLIED until Ameya says yes.
-- 1. "Close again" (reclose_booking) runs the same blockers as the first close: lifecycle "job closed" ticked, every
--    Tax Invoice and Debit Note issued and fully paid. Before, it only ended the edit window with no check.
--    Note: a TIMED edit window that simply runs out still locks the booking without a check (the lock is read from the
--    clock); the booking page warns while the window is open.
-- 2. BUG-2: a receipt can be recorded on an issued AR Debit Note (customer DN, rebate DN), not only on a Tax Invoice.
--    The close blockers already count Debit Notes; now they can be paid. A DRAFT DN still blocks: issue it or cancel it.

create or replace function public.reclose_booking(p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; b text[];
begin
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and closed_at is not null and reopen_until is not null) then
    raise exception 'This booking is not open for an edit.' using errcode = 'restrict_violation';
  end if;
  if not public.has_tab('freight') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  b := public.booking_close_blockers(p_ff);
  if array_length(b, 1) > 0 then raise exception 'This booking cannot close yet: %.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.booking_close', '1', true);
  update public.ff_shipments set reopen_until = null where id = p_ff;
  perform set_config('app.booking_close', '', true);
  perform public.audit_event('BOOKING_RECLOSED', 'ff_shipments', p_ff, jsonb_build_object('by', v_me));
end $$;
revoke all on function public.reclose_booking(uuid) from public, anon;
grant execute on function public.reclose_booking(uuid) to authenticated;

create or replace function public.record_receipt(p_invoice uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_tds numeric, p_tds_cert text, p_proof_path text, p_proof_name text, p_note text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare i public.invoices%rowtype; v_me text; v_total numeric; v_settled numeric; v_cash numeric := coalesce(p_amount, 0); v_tds numeric := coalesce(p_tds, 0); v_bal numeric; v_id uuid;
begin
  if not public.can_write_accounts() then raise exception 'Only Finance and Admin record receipts.' using errcode = 'insufficient_privilege'; end if;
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
