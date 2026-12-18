-- 0839 (M5, Siddharth 184 part 2, 166; Ameya 12 Dec: "All seven"): on RKS these invoice-side steps no longer wait for an Admin.
-- RKS ONLY (is_rks_tenant). Kinetic and Fedrex keep every approval they have. Each step still leaves an Approvals row, marked
-- Approved with decided_by 'No approval needed (RKS)', so the trail shows who did what and when.
--   1. HBL change after release (the RKS "BL amendment")     guard_ff_print_edit: a reason is still required and logged
--   2. Vendor bill variance (more than 10% off the buy rate)   enter_vendor_bill: the bill is Matched at once, flagged as a variance
--   3. Invoice identity change                                request_invoice_identity_change: applied at once
--   4. Release an invoice to a customer on credit hold        request_invoice_release: released at once
--   5. Credit Note / Debit Note                               create_tax_invoice + guard_note_issue + request_note_approval: no approval
--   6. Line discount above the company's %                    create_tax_invoice: no approval
--   7. Mark an invoice as paid (older path)                   request_mark_paid: marked paid at once
-- #166: a staff Tax Invoice already needed no approval (only the Tax Invoice access tick); unchanged.
-- Not changed: purchase invoices (submit_purchase_invoice) still go to an Admin, because the Admin types the USD exchange rate there;
-- the older invoice change request (cancel / amount / credit note ref, request_invoice_change) is unchanged.

-- 1. HBL released: RKS staff change printed fields with a reason (logged), no Admin
create or replace function public.guard_ff_print_edit()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_gate text; v_fields text := '';
begin
  if auth.uid() is null or coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1' then
    new.edit_reason := null; return new;
  end if;
  if not public.ff_rules_tenant(new.tenant_id) then new.edit_reason := null; return new; end if;
  if new.consignee is distinct from old.consignee then v_fields := v_fields || 'consignee, '; end if;
  if new.notify_party is distinct from old.notify_party then v_fields := v_fields || 'notify party, '; end if;
  if new.origin is distinct from old.origin then v_fields := v_fields || 'port of receipt, '; end if;
  if new.port_of_loading is distinct from old.port_of_loading then v_fields := v_fields || 'port of loading, '; end if;
  if new.destination is distinct from old.destination then v_fields := v_fields || 'port of destination, '; end if;
  if new.vessel_name is distinct from old.vessel_name then v_fields := v_fields || 'vessel, '; end if;
  if new.voyage_no is distinct from old.voyage_no then v_fields := v_fields || 'voyage, '; end if;
  if v_fields = '' then new.edit_reason := null; return new; end if;
  v_gate := public.ff_edit_gate(new.id);
  if v_gate = 'none' then new.edit_reason := null; return new; end if;
  v_fields := rtrim(v_fields, ', ');
  if coalesce(trim(new.edit_reason), '') = '' then
    raise exception 'After the HBL %, changing % needs a reason.', case when v_gate = 'released' then 'is released' else 'draft is approved' end, v_fields using errcode = 'restrict_violation';
  end if;
  if v_gate = 'released' and public.auth_role() <> 'admin' and not public.is_rks_tenant(new.tenant_id) then -- 0839
    raise exception 'The HBL is released. Changing % needs an Admin''s approval.', v_fields using errcode = 'insufficient_privilege';
  end if;
  insert into public.ff_edit_log (tenant_id, ff_shipment_id, gate, fields, reason, by_name)
  values (new.tenant_id, new.id, v_gate, v_fields, trim(new.edit_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'));
  new.edit_reason := null;
  return new;
end $function$;

-- 2. Vendor bill variance: Matched at once on RKS (flagged as a variance)
create or replace function public.enter_vendor_bill(p_line uuid, p_bill_no text, p_bill_date date, p_amount numeric, p_currency text default 'INR'::text, p_fx numeric default 1)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare l public.ff_vendor_lines%rowtype; v_inr numeric; v_var numeric; v_id uuid; v_me text; v_aid uuid; v_status text; v_why text; v_direct boolean;
begin
  if not public.can_enter_vendor_bills() then raise exception 'Only Operations, Finance or Admin can enter a vendor bill.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.ff_vendor_lines where id = p_line and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That vendor line does not exist.' using errcode = 'no_data_found'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the bill amount.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.vendor_bills where vendor_line_id = p_line and status in ('Entered','Matched','Variance','Paid')) then
    raise exception 'This vendor line already has a bill. Reject or correct it first.' using errcode = 'restrict_violation';
  end if;
  v_direct := public.is_rks_tenant(l.tenant_id); -- 0839
  v_inr := round(p_amount * coalesce(p_fx, 1), 2);
  v_var := case when coalesce(l.buy_amount, 0) > 0 then round((v_inr - l.buy_amount) / l.buy_amount * 100, 2) else null end;
  v_status := case when (v_var is null or abs(v_var) > 10) and not v_direct then 'Variance' else 'Matched' end;
  v_why := case when v_var is null then 'has no buy rate to check against' else 'differs from the buy rate by ' || v_var || '%' end;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_line_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, variance_pct, status, created_by)
  values (l.tenant_id, l.ff_shipment_id, l.id, l.vendor_name, trim(p_bill_no), coalesce(p_bill_date, current_date), p_amount, p_currency, coalesce(p_fx, 1), v_inr, v_var, v_status, coalesce(v_me, 'Staff'))
  returning id into v_id;

  if v_status = 'Matched' then
    update public.ff_vendor_lines set billed_amount = v_inr, variance_flag = (v_var is null or abs(v_var) > 10) where id = l.id;
    if v_direct and (v_var is null or abs(v_var) > 10) then -- 0839: keep the trail
      insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, decided_by, decided_at, payload)
      values (l.tenant_id, 'vendor_bill_variance', v_id::text, trim(p_bill_no), 'Vendor bill ' || trim(p_bill_no) || ' ' || v_why || ' (no approval needed)',
              coalesce(v_me, 'Staff'), 'Approved', 'No approval needed (RKS)', now(),
              jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var, 'direct', true))
      returning id into v_aid;
      update public.vendor_bills set approval_id = v_aid where id = v_id;
    end if;
  else
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (l.tenant_id, 'vendor_bill_variance', v_id::text, trim(p_bill_no),
            'Vendor bill ' || trim(p_bill_no) || ' ' || v_why, coalesce(v_me, 'Staff'), 'Pending',
            jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var))
    returning id into v_aid;
    update public.vendor_bills set approval_id = v_aid where id = v_id;
  end if;
  return v_id;
end $function$;

-- 3. Invoice identity: applied at once on RKS
create or replace function public.request_invoice_identity_change(p_changes jsonb, p_reason text)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); cs public.company_settings%rowtype; v_new jsonb := '{}'::jsonb; v_old jsonb := '{}'::jsonb; k text; v_me text; v_id uuid; v_direct boolean;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('settings.invoice_identity.use', false) then raise exception 'Only Finance can ask to change the invoice identity.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select * into cs from public.company_settings where tenant_id = v_ten;
  if not found then raise exception 'This company has no settings yet.' using errcode = 'no_data_found'; end if;
  for k in select jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)) loop
    if k not in ('invoice_address', 'lut_number', 'bank_name', 'bank_account', 'bank_ifsc', 'invoice_terms') then
      raise exception 'The field % is not part of the invoice identity.', k using errcode = 'restrict_violation';
    end if;
    if (to_jsonb(cs) -> k) is distinct from (p_changes -> k) then
      v_new := v_new || jsonb_build_object(k, p_changes -> k);
      v_old := v_old || jsonb_build_object(k, to_jsonb(cs) -> k);
    end if;
  end loop;
  if v_new = '{}'::jsonb then raise exception 'Nothing changed.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_direct := public.is_rks_tenant(v_ten); -- 0839
  if v_direct then
    update public.company_settings c set
      invoice_address = case when v_new ? 'invoice_address' then v_new ->> 'invoice_address' else c.invoice_address end,
      lut_number     = case when v_new ? 'lut_number' then v_new ->> 'lut_number' else c.lut_number end,
      bank_name      = case when v_new ? 'bank_name' then v_new ->> 'bank_name' else c.bank_name end,
      bank_account   = case when v_new ? 'bank_account' then v_new ->> 'bank_account' else c.bank_account end,
      bank_ifsc      = case when v_new ? 'bank_ifsc' then v_new ->> 'bank_ifsc' else c.bank_ifsc end,
      invoice_terms  = case when v_new ? 'invoice_terms' then array(select jsonb_array_elements_text(v_new -> 'invoice_terms')) else c.invoice_terms end
     where c.tenant_id = v_ten;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, decided_by, decided_at, payload)
  values (v_ten, 'invoice_identity', cs.id::text, 'Invoice identity', 'Change the invoice identity: ' || (select string_agg(replace(x, '_', ' '), ', ') from jsonb_object_keys(v_new) x) || ' (' || p_reason || ')',
          coalesce(v_me, 'Staff'), auth.uid(), case when v_direct then 'Approved' else 'Pending' end,
          case when v_direct then 'No approval needed (RKS)' end, case when v_direct then now() end,
          jsonb_build_object('old', v_old, 'new', v_new, 'reason', p_reason, 'direct', v_direct))
  returning id into v_id;
  return v_id;
end $function$;

-- 4. Release an invoice to a customer on credit hold: released at once on RKS
create or replace function public.request_invoice_release(p_invoice uuid, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare inv record; v_me text; v_direct boolean; v_doc uuid;
begin
  if not public.is_staff_writer() then raise exception 'Only staff can ask for this.' using errcode = 'insufficient_privilege'; end if;
  select id, invoice_no, party_name, tenant_id into inv from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why this invoice should be released.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'invoice_release' and entity_id = inv.id::text and status = 'Pending') then
    raise exception 'A release for this invoice is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_direct := public.is_rks_tenant(inv.tenant_id); -- 0839
  if v_direct then
    update public.invoices set release_approved_by = coalesce(v_me, 'Staff'), published_to_portal = true
     where id = inv.id and tenant_id = inv.tenant_id returning document_request_id into v_doc;
    if v_doc is not null then update public.document_requests set status = 'Invoice sent' where id = v_doc and status = 'Approved'; end if;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, decided_by, decided_at, payload)
  values (inv.tenant_id, 'invoice_release', inv.id::text, inv.invoice_no,
          'Release invoice ' || inv.invoice_no || ' to ' || coalesce(inv.party_name, 'customer') || ' (customer is on credit hold)',
          coalesce(v_me, 'Staff'), case when v_direct then 'Approved' else 'Pending' end,
          case when v_direct then 'No approval needed (RKS)' end, case when v_direct then now() end,
          jsonb_build_object('invoiceReleaseId', inv.id, 'reason', p_reason) || case when v_direct then jsonb_build_object('releaseReason', p_reason, 'direct', true) else '{}'::jsonb end);
end $function$;

-- 5 + 6. Credit / Debit Note and big line discounts: no approval on RKS
create or replace function public.create_tax_invoice(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare inv public.invoices%rowtype; cs public.company_settings%rowtype; v_me text; v_pct numeric; v_over boolean; v_rks boolean; v_isr text; v_isq int; v_ino text;
begin
  if not public.acc_gate('acc.invoice.tax_invoice.use', false) then
    raise exception 'Only Finance or an Admin can create a Tax Invoice.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This invoice is already created.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then raise exception 'Add at least one item first.' using errcode = 'restrict_violation'; end if;
  select * into cs from public.company_settings where tenant_id = inv.tenant_id;
  if coalesce(trim(cs.gstin), '') = '' then raise exception 'The company GSTIN is missing in Company settings.' using errcode = 'restrict_violation'; end if;
  if inv.tax_treatment = 'ZERO_RATED_LUT' and coalesce(trim(cs.lut_number), '') = '' then
    raise exception 'This is an export. Add the LUT number in Company settings before creating the %.',
      case when coalesce(inv.doc_kind, 'Proforma') = 'Proforma' then 'Tax Invoice' else inv.doc_kind end using errcode = 'restrict_violation';
  end if;
  select public.ff_rules_tenant(inv.tenant_id) into v_rks;
  if v_rks and inv.doc_kind in ('Credit Note', 'Debit Note') then
    if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
    if not public.is_rks_tenant(inv.tenant_id) -- 0839: no note approval on RKS
       and not exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = inv.id::text and a.status = 'Approved') then
      raise exception 'A % needs Admin approval first. Request it with a reason.', inv.doc_kind using errcode = 'restrict_violation';
    end if;
  end if;
  v_pct := coalesce(cs.discount_approval_pct, 5);
  select exists (select 1 from public.invoice_lines l where l.invoice_id = inv.id and l.amount > 0 and l.discount * 100 > l.amount * v_pct) into v_over;
  if v_over and inv.discount_approved_by is null and not public.is_rks_tenant(inv.tenant_id) then -- 0839: no discount approval on RKS
    raise exception 'A line discount is above % percent. Ask for approval first (Request discount approval).', v_pct using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  if not exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%') and inv.doc_kind = 'Proforma' then
    v_isr := coalesce(nullif(cs.invoice_series, ''), 'KLINV');
    v_isq := public.next_document_number(v_isr, 'ALL');
    v_ino := upper(v_isr) || public.fy_code() || lpad(v_isq::text, 6, '0');
    update public.invoices set proforma_no = inv.invoice_no, invoice_no = v_ino, erp_ref = v_ino, series = upper(v_isr), seq = v_isq, fy_code = public.fy_code()
     where id = inv.id;
  end if;
  update public.invoices set
    doc_kind = case when doc_kind = 'Proforma' then 'Tax Invoice' else doc_kind end,
    status = 'Approved', locked_at = now(), tax_invoice_at = now(), tax_invoice_by = v_me
  where id = inv.id;
  perform set_config('app.erp_invoice_fn', '', true);
end $function$;

create or replace function public.guard_note_issue()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare avail numeric;
begin
  if auth.uid() is null or new.doc_kind not in ('Credit Note', 'Debit Note') then return new; end if;
  if not (old.locked_at is null and new.locked_at is not null) then return new; end if;
  if not (public.is_rks_tenant(new.tenant_id) or (public.ff_rules_tenant(new.tenant_id) and new.booking_id is null)) then return new; end if;
  if coalesce(trim(new.note_reason), '') = '' then raise exception 'A % needs a reason.', lower(new.doc_kind) using errcode = 'restrict_violation'; end if;
  if (public.auth_role() = 'admin' or public.is_rks_tenant(new.tenant_id)) and new.note_approved_at is null then -- 0839: on RKS issuing is the approval
    new.note_approved_by := auth.uid(); new.note_approved_at := now();
  end if;
  if new.note_approved_at is null and (new.doc_kind = 'Credit Note' or public.auth_role() <> 'admin') then
    raise exception 'This % needs Admin approval before it is issued.', lower(new.doc_kind) using errcode = 'restrict_violation';
  end if;
  if new.doc_kind = 'Credit Note' and new.against_invoice_id is not null then
    select a.grand_total - coalesce((select sum(c.grand_total) from public.invoices c
                                      where c.against_invoice_id = a.id and c.doc_kind = 'Credit Note' and c.id <> new.id and c.locked_at is not null
                                        and c.deleted_at is null and coalesce(c.status, '') <> 'Cancelled'), 0)
      into avail from public.invoices a where a.id = new.against_invoice_id;
    if new.grand_total > coalesce(avail, 0) + 0.005 then
      raise exception 'A credit note cannot be more than what is left on the invoice (%).', round(coalesce(avail, 0), 2) using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $function$;

-- the older "Request Admin approval" button for a note: on RKS it records the note as approved at once
create or replace function public.request_note_approval(p_id uuid, p_reason text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare inv public.invoices%rowtype; v_direct boolean;
begin
  if not (public.is_admin() or public.can('acc.invoice.credit_debit_note.use')) then raise exception 'Only Finance or an Admin can raise a debit or credit note.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and doc_kind in ('Credit Note', 'Debit Note');
  if not found then raise exception 'That note does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This note is already created.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
  perform public._cn_assert(p_id);
  if exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = p_id::text and a.status = 'Pending') then
    raise exception 'An approval request for this note is already waiting.' using errcode = 'restrict_violation';
  end if;
  v_direct := public.is_rks_tenant(inv.tenant_id); -- 0839
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, decided_by, decided_at, payload)
  values (inv.tenant_id, 'invoice_note', p_id::text, inv.erp_ref, inv.doc_kind || ' ' || coalesce(inv.erp_ref, '') || ' for ' || coalesce(inv.party_name, '') || ', ' || inv.currency || ' ' || coalesce(inv.grand_total, 0)::text || ': ' || trim(p_reason),
          coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), case when v_direct then 'Approved' else 'Pending' end,
          case when v_direct then 'No approval needed (RKS)' end, case when v_direct then now() end,
          jsonb_build_object('reason', trim(p_reason), 'against', inv.against_invoice_id, 'amount', inv.grand_total, 'currency', inv.currency, 'direct', v_direct));
end $function$;

-- 7. Mark as paid (older path): marked paid at once on RKS
create or replace function public.request_mark_paid(p_invoice uuid, p_method text, p_amount numeric, p_reference text, p_paid_on date, p_proof_path text default null::text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_inv public.invoices%rowtype; v_me text; v_direct boolean; v_doc uuid;
begin
  if not public.is_staff_writer() then raise exception 'Only staff can record a payment.' using errcode = 'insufficient_privilege'; end if;
  if p_method not in ('Kinetic bank', 'Payment gateway', 'Other bank') then
    raise exception 'Choose how it was paid: Kinetic bank, Payment gateway or Other bank.' using errcode = 'restrict_violation';
  end if;
  if coalesce(trim(p_reference), '') = '' then
    raise exception 'A payment reference (UTR or receipt number) is required.' using errcode = 'restrict_violation';
  end if;
  select * into v_inv from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if v_inv.paid_at is not null then raise exception 'That invoice is already marked paid.' using errcode = 'restrict_violation'; end if;
  if p_amount is null or round(p_amount, 2) <> round(coalesce(v_inv.total_inr, 0), 2) then
    raise exception 'Payment must be the full invoice amount (%). Partial payments are not accepted.', coalesce(v_inv.total_inr, 0) using errcode = 'restrict_violation';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'mark_as_paid' and entity_id = p_invoice::text and status = 'Pending') then
    raise exception 'A payment for this invoice is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_direct := public.is_rks_tenant(v_inv.tenant_id); -- 0839
  if v_direct then -- the same update the approval would make (apply_approved_payment)
    update public.invoices
       set paid_at = coalesce(p_paid_on::timestamptz, now()), paid_method = p_method, paid_amount = p_amount, paid_reference = p_reference,
           paid_proof_path = p_proof_path, paid_marked_by = coalesce(v_me, 'Staff'), paid_approved_by = 'No approval needed (RKS)', status = 'Paid'
     where id = v_inv.id
    returning document_request_id into v_doc;
    if v_doc is not null then update public.document_requests set status = 'Paid' where id = v_doc and status in ('Approved', 'Invoice sent'); end if;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, decided_by, decided_at, payload)
  values (public.auth_tenant_id(), 'mark_as_paid', p_invoice::text, v_inv.booking_id, v_inv.invoice_no,
          'Mark ' || v_inv.invoice_no || ' as paid (' || p_method || ', ref ' || p_reference || ')',
          coalesce(v_me, 'Staff'), case when v_direct then 'Approved' else 'Pending' end,
          case when v_direct then 'No approval needed (RKS)' end, case when v_direct then now() end,
          jsonb_build_object('method', p_method, 'amount', p_amount, 'reference', p_reference, 'paidOn', p_paid_on, 'proofPath', p_proof_path, 'direct', v_direct));
end $function$;
