-- 0215: F1 invoice rules (brief RKS_F1_INVOICE_TAX). NOT APPLIED: waits for Ameya's yes.
--  1. save_invoice: an RKS invoice in USD is always zero-rated (no GST), even for a customer with an Indian GSTIN. The rest of the function is 0211 unchanged
--     (it already refuses a missing exchange rate on a foreign line).
--  2. rks_alerts: an invoice is overdue only AFTER its due date, never on the day it is due or made (and test invoices are excluded).

create or replace function public.save_invoice(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare
  v_ten uuid := public.auth_tenant_id();
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_dt text := p ->> 'doc_type';
  v_kind text;
  inv public.invoices%rowtype;
  agn public.invoices%rowtype;
  party public.parties%rowtype;
  cs public.company_settings%rowtype;
  it public.invoice_items%rowtype;
  v_cur text; v_rate numeric; v_gstin text; v_code text; v_sname text; v_treat text; v_pos text; v_addr text;
  v_me text; v_n integer; ln jsonb; i integer := 0;
  q numeric; r numeric; ex numeric; d numeric; amt numeric; tx numeric; g numeric; lc text;
  sub numeric := 0; tax numeric := 0; igst numeric := 0; cg numeric := 0; sg numeric := 0;
  grand numeric; ro numeric := 0; tot numeric; v_party uuid; v_booking uuid; v_ff uuid;
  l_ig numeric; l_cg numeric; l_sg numeric; l_g numeric;
  ex_inr numeric; fct numeric; inr_amt numeric; tx_inr numeric; sub_inr numeric := 0; tax_inr numeric := 0; l_ig_inr numeric; l_cg_inr numeric;
  d_pct numeric; v_rks boolean; v_pre text; v_fy text := public.fy_code(); v_no text;
begin
  if public.auth_role() not in ('admin', 'finance', 'ops', 'documentation') then
    raise exception 'Your role cannot prepare invoices.' using errcode = 'insufficient_privilege';
  end if;
  if v_dt not in ('sales', 'debit_note', 'credit_note') then
    raise exception 'Choose a sales invoice, a debit note or a credit note.' using errcode = 'restrict_violation';
  end if;
  if v_dt in ('debit_note', 'credit_note') and public.auth_role() not in ('admin', 'finance') then
    raise exception 'Only Finance or an Admin can raise a debit or credit note.' using errcode = 'insufficient_privilege';
  end if;
  v_kind := case v_dt when 'sales' then 'Proforma' when 'debit_note' then 'Debit Note' else 'Credit Note' end;
  select * into cs from public.company_settings where tenant_id = v_ten;
  select exists (select 1 from public.tenants t where t.id = v_ten and t.name ilike 'rks%') into v_rks;
  select name into v_me from public.profiles where id = auth.uid();

  if v_id is not null then
    select * into inv from public.invoices where id = v_id and tenant_id = v_ten and made_in_erp;
    if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
    if inv.locked_at is not null then raise exception 'This invoice is created and locked. Correct it with a credit note.' using errcode = 'restrict_violation'; end if;
    v_kind := inv.doc_kind;
    if nullif(p ->> 'expected_saved_at', '') is not null and inv.saved_at is not null and inv.saved_at <> (p ->> 'expected_saved_at')::timestamptz then
      raise exception 'Somebody else saved this invoice after you opened it. Close it and open it again to see their changes.' using errcode = 'restrict_violation';
    end if;
  end if;

  v_booking := nullif(p ->> 'booking_id', '')::uuid; v_ff := nullif(p ->> 'ff_shipment_id', '')::uuid;
  if v_booking is not null and not exists (select 1 from public.bookings where id = v_booking and tenant_id = v_ten) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if v_ff is not null and not exists (select 1 from public.ff_shipments where id = v_ff and tenant_id = v_ten) then raise exception 'That shipment does not exist.' using errcode = 'no_data_found'; end if;

  if v_dt = 'credit_note' or v_dt = 'debit_note' and nullif(p ->> 'against_invoice_id', '') is not null then
    select * into agn from public.invoices where id = (p ->> 'against_invoice_id')::uuid and tenant_id = v_ten;
    if not found or agn.doc_kind <> 'Tax Invoice' or agn.locked_at is null then
      raise exception 'Choose a Tax Invoice to raise this against.' using errcode = 'restrict_violation';
    end if;
  end if;

  v_party := coalesce(nullif(p ->> 'party_id', '')::uuid, agn.party_id);
  select * into party from public.parties where id = v_party;
  if not found then raise exception 'Choose the customer (Bill to) from the Parties master.' using errcode = 'restrict_violation'; end if;

  v_cur := coalesce(nullif(p ->> 'currency', ''), agn.currency, 'INR');
  if not exists (select 1 from public.currencies where tenant_id = v_ten and code = v_cur and active) then
    raise exception 'Currency % is not active. An Admin can switch it on in Master Data.', v_cur using errcode = 'restrict_violation';
  end if;
  v_rate := case when v_cur = 'INR' then 1 else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, 0) end;
  if v_rks then
    -- RKS (C8): every line has its own currency and its own rate (INR per unit). A USD invoice states its total in USD; the USD figure of an INR line
    -- is worked out with the rate of the first USD line, so a USD invoice needs a USD line.
    if v_cur <> 'INR' then
      -- (an older screen sends ex_rate 1 on every line and the typed rate as exchange_rate; that rate is used when a foreign line has no rate of its own)
      select case when coalesce(nullif(l ->> 'ex_rate', '')::numeric, 0) > 1 then (l ->> 'ex_rate')::numeric else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, 0) end
        into v_rate from jsonb_array_elements(p -> 'lines') l where coalesce(nullif(l ->> 'currency', ''), v_cur) = v_cur limit 1;
      if v_rate is null or v_rate <= 0 then raise exception 'A % invoice needs at least one % line with its exchange rate (INR per 1 %).', v_cur, v_cur, v_cur using errcode = 'restrict_violation'; end if;
    else v_rate := 1; end if;
  elsif v_cur <> 'INR' and v_rate <= 0 then raise exception 'Type the exchange rate (INR for 1 %).', v_cur using errcode = 'restrict_violation'; end if;

  -- Bill-to snapshot and tax type: the GSTIN's first two digits decide it; no GSTIN means the party's state.
  v_gstin := nullif(upper(trim(party.gstin)), '');
  if v_gstin is not null and v_gstin ~ '^[0-9]{2}[A-Z0-9]{13}$' then v_code := left(v_gstin, 2);
  elsif party.state is not null then v_code := public.gst_state_code_from_name(party.state); end if;
  v_sname := public.gst_state_name(v_code);
  v_addr := coalesce(nullif(trim(concat_ws(', ', nullif(party.address_line, ''), nullif(party.city, ''), nullif(trim(concat_ws(' ', nullif(party.state, ''), nullif(party.postal_code, ''))), ''))), ''), party.address_raw);
  if v_code is null and coalesce(party.country, '') !~* '^(india|in|ind)?$' and v_gstin is null then
    v_treat := 'ZERO_RATED_LUT'; v_pos := 'Outside India'; v_sname := null;
  elsif v_code is null then
    raise exception 'This customer has no GSTIN and no state, so the tax type cannot be worked out. Add one on the party first.' using errcode = 'restrict_violation';
  else
    v_treat := case when v_code = coalesce(cs.state_code, '27') then 'CGST_SGST' else 'IGST' end;
    v_pos := v_sname;
  end if;
  -- F1 (Ameya's rule): an RKS invoice stated in USD carries no GST of any kind, whoever the customer is (export under LUT).
  if v_rks and v_cur = 'USD' then v_treat := 'ZERO_RATED_LUT'; end if;

  if jsonb_typeof(p -> 'lines') <> 'array' or jsonb_array_length(p -> 'lines') = 0 then
    raise exception 'Add at least one item.' using errcode = 'restrict_violation';
  end if;

  if v_id is null then
    perform set_config('app.erp_save', '1', true);
    if v_rks then
      -- RKS numbering (spec B1): PF2627-0001 for a proforma, CN2627-0001 / DN2627-0001 for notes. A Tax Invoice takes its number from Zoho.
      v_pre := case v_kind when 'Proforma' then 'PF' when 'Credit Note' then 'CN' else 'DN' end;
      v_n := public.next_document_number('rks_' || lower(v_pre), v_fy);
      v_no := v_pre || v_fy || '-' || lpad(v_n::text, 4, '0');
    else
      v_pre := 'ERP';
      v_n := public.next_document_number('erp_invoice');
      v_no := 'ERP-' || lpad(v_n::text, 4, '0');
    end if;
    insert into public.invoices (tenant_id, invoice_no, series, seq, type, doc_kind, status, made_in_erp, erp_ref, booking_id, ff_shipment_id, party_id,
                                 invoice_date, currency, created_by, prepared_by)
    values (v_ten, v_no, v_pre, v_n, 'AR', v_kind, 'Draft', true, v_no, v_booking, v_ff, v_party,
            coalesce(nullif(p ->> 'invoice_date', '')::date, current_date), v_cur, v_me, v_me)
    returning id into v_id;
    perform set_config('app.erp_save', '', true);
  else
    delete from public.invoice_lines where invoice_id = v_id;
  end if;

  for ln in select * from jsonb_array_elements(p -> 'lines') loop
    i := i + 1;
    q := coalesce(nullif(ln ->> 'qty', '')::numeric, 0);
    r := coalesce(nullif(ln ->> 'rate', '')::numeric, 0);
    lc := coalesce(nullif(ln ->> 'currency', ''), v_cur);
    if v_rks then
      -- ex_rate is INR per 1 unit of the line currency (INR lines: 1). fct turns the line's own money into the invoice currency.
      ex := case when lc = 'INR' then 1 else coalesce(nullif(ln ->> 'ex_rate', '')::numeric, 0) end;
      if lc <> 'INR' and ex = 1 and coalesce(nullif(p ->> 'exchange_rate', '')::numeric, 0) > 1 then ex := (p ->> 'exchange_rate')::numeric; end if;
      fct := case when v_cur = 'INR' then ex when lc = v_cur then 1 else ex / v_rate end;
    else
      ex := case when lc = v_cur then 1 else coalesce(nullif(ln ->> 'ex_rate', '')::numeric, 0) end;
      fct := ex;
    end if;
    d := coalesce(nullif(ln ->> 'discount', '')::numeric, 0);
    if q <= 0 then raise exception 'Line %: quantity must be more than zero.', i using errcode = 'restrict_violation'; end if;
    if r < 0 then raise exception 'Line %: rate cannot be negative.', i using errcode = 'restrict_violation'; end if;
    if ex <= 0 then raise exception 'Line %: type the exchange rate (INR for 1 %).', i, lc using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.currencies where tenant_id = v_ten and code = lc and active) then
      raise exception 'Line %: currency % is not active.', i, lc using errcode = 'restrict_violation';
    end if;
    it := null;
    if nullif(ln ->> 'item_id', '') is not null then
      select * into it from public.invoice_items where id = (ln ->> 'item_id')::uuid;
      if not found then raise exception 'Line %: that item is not in the Invoice Items master.', i using errcode = 'no_data_found'; end if;
    end if;
    amt := round(q * r * fct, 2);
    inr_amt := round(q * r * ex, 2);
    d_pct := nullif(ln ->> 'discount_pct', '')::numeric;
    if d_pct is not null then
      if d_pct < 0 or d_pct > 100 then raise exception 'Line %: discount is a percentage from 0 to 100.', i using errcode = 'restrict_violation'; end if;
      d := round(amt * round(d_pct, 2) / 100, 2);
    end if;
    if d < 0 or d > amt then raise exception 'Line %: discount must be between zero and the amount.', i using errcode = 'restrict_violation'; end if;
    tx := amt - d;
    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(it.gst_rate, 18) end;
    l_ig := 0; l_cg := 0; l_sg := 0; l_g := g;
    if v_treat = 'IGST' then l_ig := round(tx * g / 100, 2);
    elsif v_treat = 'CGST_SGST' then l_cg := round(tx * g / 200, 2); l_sg := l_cg; end if;
    -- the rupee value of the line after its discount, and the GST on it (this is what Billed, Outstanding and Zoho use)
    tx_inr := round(inr_amt * (1 - coalesce(round(d_pct, 2), case when amt > 0 then d / amt * 100 else 0 end) / 100), 2);
    l_ig_inr := case when v_treat = 'IGST' then round(tx_inr * g / 100, 2) else 0 end;
    l_cg_inr := case when v_treat = 'CGST_SGST' then round(tx_inr * g / 200, 2) else 0 end;
    sub_inr := sub_inr + tx_inr; tax_inr := tax_inr + l_ig_inr + 2 * l_cg_inr;
    insert into public.invoice_lines (invoice_id, line_no, particulars, sac_code, qty, uom, rate, currency, ex_rate, taxable_amount, non_taxable_amount,
                                      igst_rate, igst_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, tenant_id,
                                      item_id, narration, discount, discount_pct, gst_rate, amount, line_total, rate_source, rate_valid_to, inr_amount)
    values (v_id, i, coalesce(it.name, nullif(trim(ln ->> 'particulars'), ''), 'Item'), coalesce(it.sac_hsn, nullif(ln ->> 'sac_code', '')), q,
            coalesce(nullif(ln ->> 'uom', ''), it.default_uom, 'NOS'), r, lc, ex, tx, 0,
            case when v_treat = 'IGST' then g else 0 end, l_ig, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_cg, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_sg,
            v_ten, it.id, nullif(ln ->> 'narration', ''), d, case when d_pct is null then null else round(d_pct, 2) end, l_g, amt, tx + l_ig + l_cg + l_sg,
            coalesce(nullif(ln ->> 'rate_source', ''), 'typed'), nullif(ln ->> 'rate_valid_to', '')::date, inr_amt);
    sub := sub + tx; igst := igst + l_ig; cg := cg + l_cg; sg := sg + l_sg;
  end loop;

  tax := igst + cg + sg;
  grand := sub + tax;
  if v_cur = 'INR' then ro := round(grand) - grand; end if;
  tot := grand + ro;

  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set
    discount_approved_by = null,
    party_id = v_party, party_name = coalesce(nullif(party.legal_name, ''), party.display_name), party_address = v_addr, party_gstin = v_gstin,
    party_state = v_sname, party_state_code = v_code,
    place_of_supply = v_pos, place_of_supply_code = v_code, tax_treatment = v_treat,
    lut_number = case when v_treat = 'ZERO_RATED_LUT' then cs.lut_number else null end,
    invoice_date = coalesce(nullif(p ->> 'invoice_date', '')::date, invoice_date), due_date = coalesce(nullif(p ->> 'due_date', '')::date, nullif(p ->> 'invoice_date', '')::date, invoice_date),
    currency = v_cur, fx_rate = v_rate, booking_id = v_booking, ff_shipment_id = v_ff, against_invoice_id = agn.id,
    subtotal = sub, tax_total = tax, round_off = ro, grand_total = tot, total_inr = case when v_rks and v_cur <> 'INR' then round(sub_inr + tax_inr, 2) else round(tot * v_rate, 2) end,
    amount_in_words = public.amount_in_words(tot, v_cur), notes = nullif(p ->> 'notes', ''), remarks = nullif(p ->> 'remarks', ''),
    saved_at = clock_timestamp(),
    rate_source_note = nullif(p ->> 'rate_source_note', ''), terms = coalesce(nullif(p ->> 'terms', ''), terms)
  where id = v_id;
  perform set_config('app.erp_invoice_fn', '', true);
  return v_id;
end $fn$;

revoke all on function public.save_invoice(jsonb) from public, anon;
grant execute on function public.save_invoice(jsonb) to authenticated;

create or replace function public.rks_alerts() returns table (kind text, severity text, title text, body text, link text, ref_key text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_admin boolean; v_fin boolean; v_ops boolean;
begin
  if v_ten is null or auth.uid() is null or not public.is_rks_tenant(v_ten) then return; end if;
  v_admin := v_role = 'admin'; v_fin := v_role in ('admin','finance'); v_ops := v_role in ('admin','ops','documentation','sales','management');
  return query
  with raw as (
    -- free days ending: from the free-day tracker (discharge date plus free days), not yet returned, ending in the next 2 days
    select 'free_days_ending'::text k, 'amber'::text s, 'Free days ending on ' || d.ref t,
           'Free days end ' || to_char(d.free_ends_on, 'DD Mon YYYY') b, '/freight/' || d.ff_id l, 'fd-' || d.ff_id k2
      from (select distinct on (x.ff_id) x.* from public._detention_rows(v_ten, false) x order by x.ff_id) d
     where v_ops and d.returned_on is null and d.days_left between 0 and 2
    union all
    -- ETA changed in the last 3 days (from the audit trail)
    select 'eta_changed', 'amber', 'ETA changed on ' || f.ref,
           'Was ' || coalesce(to_char((a.old_data ->> 'eta')::timestamptz, 'DD Mon'), '-') || ', now ' || coalesce(to_char((a.new_data ->> 'eta')::timestamptz, 'DD Mon'), '-'), '/freight/' || f.id, 'eta-' || a.id
      from public.audit_log a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.changed_at > now() - interval '3 days'
       and f.deleted_at is null and (a.old_data ->> 'eta') is distinct from (a.new_data ->> 'eta') and (a.old_data ->> 'eta') is not null
    union all
    -- lifecycle step not updated for 7 days
    select 'lifecycle_stale', 'amber', f.ref || ' has not moved for 7 days', 'Last step ' || coalesce(f.lc_last_step, 'none') || ' on ' || coalesce(to_char(f.lc_last_at, 'DD Mon'), 'a long time ago'), '/freight/' || f.id, 'lc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
       and coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
    union all
    -- invoice unpaid: due date, +7, +15, +30 days, to Finance then Admin
    select 'invoice_unpaid', case when current_date - i.due_date >= 15 then 'red' else 'amber' end,
           coalesce(i.erp_ref, i.invoice_no) || ' unpaid, ' || (current_date - i.due_date) || ' days past due',
           coalesce(i.party_name, '') || ' · ' || i.currency || ' ' || public._invoice_balance(i.id)::text,
           '/accounts', 'inv-' || i.id || '-' || (case when current_date - i.due_date >= 30 then 30 when current_date - i.due_date >= 15 then 15 when current_date - i.due_date >= 7 then 7 else 0 end)
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and public._invoice_balance(i.id) > 0.005 and coalesce(i.status, '') <> 'Cancelled'
       and i.due_date is not null and i.due_date < current_date and not coalesce(i.is_test, false) and i.created_at::date < current_date
    union all
    -- approval waiting (immediately, then every day it is still waiting)
    select 'approval_waiting', case when current_date - a.requested_at::date >= 3 then 'red' else 'amber' end, 'Approval waiting: ' || coalesce(a.summary, a.entity_type),
           'Asked by ' || a.requested_by || ', waiting ' || (current_date - a.requested_at::date) || ' day(s)', '/approvals', 'ap-' || a.id || '-' || current_date
      from public.approvals a
     where public.is_approver() and a.tenant_id = v_ten and a.status = 'Pending' and coalesce(a.requested_by_user, '00000000-0000-0000-0000-000000000000'::uuid) <> auth.uid()
    union all
    -- a document the next step needs: hazardous cargo with no MSDS
    select 'document_missing', 'amber', 'MSDS missing on ' || f.ref, 'Hazardous cargo cannot move to the next step without it', '/freight/' || f.id, 'doc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.hazmat_status, '') not in ('', 'None', 'Not hazardous', 'No') and f.msds_path is null
    union all
    -- a failed Zoho push
    select 'zoho_failed', 'red', 'Zoho push failed for ' || coalesce(i.erp_ref, i.invoice_no), coalesce(i.zoho_exception_reason, 'Tried ' || i.zoho_push_attempts || ' time(s)'), '/accounts', 'zoho-' || i.id
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and coalesce(i.zoho_push_attempts, 0) > 0 and i.zoho_pushed_at is null and i.zoho_invoice_id is null and coalesce(i.zoho_exception_reason, '') = ''
    union all
    -- quotes about to expire (digest content)
    select 'quote_expiring', 'amber', 'Quote ' || q.quote_no || ' expires ' || to_char(q.valid_until, 'DD Mon'), coalesce(q.customer_name, ''), '/freight/quotations', 'q-' || q.id
      from public.quotations q
     where v_ops and q.tenant_id = v_ten and q.valid_until between current_date and current_date + 3 and coalesce(q.status, '') in ('Draft', 'Sent', 'Open')
  )
  select r.k, r.s, r.t, r.b, r.l, r.k2 from raw r
   where v_admin and public.notify_critical(r.k)   -- Admin alerts cannot be switched off
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);
end $$;

revoke all on function public.rks_alerts() from public, anon;
grant execute on function public.rks_alerts() to authenticated;
