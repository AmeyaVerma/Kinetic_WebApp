-- RKS Phase 6: Invoicing exactly as the mockup.
--  * saved_at: every save stamps it; a save made on a stale copy is refused (Save draft never silently overwrites)
--  * soft delete: Admin only, a Proforma or any unlocked draft only, with a reason; hidden from every list; a direct delete is refused for everybody
--  * the IGST % on a line is a calculated cell: it comes from the item master, a value sent in the request is ignored
alter table public.invoices add column if not exists saved_at timestamptz;
alter table public.invoices add column if not exists deleted_at timestamptz;
alter table public.invoices add column if not exists deleted_by text;
alter table public.invoices add column if not exists delete_reason text;

-- deleted invoices are hidden from everybody who reads (the row stays, with the reason, in the audit log)
drop policy if exists "read invoices" on public.invoices;
create policy "read invoices" on public.invoices for select using (
  tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (
    (select public.can_read_invoices())
    or ((select public.portal_kind()) = 'customer' and party_id = (select public.portal_party_id()) and published_to_portal)));
drop policy if exists "read invoice_lines" on public.invoice_lines;
create policy "read invoice_lines" on public.invoice_lines for select using (
  exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id()) and i.deleted_at is null
          and ((select public.can_read_invoices()) or ((select public.portal_kind()) = 'customer' and i.party_id = (select public.portal_party_id()) and i.published_to_portal))));

-- no signed-in user deletes an ERP invoice row directly; the function below is the only way
create or replace function public.refuse_direct_invoice_delete() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if old.made_in_erp and auth.uid() is not null and coalesce(current_setting('app.erp_invoice_fn', true), '') <> '1' then
    raise exception 'An invoice is deleted with Delete (Admin only, with a reason). A Tax Invoice is cancelled with a Credit Note.' using errcode = 'insufficient_privilege';
  end if;
  return old;
end $fn$;
drop trigger if exists yy_refuse_direct_invoice_delete on public.invoices;
create trigger yy_refuse_direct_invoice_delete before delete on public.invoices for each row execute function public.refuse_direct_invoice_delete();

create or replace function public.delete_invoice(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; v_me text;
begin
  if public.auth_role() <> 'admin' then
    raise exception 'Only an Admin can delete an invoice.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for deleting this invoice.' using errcode = 'restrict_violation'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and deleted_at is null;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null or inv.doc_kind = 'Tax Invoice' then
    raise exception 'A Tax Invoice cannot be deleted. Cancel it with a Credit Note.' using errcode = 'restrict_violation';
  end if;
  if inv.zoho_invoice_id is not null then raise exception 'This invoice is already in Zoho, so it cannot be deleted here.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set deleted_at = now(), deleted_by = coalesce(v_me, 'Admin'), delete_reason = trim(p_reason) where id = inv.id;
  perform set_config('app.erp_invoice_fn', '', true);
end $fn$;
revoke all on function public.delete_invoice(uuid, text) from public, anon;
grant execute on function public.delete_invoice(uuid, text) to authenticated;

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
    v_n := public.next_document_number('erp_invoice');
    insert into public.invoices (tenant_id, invoice_no, series, seq, type, doc_kind, status, made_in_erp, erp_ref, booking_id, ff_shipment_id, party_id,
                                 invoice_date, currency, created_by, prepared_by)
    values (v_ten, 'ERP-' || lpad(v_n::text, 4, '0'), 'ERP', v_n, 'AR', v_kind, 'Draft', true, 'ERP-' || lpad(v_n::text, 4, '0'), v_booking, v_ff, v_party,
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
    if d < 0 or d > amt then raise exception 'Line %: discount must be between zero and the amount.', i using errcode = 'restrict_violation'; end if;
    tx := amt - d;
    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(it.gst_rate, 18) end;
    l_ig := 0; l_cg := 0; l_sg := 0; l_g := g;
    if v_treat = 'IGST' then l_ig := round(tx * g / 100, 2);
    elsif v_treat = 'CGST_SGST' then l_cg := round(tx * g / 200, 2); l_sg := l_cg; end if;
    insert into public.invoice_lines (invoice_id, line_no, particulars, sac_code, qty, uom, rate, currency, ex_rate, taxable_amount, non_taxable_amount,
                                      igst_rate, igst_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, tenant_id,
                                      item_id, narration, discount, gst_rate, amount, line_total, rate_source, rate_valid_to)
    values (v_id, i, coalesce(it.name, nullif(trim(ln ->> 'particulars'), ''), 'Item'), coalesce(it.sac_hsn, nullif(ln ->> 'sac_code', '')), q,
            coalesce(nullif(ln ->> 'uom', ''), it.default_uom, 'NOS'), r, lc, ex, tx, 0,
            case when v_treat = 'IGST' then g else 0 end, l_ig, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_cg, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_sg,
            v_ten, it.id, nullif(ln ->> 'narration', ''), d, l_g, amt, tx + l_ig + l_cg + l_sg,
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
