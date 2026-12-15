-- 1161 (final decisions, Part D): on RKS the only staff request left is closing a booking. Nothing in this file runs on live until
-- Ameya applies it. Apply after 1016.
--
--   1. request_booking_close: an RKS Admin closes at once (no request). RKS staff with the "Close booking" tick now send a close
--      request to the Admins (it shows in the bell's Approvals tab, approve or reject there). This replaces 1016 item 1, which let
--      staff close at once: the final decisions (15 Dec) are later and say "Admins close directly with no request" and that
--      closing a booking is the one staff request kept. The Admins get a bell notification for each new request.
--   2. decide_booking_close: unchanged rules; the person who asked is now told in their bell when it is approved or rejected.
--   3. No approval for any document or invoicing step on RKS:
--      - request_invoice_discount: on RKS the discount is accepted at once (marked "No approval needed (RKS)").
--      - request_invoice_change (cancel / credit note ref / corrected amount on a Tax Invoice): on RKS it applies at once and is
--        logged in invoice_changes with the person's name.
--      - submit_purchase_invoice: on RKS a purchase invoice with only INR lines is approved at once. One with a USD line still
--        waits for an Admin to type the exchange rate (that is the rate, not an approval of the bill).
--   Kinetic and every other company keep their approvals as they were.

-- 1. Close booking ------------------------------------------------------------------------------------------------------------
create or replace function public.request_booking_close(p_ff uuid, p_note text)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_me text; b text[];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.ff_rules_tenant(s.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.acc_gate('rb.close.use', false) then raise exception 'You do not have access to close a booking. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if s.workflow_status = 'Cancelled' then raise exception 'A cancelled booking is not closed.' using errcode = 'restrict_violation'; end if;
  if s.closed_at is not null then raise exception 'This booking is already closed.' using errcode = 'restrict_violation'; end if;
  b := public.booking_close_blockers(p_ff);
  if array_length(b, 1) > 0 then raise exception 'This booking cannot close yet: %.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.auth_role() = 'admin' then  -- 1161: an Admin closes directly, on RKS and elsewhere
    perform public._close_booking(p_ff, coalesce(v_me, 'Admin'), p_note);
    return 'closed';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'booking_close' and entity_id = p_ff::text and status = 'Pending') then
    raise exception 'A close request for this booking is already waiting for an Admin.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (s.tenant_id, 'booking_close', p_ff::text, null, s.ref, 'Close booking ' || coalesce(s.ref, '') || coalesce(' (' || nullif(trim(p_note), '') || ')', ''),
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('note', p_note));
  if public.is_rks_tenant(s.tenant_id) then
    perform public.notify_admins(s.tenant_id, 'approval_request', 'Close request: ' || coalesce(s.ref, ''), coalesce(v_me, 'Staff') || ' asked to close this booking.', '/freight/' || p_ff::text);
  end if;
  return 'requested';
end $function$;

-- 2. Decide a close request: the person who asked is told -------------------------------------------------------------------------
create or replace function public.decide_booking_close(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_close';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', reject_reason = p_reason, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
    if a.requested_by_user is not null then
      perform public.notify_user(a.tenant_id, a.requested_by_user, 'request_decided', 'Close request rejected: ' || coalesce(a.entity_ref, ''), trim(p_reason), '/freight/' || a.entity_id);
    end if;
    return;
  end if;
  perform public._close_booking(a.entity_id::uuid, coalesce(v_me, 'Admin'), a.payload ->> 'note');   -- re-checks the conditions now
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
  if a.requested_by_user is not null then
    perform public.notify_user(a.tenant_id, a.requested_by_user, 'request_decided', 'Booking closed: ' || coalesce(a.entity_ref, ''), 'Approved by ' || coalesce(v_me, 'an Admin') || '.', '/freight/' || a.entity_id);
  end if;
end $$;
revoke all on function public.decide_booking_close(uuid, boolean, text) from public, anon;
grant execute on function public.decide_booking_close(uuid, boolean, text) to authenticated;

-- 3a. Invoice discount: no approval on RKS --------------------------------------------------------------------------------------
create or replace function public.request_invoice_discount(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; v_me text;
begin
  if public.auth_role() not in ('admin', 'finance', 'ops', 'documentation') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and locked_at is null;
  if not found then raise exception 'That invoice is not an open proforma.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the discount is needed.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.is_rks_tenant(inv.tenant_id) then  -- 1161: no approval for any invoicing step on RKS
    perform set_config('app.erp_invoice_fn', '1', true);
    update public.invoices set discount_approved_by = 'No approval needed (RKS) · ' || coalesce(v_me, 'Staff') where id = inv.id;
    perform set_config('app.erp_invoice_fn', '', true);
    perform public.audit_event('INVOICE_DISCOUNT_ACCEPTED', 'invoices', inv.id, jsonb_build_object('reason', trim(p_reason), 'no_approval', true));
    return;
  end if;
  if exists (select 1 from public.approvals where entity_type = 'discount' and entity_id = inv.id::text and status = 'Pending') then
    raise exception 'A discount approval for this invoice is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (inv.tenant_id, 'discount', inv.id::text, inv.erp_ref, 'Line discount above the allowed share on ' || inv.erp_ref || ' for ' || coalesce(inv.party_name, 'customer'),
          coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('invoiceDiscountId', inv.id, 'reason', p_reason));
end $fn$;
revoke all on function public.request_invoice_discount(uuid, text) from public, anon;
grant execute on function public.request_invoice_discount(uuid, text) to authenticated;

-- 3b. Cancel / credit note ref / corrected amount on an invoice: applies at once on RKS ------------------------------------------
create or replace function public.request_invoice_change(p_invoice uuid, p_kind text, p_reason text, p_new_total numeric default null, p_credit_ref text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_me text; v_aid uuid; v_new jsonb; v_was jsonb;
begin
  if not public.can_write_accounts() then raise exception 'Only Finance or Admin can request this.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if p_kind not in ('cancel','credit_note','amount') then raise exception 'Unknown change.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'amount' and (p_new_total is null or p_new_total < 0) then raise exception 'Enter the corrected amount.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'credit_note' and coalesce(trim(p_credit_ref), '') = '' then raise exception 'Enter the credit note reference.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'credit_note' and entity_id = p_invoice::text and status = 'Pending') then
    raise exception 'A change to this invoice is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  v_new := case p_kind when 'cancel' then jsonb_build_object('status', 'Cancelled')
                       when 'credit_note' then jsonb_build_object('credit_note_ref', p_credit_ref)
                       else jsonb_build_object('total_inr', p_new_total) end;
  v_was := jsonb_build_object('total_inr', i.total_inr, 'status', i.status, 'credit_note_ref', i.credit_note_ref);
  select name into v_me from public.profiles where id = auth.uid();
  if public.is_rks_tenant(i.tenant_id) then  -- 1161: no approval for any invoicing step on RKS
    perform set_config('app.invoice_change_apply', '1', true);
    if p_kind = 'cancel' then
      update public.invoices set status = 'Cancelled', cancel_reason = p_reason, cancelled_at = now() where id = i.id;
    elsif p_kind = 'credit_note' then
      update public.invoices set credit_note_ref = p_credit_ref where id = i.id;
    else
      update public.invoices set total_inr = p_new_total where id = i.id;
    end if;
    perform set_config('app.invoice_change_apply', '', true);
    insert into public.invoice_changes (tenant_id, invoice_id, kind, reason, old_values, new_values, requested_by, decided_by, approval_id)
    values (i.tenant_id, i.id, p_kind, p_reason, v_was, v_new, coalesce(v_me, 'Staff'), 'No approval needed (RKS)', null);
    return null;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (i.tenant_id, 'credit_note', i.id::text, i.booking_id, i.invoice_no,
          initcap(replace(p_kind, '_', ' ')) || ' on ' || i.invoice_no || ': ' || p_reason, coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('kind', p_kind, 'reason', p_reason, 'was', v_was, 'now', v_new))
  returning id into v_aid;
  return v_aid;
end $$;
revoke all on function public.request_invoice_change(uuid, text, text, numeric, text) from public, anon;
grant execute on function public.request_invoice_change(uuid, text, text, numeric, text) to authenticated;

-- 3c. Purchase invoice: INR-only bills approved at once on RKS ------------------------------------------------------------------
create or replace function public.submit_purchase_invoice(p_ff uuid, p_vendor text, p_vendor_agent uuid, p_lines jsonb, p_path text) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare s public.ff_shipments%rowtype; v_id uuid; v_n int; v_no text; v_fy text := public.fy_code(); ln jsonb; i int := 0; v_tot numeric := 0; v_cur text; v_me text; v_usd boolean;
begin
  if public.auth_role() not in ('admin','ops','documentation','finance') then raise exception 'Your role cannot enter a purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_path), '') = '' then raise exception 'Upload the vendor invoice (PDF or image) first.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_vendor), '') = '' then raise exception 'Choose the vendor.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line.' using errcode = 'restrict_violation'; end if;
  v_n := public.next_document_number('rks_pi', v_fy);
  v_no := 'PI' || v_fy || lpad(v_n::text, 6, '0');
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_line_id, vendor_name, vendor_agent_id, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, upload_path, submitted_by, created_by)
  values (s.tenant_id, p_ff, null, trim(p_vendor), p_vendor_agent, v_no, current_date, 0, 'INR', 1, 0, 'Waiting', true, p_path, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;
  for ln in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_cur := coalesce(nullif(ln ->> 'currency', ''), 'INR');
    if v_cur not in ('INR','USD') then raise exception 'Line %: currency must be INR or USD.', i using errcode = 'restrict_violation'; end if;
    if coalesce(nullif(ln ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount.', i using errcode = 'restrict_violation'; end if;
    insert into public.vendor_bill_lines (tenant_id, bill_id, line_no, item_id, item_name, narration, amount, currency)
    values (s.tenant_id, v_id, i, nullif(ln ->> 'item_id', '')::uuid, coalesce(nullif(trim(ln ->> 'item_name'), ''), 'Item'), nullif(trim(ln ->> 'narration'), ''), (ln ->> 'amount')::numeric, v_cur);
    v_tot := v_tot + (ln ->> 'amount')::numeric;
  end loop;
  v_usd := exists (select 1 from public.vendor_bill_lines where bill_id = v_id and currency = 'USD');
  update public.vendor_bills set amount = v_tot, currency = case when v_usd then 'USD' else 'INR' end where id = v_id;
  if public.is_rks_tenant(s.tenant_id) and not v_usd then  -- 1161: no approval for an INR purchase invoice on RKS
    update public.vendor_bills set status = 'Approved', amount_inr = round(v_tot, 2), approved_by = auth.uid(), approved_at = now() where id = v_id;
    perform public.audit_event('PURCHASE_INVOICE_SUBMITTED', 'vendor_bills', v_id, jsonb_build_object('pi_no', v_no, 'ff', p_ff, 'no_approval', true));
    return v_id;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'vendor_bill_variance', v_id::text, s.ref,
          case when public.is_rks_tenant(s.tenant_id) then 'Type the USD rate: purchase invoice ' else 'Purchase invoice ' end || v_no || ' for ' || s.ref || ' · ' || trim(p_vendor),
          coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('vendorBillId', v_id, 'purchaseInvoice', true));
  perform public.audit_event('PURCHASE_INVOICE_SUBMITTED', 'vendor_bills', v_id, jsonb_build_object('pi_no', v_no, 'ff', p_ff));
  return v_id;
end $fn$;
revoke all on function public.submit_purchase_invoice(uuid, text, uuid, jsonb, text) from public, anon;
grant execute on function public.submit_purchase_invoice(uuid, text, uuid, jsonb, text) to authenticated;
