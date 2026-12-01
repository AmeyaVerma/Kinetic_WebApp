-- 0191 Spec v3 Phase 5 (part): RKS invoice numbering (PF2627-0001, CN/DN), one currency per invoice, discount as a percentage,
-- a draft is claimed by one person at a time, and a deleted draft can be restored within 30 days.
alter table public.invoice_lines add column if not exists discount_pct numeric;
alter table public.invoices add column if not exists editing_by uuid;
alter table public.invoices add column if not exists editing_name text;
alter table public.invoices add column if not exists editing_at timestamptz;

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
  if v_cur <> 'INR' and v_rate <= 0 then raise exception 'Type the exchange rate (INR for 1 %).', v_cur using errcode = 'restrict_violation'; end if;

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
    if v_rks and lc <> v_cur then raise exception 'Line %: every line uses the invoice currency (%).', i, v_cur using errcode = 'restrict_violation'; end if;
    ex := case when lc = v_cur then 1 else coalesce(nullif(ln ->> 'ex_rate', '')::numeric, 0) end;
    d := coalesce(nullif(ln ->> 'discount', '')::numeric, 0);
    if q <= 0 then raise exception 'Line %: quantity must be more than zero.', i using errcode = 'restrict_violation'; end if;
    if r < 0 then raise exception 'Line %: rate cannot be negative.', i using errcode = 'restrict_violation'; end if;
    if ex <= 0 then raise exception 'Line %: type the exchange rate from % to %.', i, lc, v_cur using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.currencies where tenant_id = v_ten and code = lc and active) then
      raise exception 'Line %: currency % is not active.', i, lc using errcode = 'restrict_violation';
    end if;
    it := null;
    if nullif(ln ->> 'item_id', '') is not null then
      select * into it from public.invoice_items where id = (ln ->> 'item_id')::uuid;
      if not found then raise exception 'Line %: that item is not in the Invoice Items master.', i using errcode = 'no_data_found'; end if;
    end if;
    amt := round(q * r * ex, 2);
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
    insert into public.invoice_lines (invoice_id, line_no, particulars, sac_code, qty, uom, rate, currency, ex_rate, taxable_amount, non_taxable_amount,
                                      igst_rate, igst_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, tenant_id,
                                      item_id, narration, discount, discount_pct, gst_rate, amount, line_total, rate_source, rate_valid_to)
    values (v_id, i, coalesce(it.name, nullif(trim(ln ->> 'particulars'), ''), 'Item'), coalesce(it.sac_hsn, nullif(ln ->> 'sac_code', '')), q,
            coalesce(nullif(ln ->> 'uom', ''), it.default_uom, 'NOS'), r, lc, ex, tx, 0,
            case when v_treat = 'IGST' then g else 0 end, l_ig, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_cg, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_sg,
            v_ten, it.id, nullif(ln ->> 'narration', ''), d, case when d_pct is null then null else round(d_pct, 2) end, l_g, amt, tx + l_ig + l_cg + l_sg,
            coalesce(nullif(ln ->> 'rate_source', ''), 'typed'), nullif(ln ->> 'rate_valid_to', '')::date);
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
    subtotal = sub, tax_total = tax, round_off = ro, grand_total = tot, total_inr = round(tot * v_rate, 2),
    amount_in_words = public.amount_in_words(tot, v_cur), notes = nullif(p ->> 'notes', ''), remarks = nullif(p ->> 'remarks', ''),
    saved_at = clock_timestamp(),
    rate_source_note = nullif(p ->> 'rate_source_note', ''), terms = coalesce(nullif(p ->> 'terms', ''), terms)
  where id = v_id;
  perform set_config('app.erp_invoice_fn', '', true);
  return v_id;
end $fn$;
revoke all on function public.save_invoice(jsonb) from public, anon;
grant execute on function public.save_invoice(jsonb) to authenticated;

-- A16: two people cannot edit the same draft. The claim lasts 3 minutes and is renewed while the editor is open.
create or replace function public.claim_invoice_edit(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare inv public.invoices%rowtype; v_me text;
begin
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and deleted_at is null;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then return jsonb_build_object('ok', true, 'locked', true); end if;
  if inv.editing_by is not null and inv.editing_by <> auth.uid() and inv.editing_at > now() - interval '3 minutes' then
    return jsonb_build_object('ok', false, 'by', coalesce(inv.editing_name, 'someone else'));
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set editing_by = auth.uid(), editing_name = coalesce(v_me, 'Staff'), editing_at = now() where id = p_id;
  perform set_config('app.erp_invoice_fn', '', true);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.claim_invoice_edit(uuid) from public, anon;
grant execute on function public.claim_invoice_edit(uuid) to authenticated;

create or replace function public.release_invoice_edit(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set editing_by = null, editing_name = null, editing_at = null where id = p_id and editing_by = auth.uid() and tenant_id = public.auth_tenant_id();
  perform set_config('app.erp_invoice_fn', '', true);
end $$;
revoke all on function public.release_invoice_edit(uuid) from public, anon;
grant execute on function public.release_invoice_edit(uuid) to authenticated;

-- a deleted draft goes to the recycle list for 30 days
create or replace function public.restore_invoice(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can restore an invoice.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set deleted_at = null, deleted_by = null, delete_reason = null
   where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null and deleted_at > now() - interval '30 days';
  get diagnostics n = row_count;
  perform set_config('app.erp_invoice_fn', '', true);
  if n = 0 then raise exception 'That invoice cannot be restored (not deleted, or deleted more than 30 days ago).' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.restore_invoice(uuid) from public, anon;
grant execute on function public.restore_invoice(uuid) to authenticated;
