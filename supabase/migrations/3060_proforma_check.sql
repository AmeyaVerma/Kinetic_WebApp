/* Siddharth, 24 Dec: "When someone presses send, the ERP compares the proforma with the booking: customer and GSTIN, container count, sell rate, exchange rate, GST, BL number, and any line charge not billed on.
   Mistakes show before Capt. sir sees it. Let me and Seema ma'am and Capt. sir see the faults when we receive it for approval too."
   Reads only: it never changes, blocks or approves anything. The buy is not read at all. The sell rate is named only to Admins and to the staff member who holds the sell tick; the line's charges only to those who may open purchase invoices. */

create or replace function public._gstin_ok(p text) returns boolean language plpgsql immutable set search_path to 'public' as $$
declare a text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; s int := 0; v int;
begin
  if p is null or p !~ '^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$' then return false; end if;
  for n in 1..14 loop v := (strpos(a, substr(p, n, 1)) - 1) * (case when n % 2 = 0 then 2 else 1 end); s := s + v / 36 + v % 36; end loop;
  return substr(a, (36 - s % 36) % 36 + 1, 1) = substr(p, 15, 1);
end $$;

/* The words that name a charge: "HOUSE B/L FEES", "HB/L MANIFEST FEES" and "HBL MANIFESTATION FEE" are all HBL. */
create or replace function public._charge_words(p text) returns text[] language sql immutable set search_path to 'public' as $$
  select coalesce(array_agg(distinct w), '{}') from regexp_split_to_table(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(upper(coalesce(p, '')), 'HOUSE (B/?L|BILL OF LADING)|HB/L|H\.B/?L', 'HBL', 'g'), '\mB/L\M', 'BL', 'g'), '\m(O|D)?THC\M', 'TERMINAL HANDLING', 'g'), 'DOCUMENTATION|\mD/?O\M', 'DELIVERY ORDER', 'g'), 'SEAFREIGHT', 'SEA FREIGHT', 'g'), '[^A-Z0-9]+') w
   where length(w) > 1 and w not in ('CHARGE', 'CHARGES', 'FEE', 'FEES', 'COST', 'COSTS', 'IMPORT', 'EXPORT', 'PORT', 'AT', 'OF', 'AND', 'THE', 'FOR', 'ON', 'TO', 'LINE', 'ADMIN', 'DESTINATION', 'ORIGIN', 'MANIFEST', 'MANIFESTATION')
$$;
create or replace function public._charge_same(a text[], b text[]) returns boolean language sql immutable set search_path to 'public' as $$
  select cardinality(a) > 0 and cardinality(b) > 0 and (select count(*) from unnest(a) x where x = any (b)) * 2 > least(cardinality(a), cardinality(b))
$$;

create or replace function public.invoice_check(p_invoice uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  i public.invoices%rowtype; s public.ff_shipments%rowtype; b public.bookings%rowtype; p public.parties%rowtype; q public.parties%rowtype; r record;
  v_f jsonb := '[]'; v_ok text[] := '{}'; v_no text[] := '{}'; v_n int; v_cust text; v_pid uuid; v_mbl text; v_hbl text; v_ref text; v_seller text; v_exp text; v_t text; v_t2 text; v_k int; v_sell boolean; v_x numeric; v_list text; v_pool jsonb;
  c_fr constant text := '\m(OCEAN|SEA|AIR) ?FREIGHT\M';
begin
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public._rks_appr_may_see(i.tenant_id) or public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use'], false)) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;

  if i.ff_shipment_id is not null then
    select * into s from public.ff_shipments where id = i.ff_shipment_id; v_ref := s.ref; v_cust := s.customer_name; v_pid := s.booking_party_id; v_mbl := nullif(trim(s.mbl_no), ''); v_hbl := nullif(trim(s.hbl_no), '');
    if coalesce(s.mode, 'Sea FCL') = 'Sea FCL' then select nullif(count(*), 0) into v_n from public.ff_containers where ff_shipment_id = s.id; v_n := coalesce(v_n, nullif(substring(s.number_of_containers from '\d+'), '')::int); end if;
  elsif i.booking_id is not null then
    select * into b from public.bookings where id = i.booking_id; v_ref := b.booking_ref; v_cust := b.booking_party_name; v_pid := b.booking_party_id; v_mbl := nullif(trim(b.mbl_no), ''); v_hbl := nullif(trim(b.hbl_no), '');
    select coalesce(nullif(count(*), 0)::int, nullif(substring(b.container_qty::text from '\d+'), '')::int) into v_n from public.containers where booking_id = b.id;
  end if;

  /* 1. customer */
  select * into p from public.parties where id = i.party_id; select * into q from public.parties where id = v_pid;
  if v_ref is null then v_no := v_no || 'Booking details: this invoice has no booking'::text;
  elsif v_pid is not null and v_pid = i.party_id or public._bl_tight(v_cust) = public._bl_tight(i.party_name) then v_ok := v_ok || 'Customer'::text;
  elsif v_cust is null then v_no := v_no || 'Customer: none on the booking'::text;
  elsif length(coalesce(q.gstin, '')) = 15 and substr(q.gstin, 3, 10) = substr(coalesce(i.party_gstin, ''), 3, 10) then
    v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Customer', 'text', format('Billed to %s; the booking is for %s. Same PAN, another GSTIN. Check it is the right branch.', i.party_name, v_cust));
  else v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Customer', 'text', format('Billed to %s, but the booking is for %s.', coalesce(i.party_name, 'nobody'), v_cust)); end if;

  /* 2. GSTIN and state */
  v_t := upper(nullif(trim(i.party_gstin), '')); v_t2 := upper(nullif(trim(p.gstin), '')); v_k := jsonb_array_length(v_f);
  if v_t is null and v_t2 is not null then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'GSTIN', 'text', format('No GSTIN on the proforma. %s has %s.', i.party_name, v_t2));
  elsif v_t is null then v_no := v_no || 'GSTIN: the customer has none'::text;
  else
    if not public._gstin_ok(v_t) then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'GSTIN', 'text', format('%s is not a valid GSTIN. Check it for a typing mistake.', v_t)); end if;
    if v_t2 is not null and v_t2 <> v_t then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'GSTIN', 'text', format('The proforma has %s; the customer''s record has %s.', v_t, v_t2)); end if;
    if i.party_state_code is not null and i.party_state_code <> left(v_t, 2) then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'GSTIN', 'text', format('The GSTIN is of state %s, but the customer''s state is set as %s.', left(v_t, 2), i.party_state_code)); end if;
  end if;
  if v_t is not null and jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'GSTIN'::text; end if;

  /* 3. containers */
  v_k := jsonb_array_length(v_f);
  if v_ref is not null and coalesce(v_n, 0) > 0 then
    select sum(l.qty) into v_x from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr and coalesce(l.uom, '') !~* 'KG|CBM|DAY|MT';
    if v_x is not null and v_x <> v_n then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Containers', 'text', format('Ocean freight is for %s container%s; the booking has %s.', trim(to_char(v_x, 'FM999990.##'), '.'), case when v_x = 1 then '' else 's' end, v_n)); end if;
    for r in select l.particulars, l.qty from public.invoice_lines l where l.invoice_id = i.id and l.particulars !~* c_fr and coalesce(l.uom, '') !~* 'KG|CBM|DAY|MT|SHIFT|HOUR'
              and (l.qty > v_n or (array['TERMINAL', 'HANDLING'] <@ public._charge_words(l.particulars) and l.qty <> v_n)) loop
      v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Containers', 'text', format('%s is for %s; the booking has %s container%s.', r.particulars, trim(to_char(r.qty, 'FM999990.##'), '.'), v_n, case when v_n = 1 then '' else 's' end)); end loop;
    if jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'Container count'::text; end if;
  elsif v_ref is not null then v_no := v_no || 'Container count: none on the booking'::text; end if;

  /* 4. sell rate of the ocean freight */
  if i.ff_shipment_id is not null and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr) then
    v_sell := public.is_admin() or public.holds_staff(auth.uid(), i.tenant_id, 'rb.invoicing.freight_sell.view');
    select string_agg(distinct coalesce(a.currency, 'USD') || ' ' || trim(to_char(a.sell_rate, 'FM999,999,990.##'), '.'), ' or ') into v_list from public.ff_agent_rates a where a.ff_shipment_id = i.ff_shipment_id and a.sell_rate > 0;
    if v_list is null then v_no := v_no || 'Sell rate: none entered on the booking'::text;
    else
      v_k := jsonb_array_length(v_f);
      for r in select l.currency cur, l.rate from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr
                and not exists (select 1 from public.ff_agent_rates a where a.ff_shipment_id = i.ff_shipment_id and a.sell_rate > 0 and coalesce(a.currency, 'USD') = coalesce(l.currency, 'INR') and abs(a.sell_rate - l.rate) < 0.01) loop
        v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Sell rate', 'text', case when v_sell then format('Ocean freight is %s %s per container; the sell rate on the booking is %s.', r.cur, trim(to_char(r.rate, 'FM999,999,990.##'), '.'), v_list) else 'The ocean freight rate is not the one set on the booking. Ask an Admin.' end); end loop;
      if jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'Sell rate'::text; end if;
    end if;
  end if;

  /* 5. exchange rate: never below the ERP's rate for that day; the usual margin over it is fine */
  if coalesce(i.currency, 'INR') = 'INR' and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and coalesce(l.currency, 'INR') <> 'INR') then
    v_k := jsonb_array_length(v_f);
    for r in select l.currency cur, min(l.ex_rate) lo, max(l.ex_rate) hi, (select f.rate_inr from public.fx_rates f where f.tenant_id = i.tenant_id and f.currency = l.currency and f.rate_date <= coalesce(i.invoice_date, current_date) order by f.rate_date desc limit 1) base,
                    (select f.rate_date from public.fx_rates f where f.tenant_id = i.tenant_id and f.currency = l.currency and f.rate_date <= coalesce(i.invoice_date, current_date) order by f.rate_date desc limit 1) d
               from public.invoice_lines l where l.invoice_id = i.id and coalesce(l.currency, 'INR') <> 'INR' group by l.currency loop
      if r.lo is distinct from r.hi then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Exchange rate', 'text', format('%s is changed at different rates on this proforma: %s and %s.', r.cur, r.lo, r.hi)); end if;
      if r.base is null or r.d < coalesce(i.invoice_date, current_date) - 7 then v_no := v_no || format('Exchange rate: no %s rate in the ERP for that week', r.cur);
      elsif r.lo < r.base - 0.005 then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Exchange rate', 'text', format('%s at %s is below the ERP''s rate of %s (%s).', r.cur, r.lo, r.base, to_char(r.d, 'DD Mon')));
      elsif r.hi > r.base * 1.05 then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Exchange rate', 'text', format('%s at %s is %s%% above the ERP''s rate of %s (%s).', r.cur, r.hi, round((r.hi / r.base - 1) * 100, 1), r.base, to_char(r.d, 'DD Mon'))); end if;
    end loop;
    if jsonb_array_length(v_f) = v_k and not exists (select 1 from unnest(v_no) z where z like 'Exchange rate%') then v_ok := v_ok || 'Exchange rate'::text; end if;
  end if;

  /* 6. GST */
  if i.tax_treatment in ('IGST', 'CGST_SGST') then
    v_k := jsonb_array_length(v_f);
    select state_code into v_seller from public.company_settings where tenant_id = i.tenant_id; v_exp := coalesce(i.place_of_supply_code, i.party_state_code, left(v_t, 2));
    if v_seller is not null and v_exp is not null and (v_exp = v_seller) <> (i.tax_treatment = 'CGST_SGST') then
      v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'GST', 'text', format('GST is %s, but the customer''s state %s our own, so it should be %s.', case i.tax_treatment when 'IGST' then 'IGST' else 'CGST + SGST' end, case when v_exp = v_seller then 'is' else 'is not' end, case when v_exp = v_seller then 'CGST + SGST' else 'IGST' end)); end if;
    for r in select l.gst_rate g, string_agg(l.particulars, ', ' order by l.line_no) t from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr and l.gst_rate is distinct from 5 group by 1 loop
      v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'GST', 'text', format('%s has %s%% GST; ocean freight is 5%%.', r.t, coalesce(r.g, 0)::float)); end loop;
    for r in select l.gst_rate g, string_agg(l.particulars, ', ' order by l.line_no) t from public.invoice_lines l where l.invoice_id = i.id and l.particulars !~* c_fr and coalesce(l.gst_rate, 0) <> 18 and l.particulars !~* 'REIMBURS|CUSTOMS? DUTY' group by 1 loop
      v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'GST', 'text', case when coalesce(r.g, 0) = 0 then format('No GST on %s.', r.t) else format('%s%% GST on %s; other charges are usually 18%%.', r.g::float, r.t) end); end loop;
    select string_agg(l.particulars, ', ' order by l.line_no) into v_list from public.invoice_lines l where l.invoice_id = i.id and nullif(trim(l.sac_code), '') is null;
    if v_list is not null then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'GST', 'text', format('No SAC code on %s.', v_list)); end if;
    if jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'GST'::text; end if;
  end if;

  /* 7. BL number: on the booking, not another booking's in the text, and the same as on its purchase invoices */
  if v_ref is not null then
    v_k := jsonb_array_length(v_f);
    if v_mbl is null and v_hbl is null then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'BL number', 'text', 'The booking has no HBL or MBL number.'); end if;
    select concat_ws(' ', i.notes, i.remarks, i.terms, string_agg(concat_ws(' ', l.particulars, l.narration), ' ')) into v_t2 from public.invoice_lines l where l.invoice_id = i.id;
    for r in select distinct f.ref, z.no from public.ff_shipments f cross join lateral (values (f.mbl_no), (f.hbl_no)) z(no) where f.tenant_id = i.tenant_id and f.deleted_at is null and f.id is distinct from i.ff_shipment_id and length(public._bl_tight(z.no)) >= 8
               and public._bl_tight(z.no) is distinct from public._bl_tight(v_mbl) and public._bl_tight(z.no) is distinct from public._bl_tight(v_hbl) and strpos(public._bl_tight(v_t2), public._bl_tight(z.no)) > 0 limit 3 loop
      v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'BL number', 'text', format('BL %s is written on the proforma, but it is booking %s.', r.no, r.ref)); end loop;
    for r in select d.inv_read ->> 'bl' bl, coalesce(d.vendor_invoice_no, d.file_name) no from public.sales_purchase_docs d join public.sales_purchase_links k on k.doc_id = d.id and k.invoice_id = i.id
              where d.removed_at is null and length(public._bl_tight(d.inv_read ->> 'bl')) >= 6 and (v_mbl is not null or v_hbl is not null) and public._bl_tight(d.inv_read ->> 'bl') is distinct from public._bl_tight(v_mbl) and public._bl_tight(d.inv_read ->> 'bl') is distinct from public._bl_tight(v_hbl) loop
      v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'BL number', 'text', format('Purchase invoice %s is for BL %s; this booking is %s.', r.no, r.bl, concat_ws(' / ', v_mbl, v_hbl))); end loop;
    if jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'BL number'::text; end if;
  end if;

  /* 8. what the line charged and we do not bill on: this proforma's purchase invoices, else the booking's that are on no sales invoice yet */
  if v_ref is not null then
    if not public._purchase_doc_may_open() then v_no := v_no || 'Line charges: you cannot open purchase invoices'::text;
    else
      select coalesce(jsonb_agg(jsonb_build_object('w', to_jsonb(public._charge_words(l.particulars)), 'inr', l.inr_amount)), '[]') into v_pool from public.invoice_lines l join public.invoices x on x.id = l.invoice_id
       where x.tenant_id = i.tenant_id and x.type = 'AR' and x.deleted_at is null and x.cancelled_at is null and coalesce(x.status, '') not in ('Cancelled', 'Void') and x.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note')
         and (x.ff_shipment_id = i.ff_shipment_id or x.booking_id = i.booking_id);
      v_k := jsonb_array_length(v_f); v_x := 0;
      for r in with d as (select d.* from public.sales_purchase_docs d where d.tenant_id = i.tenant_id and d.removed_at is null and (d.ff_shipment_id = i.ff_shipment_id or d.booking_id = i.booking_id)),
                    mine as (select d.* from d where exists (select 1 from public.sales_purchase_links k where k.doc_id = d.id and k.invoice_id = i.id)),
                    used as (select * from mine union all select d.* from d where not exists (select 1 from mine) and not exists (select 1 from public.sales_purchase_links k join public.invoices y on y.id = k.invoice_id and y.deleted_at is null where k.doc_id = d.id)),
                    c as (select h ->> 'name' n, sum((h ->> 'inr')::numeric) inr from used cross join lateral jsonb_array_elements(case jsonb_typeof(used.inv_read -> 'charges') when 'array' then used.inv_read -> 'charges' else '[]' end) h where h ->> 'name' !~* '(OCEAN|SEA|BASIC) ?FREIGHT' group by 1)
               select c.n, c.inr, m.billed, m.hits, exists (select 1 from jsonb_array_elements(v_pool) o where abs((o ->> 'inr')::numeric - c.inr) <= 1) same_amt from c
               cross join lateral (select sum((o ->> 'inr')::numeric) billed, count(*) hits from jsonb_array_elements(v_pool) o where public._charge_same(public._charge_words(c.n), array(select jsonb_array_elements_text(o -> 'w')))) m where c.inr > 0 order by c.inr desc loop
        v_x := v_x + 1;
        if r.hits = 0 and not r.same_amt then v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Not billed on', 'text', format('The line charged %s, ₹%s. It is on no sales invoice of this booking.', r.n, public._inr_text(r.inr)));
        elsif r.hits > 0 and r.billed < r.inr - 1 then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Not billed on', 'text', format('%s: the line charged ₹%s, we bill ₹%s.', r.n, public._inr_text(r.inr), public._inr_text(r.billed))); end if;
      end loop;
      if v_x = 0 then v_no := v_no || 'Line charges: no line invoice with this proforma'::text; elsif jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'Line charges'::text; end if;
    end if;
  end if;
  return jsonb_build_object('faults', (select coalesce(jsonb_agg(z order by (z ->> 'level') = 'fix' desc, o), '[]') from jsonb_array_elements(v_f) with ordinality e(z, o)), 'ok', to_jsonb(v_ok), 'skipped', to_jsonb(v_no));
end $$;

/* 1296663.5 as 12,96,663.50 */
create or replace function public._inr_text(p numeric) returns text language sql immutable set search_path to 'public' as $$
  select case when length(w) > 3 then regexp_replace(left(w, length(w) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g') || ',' || right(w, 3) else w end || case when f = '00' then '' else '.' || f end
    from (select split_part(to_char(abs(p), 'FM999999999990.00'), '.', 1) w, split_part(to_char(abs(p), 'FM999999999990.00'), '.', 2) f) z
$$;

revoke execute on function public._gstin_ok(text), public._charge_words(text), public._charge_same(text[], text[]), public._inr_text(numeric) from public, anon;
revoke execute on function public.invoice_check(uuid) from public, anon;
grant execute on function public.invoice_check(uuid) to authenticated;
