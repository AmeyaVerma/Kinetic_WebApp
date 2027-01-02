-- Invoicing (REQ-166 to REQ-180), design: docs/INVOICING_DESIGN.md, parts A, B, C, F data, H, I and the
-- database half of G. Nothing here talks to Zoho; the push rule is enforced here, in the database.
--
-- Decisions (also listed under "Defaults taken" in the DEV log):
--  * invoices keeps its existing columns. doc_kind is the document state: Proforma -> Tax Invoice (one way),
--    plus Credit Note and Debit Note. type stays AR/AP. made_in_erp marks invoices made by this flow, so the
--    older "Zoho invoice record" rows keep working untouched.
--  * invoice money columns hold the INVOICE currency (subtotal, tax_total, round_off, grand_total);
--    total_inr stays the rupee equivalent, so reports that add total_inr keep adding rupees.

------------------------------------------------------------ A. Invoice Items master
create table if not exists public.invoice_items (
  id                   uuid primary key default gen_random_uuid(),
  item_code            text not null unique,
  name                 text not null,
  item_group           text,
  sac_hsn              text,
  applies_to           text,
  gst_rate             numeric(5,2) not null default 18,
  taxable              boolean not null default true,
  default_uom          text not null default 'NOS',
  default_currency     text not null default 'INR',
  default_rate         numeric(14,2) not null default 0,
  description          text,
  review_notes         text,
  zoho_item_id_source  text,
  zoho_status          text,
  zoho_gst_percent     numeric(5,2),
  zoho_item_id_kinetic text,
  zoho_item_id_rks     text,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists invoice_items_name_idx on public.invoice_items (lower(name));
alter table public.invoice_items enable row level security;

drop policy if exists "read invoice_items" on public.invoice_items;
create policy "read invoice_items" on public.invoice_items for select using (public.is_staff());
drop policy if exists "admin writes invoice_items" on public.invoice_items;
create policy "admin writes invoice_items" on public.invoice_items for all
  using (public.is_admin()) with check (public.is_admin());

-- Every change (including a GST rate change) is an audit row holding the old and new values.
drop trigger if exists invoice_items_audit on public.invoice_items;
create trigger invoice_items_audit after insert or update or delete on public.invoice_items
  for each row execute function public.audit_row_change();

create or replace function public.touch_invoice_item() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists invoice_items_touch on public.invoice_items;
create trigger invoice_items_touch before update on public.invoice_items for each row execute function public.touch_invoice_item();

-- booking_charges pointed at a browser-only mock list (cc1, cc2). Point it at the master instead.
alter table public.booking_charges add column if not exists item_id uuid references public.invoice_items(id) on delete set null;

------------------------------------------------------------ B. Currencies: active flag
alter table public.currencies add column if not exists active boolean not null default false;
update public.currencies set active = true where code in ('INR', 'USD');

------------------------------------------------------------ Company settings: invoice address and terms
alter table public.company_settings add column if not exists invoice_address text;
alter table public.company_settings add column if not exists invoice_terms text[];

update public.company_settings c set
  invoice_address = case
    when c.legal_name ilike 'RKS%' then E'Shop No. 221, 2nd Floor, Ecstasy City of Joy Business Park, Ashok Nagar,\nMulund West, Mumbai, Maharashtra 400080'
    else E'Crescent Business Square, Office 1009, 10th Floor, Kherani Road,\nSaki Naka, Andheri East, Mumbai, Maharashtra 400072' end,
  invoice_terms = array[
    'Payment should be immediate or as otherwise specifically agreed.',
    'Payment should be made by DD/PO/Cheque/TT in favour of "{company}". If a cheque is dishonoured for any reason whatsoever, the customer shall make the payment immediately along with bank charges.',
    'If the invoice is not paid within payment terms, interest @18% p.a. will be charged from the date of invoice.',
    'Documents and Delivery Order are released only after payment, unless approved by management.',
    'Damage coverage scheme is optional for dock destuff boxes.',
    'Subject to Mumbai jurisdiction.',
    'This is a computer-generated invoice and does not require a signature.']
 where c.invoice_address is null;

------------------------------------------------------------ C. Invoice data model
alter table public.invoices add column if not exists made_in_erp boolean not null default false;
alter table public.invoices add column if not exists erp_ref text;
alter table public.invoices add column if not exists against_invoice_id uuid references public.invoices(id);
alter table public.invoices add column if not exists grand_total numeric(14,2);
alter table public.invoices add column if not exists remarks text;
alter table public.invoices add column if not exists rate_source_note text;
alter table public.invoices add column if not exists locked_at timestamptz;
alter table public.invoices add column if not exists tax_invoice_at timestamptz;
alter table public.invoices add column if not exists tax_invoice_by text;
alter table public.invoices add column if not exists discount_approved_by text;
alter table public.invoices add column if not exists zoho_invoice_number text;
alter table public.invoices add column if not exists zoho_status text;
alter table public.invoices add column if not exists zoho_pushed_at timestamptz;
alter table public.invoices add column if not exists zoho_pushed_by text;
alter table public.invoices add column if not exists zoho_last_read_at timestamptz;
alter table public.invoices add column if not exists zoho_push_attempt timestamptz;
alter table public.invoices add column if not exists zoho_push_attempts integer not null default 0;
alter table public.invoices add column if not exists zoho_exception_reason text;
alter table public.invoices add column if not exists zoho_exception_by text;
alter table public.invoices add column if not exists zoho_exception_at timestamptz;

alter table public.invoices drop constraint if exists invoices_doc_kind_check;
alter table public.invoices add constraint invoices_doc_kind_check
  check (doc_kind in ('Proforma', 'Tax Invoice', 'Credit Note', 'Debit Note', 'Vendor Bill'));
alter table public.invoices drop constraint if exists invoices_paid_method_check;
alter table public.invoices add constraint invoices_paid_method_check
  check (paid_method is null or paid_method in ('Kinetic bank', 'Payment gateway', 'Other bank', 'Zoho'));

alter table public.invoice_lines add column if not exists item_id uuid references public.invoice_items(id) on delete set null;
alter table public.invoice_lines add column if not exists narration text;
alter table public.invoice_lines add column if not exists discount numeric(14,2) not null default 0;
alter table public.invoice_lines add column if not exists gst_rate numeric(5,2) not null default 0;
alter table public.invoice_lines add column if not exists amount numeric(14,2) not null default 0;
alter table public.invoice_lines add column if not exists line_total numeric(14,2) not null default 0;
alter table public.invoice_lines add column if not exists rate_source text;
alter table public.invoice_lines add column if not exists rate_valid_to date;

-- The rupee value of a foreign-currency invoice is the typed rate, never fetched: stop the automatic fill for new rows.
create or replace function public.apply_invoice_fx() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_rate numeric;
begin
  if coalesce(new.made_in_erp, false) then return new; end if;
  if new.currency is not null and new.currency <> 'INR' and coalesce(new.total_inr, 0) = 0 and new.fx_rate_used is null then
    select r.rate_inr into v_rate from public.fx_rates r
     where r.tenant_id = new.tenant_id and r.currency = new.currency and r.rate_date <= coalesce(new.invoice_date, current_date)
     order by r.rate_date desc limit 1;
    if v_rate is not null then
      new.fx_rate_used := v_rate;
      new.total_inr := round(coalesce(new.subtotal, 0) * v_rate, 2);
    end if;
  end if;
  return new;
end $fn$;

-- Operations and Documentation can see (and, through save_invoice, prepare) the invoices of their bookings.
create or replace function public.can_read_invoices() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin', 'finance', 'ops', 'documentation')
$$;
revoke all on function public.can_read_invoices() from public, anon;
grant execute on function public.can_read_invoices() to authenticated;

drop policy if exists "read invoices" on public.invoices;
create policy "read invoices" on public.invoices for select using (
  tenant_id = public.auth_tenant_id() and (
    public.can_read_invoices()
    or (public.portal_kind() = 'customer' and party_id = public.portal_party_id() and published_to_portal)));
drop policy if exists "read invoice_lines" on public.invoice_lines;
create policy "read invoice_lines" on public.invoice_lines for select using (
  exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = public.auth_tenant_id()
          and (public.can_read_invoices() or (public.portal_kind() = 'customer' and i.party_id = public.portal_party_id() and i.published_to_portal))));

------------------------------------------------------------ Helpers: state names, amount in words
create or replace function public.gst_state_name(p_code text) returns text language sql immutable as $$
  select case p_code
    when '01' then 'Jammu and Kashmir' when '02' then 'Himachal Pradesh' when '03' then 'Punjab' when '04' then 'Chandigarh'
    when '05' then 'Uttarakhand' when '06' then 'Haryana' when '07' then 'Delhi' when '08' then 'Rajasthan'
    when '09' then 'Uttar Pradesh' when '10' then 'Bihar' when '11' then 'Sikkim' when '12' then 'Arunachal Pradesh'
    when '13' then 'Nagaland' when '14' then 'Manipur' when '15' then 'Mizoram' when '16' then 'Tripura'
    when '17' then 'Meghalaya' when '18' then 'Assam' when '19' then 'West Bengal' when '20' then 'Jharkhand'
    when '21' then 'Odisha' when '22' then 'Chhattisgarh' when '23' then 'Madhya Pradesh' when '24' then 'Gujarat'
    when '26' then 'Dadra and Nagar Haveli and Daman and Diu' when '27' then 'Maharashtra' when '29' then 'Karnataka'
    when '30' then 'Goa' when '31' then 'Lakshadweep' when '32' then 'Kerala' when '33' then 'Tamil Nadu'
    when '34' then 'Puducherry' when '35' then 'Andaman and Nicobar Islands' when '36' then 'Telangana'
    when '37' then 'Andhra Pradesh' when '38' then 'Ladakh' when '97' then 'Other Territory' else null end
$$;

create or replace function public.gst_state_code_from_name(p_name text) returns text language sql immutable as $$
  select c from (values ('01'),('02'),('03'),('04'),('05'),('06'),('07'),('08'),('09'),('10'),('11'),('12'),('13'),('14'),('15'),('16'),
    ('17'),('18'),('19'),('20'),('21'),('22'),('23'),('24'),('26'),('27'),('29'),('30'),('31'),('32'),('33'),('34'),('35'),('36'),('37'),('38'),('97')) v(c)
  where lower(replace(public.gst_state_name(c), ' and ', ' & ')) = lower(replace(trim(p_name), ' and ', ' & '))
     or lower(public.gst_state_name(c)) = lower(trim(p_name)) limit 1
$$;

create or replace function public.num_words(p_n integer) returns text language plpgsql immutable as $$
declare
  ones text[] := array['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  tens text[] := array['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  n integer := p_n; r text := '';
begin
  if n >= 100 then
    r := ones[n / 100 + 1] || ' Hundred'; n := n % 100;
    if n > 0 then r := r || ' '; end if;
  end if;
  if n >= 20 then r := r || tens[n / 10 + 1] || case when n % 10 > 0 then ' ' || ones[n % 10 + 1] else '' end;
  elsif n > 0 then r := r || ones[n + 1]; end if;
  return r;
end $$;

-- Rupees use lakh and crore; other currencies use thousand, million and billion.
create or replace function public.amount_in_words(p_amount numeric, p_cur text default 'INR') returns text language plpgsql immutable as $$
declare
  a numeric := abs(coalesce(p_amount, 0));
  whole bigint := floor(a);
  frac integer := round((a - floor(a)) * 100);
  parts text[] := array[]::text[];
  major text; minor text; s text; v bigint;
begin
  if frac = 100 then whole := whole + 1; frac := 0; end if;
  if p_cur = 'INR' then
    major := 'Rupees'; minor := 'Paise';
    v := whole / 10000000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Crore'); end if;
    v := (whole % 10000000) / 100000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Lakh'); end if;
    v := (whole % 100000) / 1000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Thousand'); end if;
    v := whole % 1000; if v > 0 then parts := parts || public.num_words(v::int); end if;
  else
    major := case p_cur when 'USD' then 'US Dollars' else p_cur end; minor := case p_cur when 'USD' then 'Cents' else 'Subunits' end;
    v := whole / 1000000000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Billion'); end if;
    v := (whole % 1000000000) / 1000000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Million'); end if;
    v := (whole % 1000000) / 1000; if v > 0 then parts := parts || (public.num_words(v::int) || ' Thousand'); end if;
    v := whole % 1000; if v > 0 then parts := parts || public.num_words(v::int); end if;
  end if;
  s := case when cardinality(parts) = 0 then 'Zero' else array_to_string(parts, ' ') end;
  s := s || ' ' || major;
  if frac > 0 then s := s || ' and ' || public.num_words(frac) || ' ' || minor; end if;
  return s || ' Only';
end $$;

------------------------------------------------------------ Zoho link per party (REQ-175)
create table if not exists public.party_zoho_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  party_id uuid not null references public.parties(id) on delete cascade,
  zoho_contact_id text not null,
  linked_by text,
  linked_at timestamptz not null default now(),
  unique (tenant_id, party_id)
);
alter table public.party_zoho_links enable row level security;
drop policy if exists "read party_zoho_links" on public.party_zoho_links;
create policy "read party_zoho_links" on public.party_zoho_links for select using (tenant_id = public.auth_tenant_id() and public.is_staff());
drop policy if exists "write party_zoho_links" on public.party_zoho_links;
create policy "write party_zoho_links" on public.party_zoho_links for all
  using (tenant_id = public.auth_tenant_id() and public.can_write_accounts())
  with check (tenant_id = public.auth_tenant_id() and public.can_write_accounts());
drop trigger if exists party_zoho_links_audit on public.party_zoho_links;
create trigger party_zoho_links_audit after insert or update or delete on public.party_zoho_links for each row execute function public.audit_row_change();

------------------------------------------------------------ Save a proforma, debit note or credit note (server calculates everything)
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
    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(it.gst_rate, nullif(ln ->> 'gst_rate', '')::numeric, 18) end;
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
    rate_source_note = nullif(p ->> 'rate_source_note', ''), terms = coalesce(nullif(p ->> 'terms', ''), terms)
  where id = v_id;
  perform set_config('app.erp_invoice_fn', '', true);
  return v_id;
end $fn$;
revoke all on function public.save_invoice(jsonb) from public, anon;
grant execute on function public.save_invoice(jsonb) to authenticated;

------------------------------------------------------------ Create Tax Invoice (one way) / issue a note
create or replace function public.create_tax_invoice(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; cs public.company_settings%rowtype; v_me text; v_pct numeric; v_over boolean;
begin
  if public.auth_role() not in ('admin', 'finance') then
    raise exception 'Only Finance or an Admin can create a Tax Invoice.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This invoice is already created.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = inv.id) then raise exception 'Add at least one item first.' using errcode = 'restrict_violation'; end if;
  select * into cs from public.company_settings where tenant_id = inv.tenant_id;
  if coalesce(trim(cs.gstin), '') = '' then raise exception 'The company GSTIN is missing in Company settings.' using errcode = 'restrict_violation'; end if;
  if inv.tax_treatment = 'ZERO_RATED_LUT' and coalesce(trim(cs.lut_number), '') = '' then
    raise exception 'This is an export. Add the LUT number in Company settings before creating the Tax Invoice.' using errcode = 'restrict_violation';
  end if;
  v_pct := coalesce(cs.discount_approval_pct, 5);
  select exists (select 1 from public.invoice_lines l where l.invoice_id = inv.id and l.amount > 0 and l.discount * 100 > l.amount * v_pct) into v_over;
  if v_over and inv.discount_approved_by is null then
    raise exception 'A line discount is above % percent. Ask for approval first (Request discount approval).', v_pct using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set
    doc_kind = case when doc_kind = 'Proforma' then 'Tax Invoice' else doc_kind end,
    status = 'Approved', locked_at = now(), tax_invoice_at = now(), tax_invoice_by = v_me
  where id = inv.id;
  perform set_config('app.erp_invoice_fn', '', true);
end $fn$;
revoke all on function public.create_tax_invoice(uuid) from public, anon;
grant execute on function public.create_tax_invoice(uuid) to authenticated;

create or replace function public.request_invoice_discount(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; v_me text;
begin
  if public.auth_role() not in ('admin', 'finance', 'ops', 'documentation') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and locked_at is null;
  if not found then raise exception 'That invoice is not an open proforma.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the discount is needed.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'discount' and entity_id = inv.id::text and status = 'Pending') then
    raise exception 'A discount approval for this invoice is already waiting.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (inv.tenant_id, 'discount', inv.id::text, inv.erp_ref, 'Line discount above the allowed share on ' || inv.erp_ref || ' for ' || coalesce(inv.party_name, 'customer'),
          coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('invoiceDiscountId', inv.id, 'reason', p_reason));
end $fn$;
revoke all on function public.request_invoice_discount(uuid, text) from public, anon;
grant execute on function public.request_invoice_discount(uuid, text) to authenticated;

create or replace function public.decide_invoice_discount(p_approval uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare a public.approvals%rowtype; v_me text;
begin
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() and entity_type = 'discount';
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this; somebody else has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  if p_approve then
    perform set_config('app.erp_invoice_fn', '1', true);
    update public.invoices set discount_approved_by = coalesce(v_me, 'Admin') where id = (a.payload ->> 'invoiceDiscountId')::uuid and tenant_id = a.tenant_id;
    perform set_config('app.erp_invoice_fn', '', true);
  end if;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end where id = a.id;
end $fn$;
revoke all on function public.decide_invoice_discount(uuid, boolean, text) from public, anon;
grant execute on function public.decide_invoice_discount(uuid, boolean, text) to authenticated;

------------------------------------------------------------ Guards: nothing but the functions may create, lock or link an invoice
create or replace function public.guard_erp_invoice() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare fn boolean := coalesce(current_setting('app.erp_invoice_fn', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    -- only save_invoice creates these; a direct insert by a signed-in user is refused
    if new.made_in_erp and auth.uid() is not null and not fn and coalesce(current_setting('app.erp_save', true), '') <> '1' then
      raise exception 'Create invoices from the Invoicing tab.' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.made_in_erp and old.locked_at is not null then raise exception 'A created invoice cannot be deleted. Raise a credit note.' using errcode = 'restrict_violation'; end if;
    return old;
  end if;
  if not old.made_in_erp then return new; end if;

  -- lock: once created, the figures, party, currency and numbering never change
  if old.locked_at is not null and (
       (new.subtotal, new.tax_total, new.round_off, new.grand_total, new.total_inr, new.party_id, new.party_name, new.party_gstin, new.party_address,
        new.party_state_code, new.currency, new.fx_rate, new.invoice_date, new.tax_treatment, new.doc_kind, new.type, new.booking_id,
        new.ff_shipment_id, new.against_invoice_id, new.erp_ref, new.invoice_no, new.locked_at, new.tax_invoice_at, new.tax_invoice_by, new.amount_in_words)
       is distinct from
       (old.subtotal, old.tax_total, old.round_off, old.grand_total, old.total_inr, old.party_id, old.party_name, old.party_gstin, old.party_address,
        old.party_state_code, old.currency, old.fx_rate, old.invoice_date, old.tax_treatment, old.doc_kind, old.type, old.booking_id,
        old.ff_shipment_id, old.against_invoice_id, old.erp_ref, old.invoice_no, old.locked_at, old.tax_invoice_at, old.tax_invoice_by, old.amount_in_words)) then
    raise exception 'This invoice is created and locked. Correct it with a credit note.' using errcode = 'restrict_violation';
  end if;
  -- only create_tax_invoice may lock or flip the title
  if (new.locked_at is distinct from old.locked_at or new.doc_kind is distinct from old.doc_kind or new.discount_approved_by is distinct from old.discount_approved_by)
     and not fn then
    raise exception 'Use Create Tax Invoice.' using errcode = 'restrict_violation';
  end if;
  -- the Zoho fields are written only by the Zoho link functions
  if (new.zoho_invoice_id is distinct from old.zoho_invoice_id or new.zoho_invoice_number is distinct from old.zoho_invoice_number
      or new.zoho_status is distinct from old.zoho_status or new.zoho_pushed_at is distinct from old.zoho_pushed_at
      or new.zoho_exception_at is distinct from old.zoho_exception_at or new.zoho_exception_by is distinct from old.zoho_exception_by
      or new.zoho_exception_reason is distinct from old.zoho_exception_reason)
     and coalesce(current_setting('app.zoho_fn', true), '') <> '1' then
    raise exception 'The Zoho fields are set only by the Zoho link.' using errcode = 'restrict_violation';
  end if;
  -- THE HARD RULE: a draft goes to Zoho only for a created Tax Invoice, once, unless an Admin recorded an exception
  if new.zoho_invoice_id is distinct from old.zoho_invoice_id then
    if old.zoho_invoice_id is not null then raise exception 'This invoice is already in Zoho. It is saved there once.' using errcode = 'restrict_violation'; end if;
    if not (new.doc_kind = 'Tax Invoice' and new.type = 'AR' and new.locked_at is not null) and new.zoho_exception_at is null then
      raise exception 'Create the Tax Invoice first. An Admin can allow a Zoho draft before it, with a reason.' using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists zz_guard_erp_invoice on public.invoices;
create trigger zz_guard_erp_invoice before insert or update or delete on public.invoices for each row execute function public.guard_erp_invoice();

create or replace function public.guard_erp_invoice_lines() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id); locked boolean;
begin
  select (made_in_erp and locked_at is not null) into locked from public.invoices where id = v_inv;
  if coalesce(locked, false) then raise exception 'This invoice is created and locked. Correct it with a credit note.' using errcode = 'restrict_violation'; end if;
  return coalesce(new, old);
end $fn$;
drop trigger if exists zz_guard_erp_invoice_lines on public.invoice_lines;
create trigger zz_guard_erp_invoice_lines before insert or update or delete on public.invoice_lines for each row execute function public.guard_erp_invoice_lines();

------------------------------------------------------------ G (database half): the Zoho push rule
-- Admin records an exception for ONE invoice, with a reason; who and when are kept and the row change is audited.
create or replace function public.allow_zoho_before_tax(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text; n integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can allow a Zoho draft before the Tax Invoice.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_exception_reason = trim(p_reason), zoho_exception_by = coalesce(v_me, 'Admin'), zoho_exception_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and zoho_invoice_id is null;
  get diagnostics n = row_count;
  perform set_config('app.zoho_fn', '', true);
  if n = 0 then raise exception 'That invoice is not waiting for Zoho.' using errcode = 'no_data_found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (public.auth_tenant_id(), 'invoices', p_id, 'ZOHO_EXCEPTION', auth.uid(), public.auth_role(), jsonb_build_object('reason', trim(p_reason), 'by', v_me));
end $fn$;
revoke all on function public.allow_zoho_before_tax(uuid, text) from public, anon;
grant execute on function public.allow_zoho_before_tax(uuid, text) to authenticated;

-- Step 1 of a push, called by the Zoho edge function AS THE SIGNED-IN USER, so the rule runs under their identity.
-- It refuses anything the rule forbids and returns what the function needs. A retry after a timeout is told to
-- search Zoho for the ERP reference first.
create or replace function public.zoho_begin_push(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; lnk public.party_zoho_links%rowtype; v_lines jsonb;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can save a draft in Zoho.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.zoho_invoice_id is not null then raise exception 'This invoice is already in Zoho (%).', coalesce(inv.zoho_invoice_number, inv.zoho_invoice_id) using errcode = 'restrict_violation'; end if;
  if not (inv.doc_kind = 'Tax Invoice' and inv.type = 'AR' and inv.locked_at is not null) and inv.zoho_exception_at is null then
    raise exception 'Create the Tax Invoice first. An Admin can allow a Zoho draft before it, with a reason.' using errcode = 'restrict_violation';
  end if;
  select * into lnk from public.party_zoho_links where tenant_id = inv.tenant_id and party_id = inv.party_id;
  if not found then raise exception 'Link this customer to its Zoho contact first.' using errcode = 'restrict_violation'; end if;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.line_no), '[]'::jsonb) into v_lines from public.invoice_lines l where l.invoice_id = inv.id;
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_push_attempt = now(), zoho_push_attempts = zoho_push_attempts + 1 where id = inv.id;
  perform set_config('app.zoho_fn', '', true);
  return jsonb_build_object('invoice', to_jsonb(inv), 'lines', v_lines, 'zoho_contact_id', lnk.zoho_contact_id,
                            'search_first', inv.zoho_push_attempt is not null, 'exception', inv.zoho_exception_at is not null);
end $fn$;
revoke all on function public.zoho_begin_push(uuid) from public, anon;
grant execute on function public.zoho_begin_push(uuid) to authenticated;

-- Step 2, and the hourly status read: only the Zoho edge function (service role) may write the result.
create or replace function public.record_zoho_push(p_id uuid, p_zoho_id text, p_zoho_number text, p_status text, p_by text default null) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_invoice_id = p_zoho_id, zoho_invoice_number = p_zoho_number, zoho_status = coalesce(p_status, 'Draft'),
         zoho_pushed_at = now(), zoho_pushed_by = p_by, zoho_last_read_at = now(), status = 'Zoho synced', zoho_synced_at = now()
   where id = p_id and made_in_erp;
  perform set_config('app.zoho_fn', '', true);
end $fn$;
revoke all on function public.record_zoho_push(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.record_zoho_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  if p_status not in ('Draft', 'Sent', 'Paid', 'Overdue', 'Void') then raise exception 'Unknown Zoho status.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_status = p_status, zoho_last_read_at = now(),
         paid_at = case when p_status = 'Paid' and paid_at is null then now() else paid_at end,
         paid_method = case when p_status = 'Paid' and paid_at is null then 'Zoho' else paid_method end,
         paid_approved_by = case when p_status = 'Paid' and paid_at is null then 'Zoho' else paid_approved_by end,
         status = case when p_status = 'Paid' then 'Paid' when p_status = 'Void' then 'Cancelled' else status end
   where id = p_id and made_in_erp and zoho_invoice_id is not null;
  perform set_config('app.zoho_fn', '', true);
end $fn$;
revoke all on function public.record_zoho_status(uuid, text) from public, anon, authenticated;

------------------------------------------------------------ I. Release rule: paid in Zoho, Admin override with a reason
create table if not exists public.release_overrides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  booking_id uuid references public.bookings(id) on delete cascade,
  ff_shipment_id uuid references public.ff_shipments(id) on delete cascade,
  reason text not null,
  approved_by text not null,
  approved_at timestamptz not null default now()
);
alter table public.release_overrides enable row level security;
drop policy if exists "read release_overrides" on public.release_overrides;
create policy "read release_overrides" on public.release_overrides for select using (tenant_id = public.auth_tenant_id() and public.is_staff());
drop trigger if exists release_overrides_audit on public.release_overrides;
create trigger release_overrides_audit after insert or update or delete on public.release_overrides for each row execute function public.audit_row_change();

create or replace function public.override_release(p_booking uuid, p_ff uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can override the release rule.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if (p_booking is null) = (p_ff is null) then raise exception 'Give a booking or a shipment.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.release_overrides (tenant_id, booking_id, ff_shipment_id, reason, approved_by)
  values (public.auth_tenant_id(), p_booking, p_ff, trim(p_reason), coalesce(v_me, 'Admin'));
end $fn$;
revoke all on function public.override_release(uuid, uuid, text) from public, anon;
grant execute on function public.override_release(uuid, uuid, text) to authenticated;

-- The ERP-made Tax Invoices of a booking or shipment that are not yet paid (paid by hand, or Paid in Zoho).
create or replace function public.unpaid_release_invoices(p_booking uuid, p_ff uuid) returns table (id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text)
language sql stable security definer set search_path to 'public' as $$
  select i.id, i.erp_ref, i.zoho_invoice_number, i.grand_total, i.currency from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid' and not i.is_test
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff))
$$;
revoke all on function public.unpaid_release_invoices(uuid, uuid) from public, anon;
grant execute on function public.unpaid_release_invoices(uuid, uuid) to authenticated;

-- Blocked reason for any release of a booking or shipment (OBL, scan copy, surrender, Delivery Order, DO to the CHA).
create or replace function public.release_blocked_reason(p_booking uuid, p_ff uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $fn$
declare n integer;
begin
  if exists (select 1 from public.release_overrides o where o.tenant_id = public.auth_tenant_id()
              and ((p_booking is not null and o.booking_id = p_booking) or (p_ff is not null and o.ff_shipment_id = p_ff))) then
    return null;
  end if;
  select count(*) into n from public.unpaid_release_invoices(p_booking, p_ff);
  if n > 0 then return n || ' invoice(s) are not paid in Zoho yet. Documents and the Delivery Order are released after payment; only an Admin can override, with a reason.'; end if;
  return null;
end $fn$;
revoke all on function public.release_blocked_reason(uuid, uuid) from public, anon;
grant execute on function public.release_blocked_reason(uuid, uuid) to authenticated;

-- The existing freight gate now also answers to the new rule (ERP-made invoices), and to an Admin override.
create or replace function public.freight_invoice_paid(p_booking uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select case
    when exists (select 1 from public.invoices i where i.booking_id = p_booking and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') <> 'Cancelled')
      then public.release_blocked_reason(p_booking, null) is null
    else exists (select 1 from public.invoices i where i.booking_id = p_booking and coalesce(i.kind, 'freight_and_locals') = 'freight_and_locals' and i.paid_at is not null)
         or exists (select 1 from public.release_overrides o where o.booking_id = p_booking)
  end
$$;

------------------------------------------------------------ Document release (portal requests) answers to the same rule
create or replace function public.document_release_blocked_reason(p_request uuid)
returns text language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_req public.document_requests%rowtype; v_paid boolean; v_over boolean; v_rel text;
begin
  select * into v_req from public.document_requests where id = p_request;
  if not found then return 'That document request does not exist.'; end if;
  if v_req.status = 'Rejected' then return coalesce('This request was rejected: ' || v_req.reject_reason, 'This request was rejected.'); end if;
  if v_req.status in ('Submitted', 'Under review') then return 'This request has not been approved yet.'; end if;
  v_over := exists (select 1 from public.release_overrides o where o.booking_id = v_req.booking_id);
  select exists (select 1 from public.invoices i where i.document_request_id = v_req.id and i.paid_at is not null) into v_paid;
  if not v_paid and not v_over then return 'The invoice for this document has not been paid yet.'; end if;
  v_rel := public.release_blocked_reason(v_req.booking_id, null);
  if v_rel is not null then return v_rel; end if;
  if v_req.document_version_id is null and v_req.released_file_path is null then return 'The document has not been generated yet.'; end if;
  return null;
end $fn$;
