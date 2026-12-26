-- A second run stops here and changes nothing; 3602_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3602 and signature = '(done)') then raise exception '3602 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3602 · Local charges on the sales invoice: filled from the rates, and each line checked against the rate and against last time
--
-- * lc_for_invoice: the lines a LOCAL invoice of a booking should have: its real containers by type, its number of House BLs, the port where we bill (POL of
--   an export, POD of an import), the rate on the sailing or arrival date of the booking (today when it has none), the bill-to's own rate or the standard one.
--   What an earlier local invoice of the booking, or a line already on this one, has billed is taken off and said. A missing rate is said, never 0.
--   Nothing is written: the screen puts the lines in and the person saves as before.
-- * lc_check_lines / _lc_check: each local line against the agreed rate, and against what the same customer paid the last time (same charge, port,
--   direction, container type and currency; the latest tax invoice, not cancelled, credited in full, draft or test). Per unit, before GST, after discount;
--   under one rupee is no difference. It points out, it does not block. Selling prices only, never the buy.
-- * lc_rate_reasons: why a line is under the agreed rate. The approvers see it in the proforma check (invoice_check); kept in the history.
-- * merge_parties(survivor, duplicate): the own rates of a merged customer go to the one that stays.
-- * invoice_check: one more part at the end ("Local charges"); everything it said before stays word for word.
-- Undo: 3602_undo.sql

create table if not exists public.lc_rate_reasons (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  tenant_id  uuid not null references public.tenants(id),
  reason     text not null check (length(btrim(reason)) >= 5),
  by_user    uuid default auth.uid(),
  by_name    text,
  at         timestamptz not null default now()
);
alter table public.lc_rate_reasons enable row level security;
revoke all on public.lc_rate_reasons from public, anon, authenticated;
create or replace function public.tg_lc_reason_audit() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, old_data, new_data)
  values (coalesce(new.tenant_id, old.tenant_id), 'invoices', coalesce(new.invoice_id, old.invoice_id), 'UPDATE', auth.uid(), public.auth_role(),
          case when tg_op = 'INSERT' then '{}'::jsonb else jsonb_build_object('reason_under_agreed_rate', old.reason) end, case when tg_op = 'DELETE' then '{}'::jsonb else jsonb_build_object('reason_under_agreed_rate', new.reason) end);
  return coalesce(new, old);
end $$;
revoke all on function public.tg_lc_reason_audit() from public, anon, authenticated;
drop trigger if exists lc_rate_reasons_audit on public.lc_rate_reasons;
create trigger lc_rate_reasons_audit after insert or update or delete on public.lc_rate_reasons for each row execute function public.tg_lc_reason_audit();

/* who may ask: the same people who may save an invoice (save_invoice), plus the approvers */
create or replace function public._lc_may_bill() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public.auth_tenant_id();
begin
  if v is null or not public.ff_rules_tenant(v) or public.auth_role() in ('customer', 'agent')
     or not public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'rb.invoicing.use', 'rb.rates.prefill.use'], false) then
    raise exception 'Your role cannot prepare invoices.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;

/* what a booking says: our port, the day its rates count from, how many House BLs */
create or replace function public._lc_facts(p_ten uuid, p_ff uuid, p_booking uuid, out port_id uuid, out port_text text, out dir text, out day date, out day_kind text, out bls int, out ok boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; b public.bookings%rowtype; v_v public.vessel_voyages%rowtype; v_hbl text; z constant text := 'Asia/Kolkata';
begin
  ok := false;
  if p_ff is not null then
    select * into s from public.ff_shipments x where x.id = p_ff and x.tenant_id = p_ten; if not found then return; end if;
    dir := s.booking_type; v_hbl := s.hbl_no;
    if dir = 'Export' then port_text := coalesce(nullif(btrim(s.port_of_loading), ''), s.origin); port_id := public._lc_port_own(p_ten, coalesce(s.port_of_loading_id, s.origin_port_id), port_text); day := coalesce(s.dsr_on_board, (coalesce(s.pol_etd, s.etd) at time zone z)::date);
    else port_text := s.destination; port_id := public._lc_port_own(p_ten, s.destination_port_id, port_text); day := coalesce(s.dsr_actual_arrival, (coalesce(s.pod_eta, s.eta) at time zone z)::date); end if;
  elsif p_booking is not null then
    select * into b from public.bookings x where x.id = p_booking and x.tenant_id = p_ten; if not found then return; end if;
    select * into v_v from public.vessel_voyages x where x.id = b.voyage_id;
    dir := b.direction; v_hbl := b.hbl_no;
    if dir = 'Export' then port_text := b.pol; port_id := public._lc_port_own(p_ten, v_v.pol_port_id, b.pol); day := coalesce(b.shipped_on_board, v_v.pol_etd, v_v.etd, (b.etd at time zone z)::date);
    else port_text := b.pod; port_id := public._lc_port_own(p_ten, v_v.pod_port_id, b.pod); day := coalesce(b.arrival_date, v_v.pod_eta, v_v.eta, (b.eta at time zone z)::date); end if;
    select count(*) into bls from public.bls x where x.booking_id = b.id and x.role = 'House' and x.status <> 'Cancelled' and x.cancelled_at is null;
  else return; end if;
  if dir is null or dir not in ('Export', 'Import') then return; end if;
  bls := greatest(coalesce(bls, 0), (select count(*) from regexp_split_to_table(coalesce(v_hbl, ''), '[,;&\n]+') h where btrim(h) <> ''), 1);
  day_kind := case when day is null then 'today' when dir = 'Export' then 'sailing' else 'arrival' end;
  day := coalesce(day, (now() at time zone z)::date); ok := true;
end $$;

/* its containers by our container types: the containers typed on it, and the booked number for the rest */
create or replace function public._lc_boxes(p_ten uuid, p_ff uuid, p_booking uuid) returns table (type_id uuid, written text, n int) language sql stable security definer set search_path to 'public' as $$
  with raw as (
    select t.size_type w, t.n from public.rks_booking_box_types(p_ff) t where p_ff is not null and t.n > 0
    union all
    select x.w, x.n from (
      select bc.size_group w, count(*)::int n from public.booking_containers bc where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated') group by 1
      union all
      select coalesce(nullif(btrim(b.container_type), ''), 'Type not set'), greatest(coalesce(b.container_qty, 0), public.rks_lead_int(b.number_of_containers))
             - (select count(*)::int from public.booking_containers bc where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')) from public.bookings b where b.id = p_booking) x
     where p_ff is null and p_booking is not null and x.n > 0)
  select public._lc_type(p_ten, r.w), case when public._lc_type(p_ten, r.w) is null then min(r.w) end, sum(r.n)::int from raw r group by 1, case when public._lc_type(p_ten, r.w) is null then upper(r.w) end $$;

/* the unit of a line: a container type, or null; k = type, doc (per BL, per shipment), any (a plain count: then the booking's only type) */
create or replace function public._lc_line_type(p_ten uuid, p_uom text, p_only uuid, out type_id uuid, out k text) language plpgsql stable security definer set search_path to 'public' as $$
begin
  type_id := case when p_uom ~ '\d' then public._lc_type(p_ten, p_uom) end;
  if type_id is not null then k := 'type';
  elsif upper(coalesce(p_uom, '')) ~ '^(H?BL|B/L|SHIPMENT|SHPT|SHP|DOC|SET)S?$' then k := 'doc';
  else k := case when p_only is null then 'any' else 'type' end; type_id := p_only; end if;
end $$;

/* the lines of an invoice in one shape: [{item, tight, type, k, qty, amt (qty x rate), rate, cur, ex, no}] */
create or replace function public._lc_billed(p_ten uuid, p_ff uuid, p_booking uuid, p_not uuid, p_only uuid) returns table (item_id uuid, tight text, raw text, type_id uuid, k text, qty numeric, amt numeric, cur text, no text)
language sql stable security definer set search_path to 'public' as $$
  select l.item_id, public._lc_key(l.particulars), l.particulars, t.type_id, t.k, l.qty, l.qty * l.rate - coalesce(l.discount, 0) / nullif(l.ex_rate, 0), l.currency, coalesce(i.erp_ref, i.invoice_no)
    from public.invoices i join public.invoice_lines l on l.invoice_id = i.id cross join lateral public._lc_line_type(p_ten, l.uom, p_only) t
   where i.tenant_id = p_ten and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind in ('Proforma', 'Tax Invoice') and i.id is distinct from p_not
     and ((p_ff is not null and i.ff_shipment_id = p_ff) or (p_ff is null and p_booking is not null and i.booking_id = p_booking)) and l.particulars !~* '\m(OCEAN|SEA|AIR) ?FREIGHT\M'
     -- taken back in full by a credit note that is made (not a draft one): it has to be billed again
     and not (coalesce(i.total_inr, 0) > 1 and (select coalesce(sum(n.total_inr), 0) from public.invoices n where n.against_invoice_id = i.id and n.doc_kind = 'Credit Note' and n.locked_at is not null and n.deleted_at is null and n.cancelled_at is null) >= i.total_inr - 1) $$;

create or replace function public.lc_for_invoice(p_ff uuid, p_booking uuid, p_party uuid, p_date date default null, p_invoice uuid default null, p_have jsonb default '[]') returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_ten uuid := public._lc_may_bill(); f record; v_lines jsonb := '[]'; v_notes text[] := '{}'; r record; b record; h record; v_need int; v_left numeric; v_miss text; v_skip text[] := '{}';
  v_today date := (now() at time zone 'Asia/Kolkata')::date; v_boxes jsonb; v_total int; v_port text; v_only uuid; v_any boolean := false; v_cell record; v_billed jsonb; v_uom text;
begin
  select * into f from public._lc_facts(v_ten, p_ff, p_booking);
  if not coalesce(f.ok, false) then return jsonb_build_object('lines', v_lines, 'notes', to_jsonb(array['The booking does not say Import or Export, so no local charges are filled.'])); end if;
  if p_party is not null and not exists (select 1 from public.parties where id = p_party and tenant_id = v_ten) then raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;
  if f.port_id is null then
    return jsonb_build_object('lines', v_lines, 'dir', f.dir, 'notes', to_jsonb(array[case when nullif(btrim(f.port_text), '') is null then 'The booking has no ' || case f.dir when 'Export' then 'POL' else 'POD' end || ', so no local charges are filled.'
      else initcap(f.port_text) || ' is not in the sea port master, so no local charges are filled.' end])); end if;
  select p.name into v_port from public.sea_ports p where p.id = f.port_id;
  select coalesce(jsonb_agg(jsonb_build_object('type_id', x.type_id, 'type', coalesce(t.name, x.written), 'n', x.n) order by t.size_ft, t.name), '[]'), coalesce(sum(x.n), 0), case when count(*) = 1 then min(x.type_id::text)::uuid end
    into v_boxes, v_total, v_only from public._lc_boxes(v_ten, p_ff, p_booking) x left join public.container_types t on t.id = x.type_id;
  -- billed already: earlier invoices of this booking, and the lines already on this one ("here")
  select coalesce(jsonb_agg(jsonb_build_object('item', q.item_id, 'tight', q.tight, 'raw', q.raw, 'type', q.type_id, 'k', q.k, 'qty', q.qty, 'amt', q.amt, 'cur', q.cur, 'no', q.no)), '[]') into v_billed from (
    select * from public._lc_billed(v_ten, p_ff, p_booking, p_invoice, v_only)
    union all
    select nullif(z ->> 'item_id', '')::uuid, public._lc_key(z ->> 'name'), z ->> 'name', t.type_id, t.k, coalesce((z ->> 'qty')::numeric, 0), coalesce((z ->> 'qty')::numeric, 0) * coalesce((z ->> 'rate')::numeric, 0), z ->> 'currency', null
      from jsonb_array_elements(coalesce(p_have, '[]')) z cross join lateral public._lc_line_type(v_ten, z ->> 'uom', v_only) t) q;
  select string_agg(distinct z ->> 'no', ', ') into v_miss from jsonb_array_elements(v_billed) z where z ->> 'raw' ~* 'LOCAL CHARGES' and z ->> 'no' is not null;
  if v_miss is not null then
    v_notes := v_notes || format('%s already bills the local charges of this booking as one amount. Nothing is filled, so nothing is charged twice.', v_miss);
    return jsonb_build_object('lines', v_lines, 'notes', to_jsonb(v_notes), 'port', v_port, 'dir', f.dir, 'day', f.day, 'day_kind', f.day_kind, 'boxes', v_boxes, 'bls', f.bls);
  end if;
  for r in select x.charge_id, min(x.sort) s, min(x.name) nm, min(x.item_id::text)::uuid item, min(x.sac) sac, min(x.gst) gst, min(x.per) per from public._lc_resolve(v_ten, p_party, f.port_id, f.dir, null, f.day) x group by 1 order by 2, 3 loop
    v_any := true; v_miss := null;
    for b in select (z ->> 'type_id')::uuid type_id, z ->> 'type' type, (z ->> 'n')::int n from jsonb_array_elements(case when r.per = 'container' then v_boxes else jsonb_build_array(jsonb_build_object('type_id', null, 'type', upper(r.per), 'n', case r.per when 'bl' then f.bls else 1 end)) end) z loop
      if r.per = 'container' and b.type_id is null then continue; end if;
      select * into v_cell from public._lc_resolve(v_ten, p_party, f.port_id, f.dir, b.type_id, f.day) x where x.charge_id = r.charge_id and x.type_id is not distinct from b.type_id limit 1;
      if not found then v_miss := concat_ws(', ', v_miss, b.type); continue; end if;
      if v_cell.amount = 0 then v_skip := v_skip || r.nm; continue; end if;
      v_need := b.n;
      -- what is billed for this charge and container type: by count, or by money when it was billed as one amount
      select coalesce(sum((z ->> 'qty')::numeric), 0) q, coalesce(sum((z ->> 'amt')::numeric) filter (where z ->> 'cur' = v_cell.currency), 0) a, string_agg(distinct z ->> 'no', ', ') no, bool_or(z ->> 'no' is null) here into h
        from jsonb_array_elements(v_billed) z where ((r.item is not null and z ->> 'item' = r.item::text) or z ->> 'tight' = public._lc_key(r.nm)) and (r.per <> 'container' or z ->> 'k' <> 'type' or z ->> 'type' = b.type_id::text);
      v_left := greatest(v_need - h.q, 0);
      if v_left > 0 and h.a >= v_need * v_cell.amount - 1 then v_left := 0; end if;
      -- one line at much more than one unit's rate may be the whole amount (4 boxes as "1 x 35,200"): nothing is added on a guess
      if v_left > 0 and h.q > 0 and h.a / h.q >= v_cell.amount * 1.5 then
        v_notes := v_notes || format('%s%s is on %s for %s%s each, more than the rate of one. It may cover the whole booking, so nothing is added. Please check.', r.nm, case when r.per = 'container' then ' ' || b.type else '' end,
          coalesce(h.no, 'this invoice'), case when v_cell.currency = 'INR' then '' else v_cell.currency || ' ' end, public._inr_text(round(h.a / h.q, 2)));
        continue; end if;
      v_uom := case r.per when 'container' then b.type when 'bl' then 'BL' else 'SHPT' end;
      if h.q > 0 and h.no is not null then
        v_notes := v_notes || case when v_left = 0 then format('%s%s is already on %s, so it is not filled again.', r.nm, case when r.per = 'container' then ' ' || b.type else '' end, h.no)
          else format('%s%s: %s of %s already on %s. Only the other %s filled.', r.nm, case when r.per = 'container' then ' ' || b.type else '' end, trim(to_char(least(h.q, v_need), 'FM999990.##'), '.'), v_need, h.no, trim(to_char(v_left, 'FM999990.##'), '.') || case when v_left = 1 then ' is' else ' are' end) end; end if;
      if v_left > 0 then
        v_lines := v_lines || jsonb_build_object('charge_id', r.charge_id, 'item_id', r.item, 'name', r.nm, 'sac', r.sac, 'gst', r.gst, 'qty', v_left, 'uom', v_uom, 'currency', v_cell.currency, 'rate', v_cell.amount, 'own', v_cell.own,
          'ex_rate', case when v_cell.currency = 'INR' then 1 else coalesce(public.fx_rate_on(v_cell.currency, coalesce(p_date, v_today)), 0) end);
        if v_cell.currency <> 'INR' and public.fx_rate_on(v_cell.currency, coalesce(p_date, v_today)) is null then v_notes := v_notes || format('No %s rate in the ERP for this day. Type the exchange rate on %s.', v_cell.currency, r.nm); end if;
      end if;
    end loop;
    if v_miss is not null then v_notes := v_notes || format('%s: no rate for %s at %s. Not filled.', r.nm, v_miss, v_port); end if;
  end loop;
  if not v_any then v_notes := v_notes || format('No local charge set for %s, %s yet. Type the charges by hand.', v_port, lower(f.dir));
  else
    if v_total = 0 then v_notes := v_notes || 'The booking has no containers yet, so charges per container are not filled.'::text; end if;
    for b in select z ->> 'type' type, (z ->> 'n')::int n from jsonb_array_elements(v_boxes) z where z ->> 'type_id' is null loop
      v_notes := v_notes || case when b.type = 'Type not set' then format('%s container%s on the booking %s no type, so %s charges are not filled.', b.n, case when b.n = 1 then '' else 's' end, case when b.n = 1 then 'has' else 'have' end, case when b.n = 1 then 'its' else 'their' end)
        else format('%s container%s written as %s, which is not in the container type list. Charges for %s are not filled.', b.n, case when b.n = 1 then ' is' else 's are' end, b.type, case when b.n = 1 then 'it' else 'them' end) end; end loop;
    if cardinality(v_skip) > 0 then v_notes := v_notes || format('Agreed as free for this customer: %s.', (select string_agg(distinct x, ', ') from unnest(v_skip) x)); end if;
    select string_agg(z ->> 'name', ', ') into v_miss from (select distinct on (z ->> 'name') z from jsonb_array_elements(v_lines) z where z ->> 'item_id' is null) q(z);
    if v_miss is not null then v_notes := v_notes || format('Not linked to an Invoice item yet: %s.', v_miss); end if;
  end if;
  return jsonb_build_object('lines', v_lines, 'notes', to_jsonb(v_notes), 'port', v_port, 'dir', f.dir, 'day', f.day, 'day_kind', f.day_kind, 'boxes', v_boxes, 'bls', f.bls);
end $$;

/* p_lines: [{i, item_id, name, uom, qty, rate (after discount), currency, ex}] -> {rows: [{i, agreed, own, diff, last, last_no, last_on, last_diff, none}], differ, less, compared} */
create or replace function public._lc_check(p_ten uuid, p_ff uuid, p_booking uuid, p_party uuid, p_invoice uuid, p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare f record; f2 record; l record; c record; x record; t record; t2 record; v_only uuid; v_set boolean; v_rows jsonb := '[]'; v_row jsonb; v_d numeric; v_n int := 0; v_sum numeric := 0; v_under boolean := false; v_cmp int := 0; v_made timestamptz; v_port text; v_curonly uuid; v_lock timestamptz; v_seen jsonb; v_names text[]; v_doc boolean;
begin
  select * into f from public._lc_facts(p_ten, p_ff, p_booking);
  if not coalesce(f.ok, false) or f.port_id is null then return jsonb_build_object('rows', v_rows, 'differ', 0, 'less', 0, 'compared', 0, 'under', false); end if;
  select p.name into v_port from public.sea_ports p where p.id = f.port_id;
  select case when count(*) = 1 then min(b.type_id::text)::uuid end into v_only from public._lc_boxes(p_ten, p_ff, p_booking) b;
  -- an invoice made before the company had any local charge is not measured against them
  select i.locked_at into v_lock from public.invoices i where i.id = p_invoice; -- a finished invoice is compared with the ones before it
  select coalesce((select i.created_at from public.invoices i where i.id = p_invoice), clock_timestamp()) into v_made;
  v_set := exists (select 1 from public.lc_rates r where r.tenant_id = p_ten and r.created_at <= v_made);
  -- how this customer's charges were ever written, each with its key: worked out once, so a customer with thousands of invoices stays fast
  select coalesce(jsonb_object_agg(q.w, public._lc_key(q.w)), '{}') into v_seen from (select distinct m.particulars w from public.invoices i join public.invoice_lines m on m.invoice_id = i.id
    where i.tenant_id = p_ten and i.party_id = p_party and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null) q;
  for l in select (z ->> 'i')::int i, public._lc_item(p_ten, nullif(z ->> 'item_id', '')::uuid, z ->> 'name') item, z ->> 'name' nm, z ->> 'uom' uom, coalesce((z ->> 'qty')::numeric, 0) qty, coalesce((z ->> 'rate')::numeric, 0) rate,
                  coalesce(nullif(z ->> 'currency', ''), 'INR') cur, greatest(coalesce(nullif(z ->> 'ex', '')::numeric, 1), 0) ex
             from jsonb_array_elements(coalesce(p_lines, '[]')) z
            where nullif(btrim(z ->> 'name'), '') is not null and z ->> 'name' !~* '\m(OCEAN|SEA|AIR) ?FREIGHT\M|DETENTION|DEMURRAGE' and coalesce(z ->> 'uom', '') !~* '^(DAY|HOUR|SHIFT)' and coalesce((z ->> 'rate')::numeric, 0) > 0 loop
    select * into t from public._lc_line_type(p_ten, l.uom, v_only);
    v_row := jsonb_build_object('i', l.i); if l.cur <> 'INR' and l.ex <= 0 then l.ex := coalesce(public.fx_rate_on(l.cur), 1); end if;
    v_doc := t.k = 'doc' or l.nm ~* '\mH?B/?L\M'; -- a charge per BL or per shipment is the same whatever the containers
    if v_set and l.nm !~* 'LOCAL CHARGES' then
      select count(*) n, count(*) filter (where q.per <> 'container' or q.type_id = t.type_id) hit into x from public._lc_resolve(p_ten, p_party, f.port_id, f.dir, null, f.day) q where (l.item is not null and q.item_id = l.item) or public._lc_key(q.name) = public._lc_key(l.nm);
      if x.n = 0 then v_row := v_row || jsonb_build_object('none', 'No local charge set for this port');
      elsif x.hit = 0 then
        if t.type_id is not null then v_row := v_row || jsonb_build_object('none', 'No local charge set for ' || (select ct.name from public.container_types ct where ct.id = t.type_id) || ' at this port'); end if;
      else
        select q.* into c from public._lc_resolve(p_ten, p_party, f.port_id, f.dir, null, f.day) q where ((l.item is not null and q.item_id = l.item) or public._lc_key(q.name) = public._lc_key(l.nm)) and (q.per <> 'container' or q.type_id = t.type_id)
         order by q.currency = l.cur desc limit 1;
        v_doc := v_doc or c.per <> 'container';
        if c.currency = l.cur then
          v_cmp := v_cmp + 1; v_d := l.rate - c.amount; v_row := v_row || jsonb_build_object('agreed', c.amount, 'own', c.own);
          if abs(v_d) * l.ex >= 1 then v_row := v_row || jsonb_build_object('diff', v_d); v_n := v_n + 1; v_sum := v_sum + v_d * l.qty * l.ex; v_under := v_under or v_d < 0; end if;
        end if;
      end if;
    end if;
    -- the last tax invoice of this customer with the same charge, container type and currency; when that one was for another port or direction, nothing is said
    select coalesce(array_agg(w.key), '{}') into v_names from jsonb_each_text(v_seen) w where w.value = public._lc_key(l.nm);
    for x in select i.id, i.ff_shipment_id ff, i.booking_id bk, coalesce(i.erp_ref, i.invoice_no) no, i.invoice_date d, m.uom, m.rate - coalesce(m.discount, 0) / nullif(m.qty * coalesce(nullif(m.ex_rate, 0), 1), 0) rate
               from public.invoices i join public.invoice_lines m on m.invoice_id = i.id
              where i.tenant_id = p_ten and i.party_id = p_party and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and not coalesce(i.is_test, false)
                and i.id is distinct from p_invoice and (v_lock is null or i.created_at < v_made) and m.currency = l.cur and m.rate > 0 and ((l.item is not null and m.item_id = l.item) or m.particulars = any (v_names))
                and not exists (select 1 from public.ff_shipments s where s.id = i.ff_shipment_id and s.is_test) and not exists (select 1 from public.bookings s where s.id = i.booking_id and s.is_test)
                and (i.ff_shipment_id is not null or i.booking_id is not null)
              order by i.invoice_date desc, i.created_at desc, m.line_no limit 40 loop
      select case when count(*) = 1 then min(b.type_id::text)::uuid end into v_curonly from public._lc_boxes(p_ten, x.ff, x.bk) b;
      select * into t2 from public._lc_line_type(p_ten, x.uom, v_curonly);
      continue when not v_doc and (t.k = 'any' or t2.k = 'any' or (t.k = 'type' and t2.k = 'type' and t.type_id is distinct from t2.type_id));
      continue when (select coalesce(sum(n.total_inr), 0) from public.invoices n where n.against_invoice_id = x.id and n.doc_kind = 'Credit Note' and n.deleted_at is null and n.cancelled_at is null) >= (select o.total_inr - 1 from public.invoices o where o.id = x.id);
      select * into f2 from public._lc_facts(p_ten, x.ff, x.bk);
      if f2.port_id = f.port_id and f2.dir = f.dir and abs(l.rate - x.rate) * l.ex >= 1 then v_row := v_row || jsonb_build_object('last', round(x.rate, 2), 'last_no', x.no, 'last_on', x.d, 'last_diff', round(l.rate - x.rate, 2)); end if;
      exit;
    end loop;
    if v_row <> jsonb_build_object('i', l.i) then v_rows := v_rows || v_row; end if;
  end loop;
  return jsonb_build_object('rows', v_rows, 'differ', v_n, 'less', round(-v_sum, 2), 'compared', v_cmp, 'under', v_under, 'port', v_port, 'dir', f.dir);
end $$;

create or replace function public.lc_check_lines(p_ff uuid, p_booking uuid, p_party uuid, p_invoice uuid, p_lines jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_may_bill();
begin
  if p_party is null or not exists (select 1 from public.parties where id = p_party and tenant_id = v_ten) then return jsonb_build_object('rows', '[]'::jsonb, 'differ', 0, 'less', 0, 'compared', 0, 'under', false); end if;
  if p_invoice is not null and not exists (select 1 from public.invoices where id = p_invoice and tenant_id = v_ten) then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) > 200 then raise exception 'Too many lines.' using errcode = 'restrict_violation'; end if;
  return public._lc_check(v_ten, p_ff, p_booking, p_party, p_invoice, p_lines)
    || jsonb_build_object('reason', (select r.reason from public.lc_rate_reasons r where r.invoice_id = p_invoice and r.tenant_id = v_ten));
end $$;

create or replace function public.lc_reason_set(p_invoice uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_may_bill(); i public.invoices%rowtype;
begin
  select * into i from public.invoices where id = p_invoice and tenant_id = v_ten and deleted_at is null for update;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if i.locked_at is not null then raise exception 'This invoice is created and locked.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.rks_invoice_approvals a where a.invoice_id = p_invoice and a.status in ('Waiting', 'Approved') and a.finalised_at is null) then
    if (select r.reason from public.lc_rate_reasons r where r.invoice_id = p_invoice) is not distinct from nullif(left(btrim(p_reason), 500), '') then return; end if;
    raise exception 'This proforma is with the approvers. Press Take back first, then change the reason.' using errcode = 'restrict_violation'; end if;
  if nullif(btrim(p_reason), '') is null then delete from public.lc_rate_reasons where invoice_id = p_invoice; return; end if;
  if length(btrim(p_reason)) < 5 then raise exception 'Write the reason in a few words.' using errcode = 'restrict_violation'; end if;
  insert into public.lc_rate_reasons (invoice_id, tenant_id, reason, by_name) values (p_invoice, v_ten, left(btrim(p_reason), 500), (select name from public.profiles where id = auth.uid()))
    on conflict (invoice_id) do update set reason = excluded.reason, by_user = auth.uid(), by_name = excluded.by_name, at = now() where lc_rate_reasons.reason is distinct from excluded.reason;
end $$;

/* the same check in words, for the approvers */
create or replace function public._lc_check_texts(p_invoice uuid, out faults jsonb, out ok boolean) language plpgsql stable security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v jsonb; r record; v_why text;
begin
  faults := '[]'; ok := false;
  select * into i from public.invoices where id = p_invoice;
  if i.type is distinct from 'AR' or i.doc_kind not in ('Proforma', 'Tax Invoice') or i.party_id is null or (i.ff_shipment_id is null and i.booking_id is null) or not public.ff_rules_tenant(i.tenant_id) then return; end if;
  select public._lc_check(i.tenant_id, i.ff_shipment_id, i.booking_id, i.party_id, i.id, jsonb_agg(jsonb_build_object('i', l.line_no, 'item_id', l.item_id, 'name', l.particulars, 'uom', l.uom, 'qty', l.qty,
           'rate', l.rate * case when coalesce(l.amount, 0) > 0 then 1 - coalesce(l.discount, 0) / l.amount else 1 end, 'currency', l.currency, 'ex', case when l.currency = 'INR' then 1 else l.ex_rate end) order by l.line_no)) into v
    from public.invoice_lines l where l.invoice_id = i.id;
  if v is null then return; end if;
  select x.reason || case when x.by_name is not null then ' (' || x.by_name || ')' else '' end into v_why from public.lc_rate_reasons x where x.invoice_id = i.id;
  ok := (v ->> 'compared')::int > 0 and (v ->> 'differ')::int = 0;
  for r in select l.particulars || case when l.uom ~ '\d' then ' ' || l.uom else '' end nm, case when l.currency = 'INR' then '' else l.currency || ' ' end cur, round(l.rate * case when coalesce(l.amount, 0) > 0 then 1 - coalesce(l.discount, 0) / l.amount else 1 end, 2) rate, z
             from jsonb_array_elements(v -> 'rows') z join public.invoice_lines l on l.invoice_id = i.id and l.line_no = (z ->> 'i')::int order by l.line_no loop
    if r.z ? 'diff' then faults := faults || jsonb_build_object('level', 'check', 'topic', 'Local charges', 'text', format('%s: %s than %s: %s%s, agreed %s%s.%s', r.nm, case when (r.z ->> 'diff')::numeric < 0 then 'less' else 'more' end,
        case when (r.z ->> 'own')::boolean then 'this customer''s local charges' else 'the standard local charges' end, r.cur, public._inr_text(r.rate), r.cur, public._inr_text((r.z ->> 'agreed')::numeric), case when (r.z ->> 'diff')::numeric < 0 then case when v_why is null then ' No reason is written.' else ' Reason: ' || v_why end else '' end)); end if;
    if r.z ? 'last' then faults := faults || jsonb_build_object('level', 'check', 'topic', 'Local charges', 'text', format('%s: last time this customer paid %s: %s%s on %s, %s.', r.nm, case when (r.z ->> 'last_diff')::numeric > 0 then 'less' else 'more' end,
        r.cur, public._inr_text((r.z ->> 'last')::numeric), r.z ->> 'last_no', to_char((r.z ->> 'last_on')::date, 'DD/MM/YYYY'))); end if;
    if r.z ? 'none' then faults := faults || jsonb_build_object('level', 'check', 'topic', 'Local charges', 'text', format('%s: %s.', r.nm, lower(left(r.z ->> 'none', 1)) || substr(r.z ->> 'none', 2))); end if;
  end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3602, 'public.invoice_check(uuid)', pg_get_functiondef('public.invoice_check(uuid)'::regprocedure)) on conflict do nothing;
do $x$
declare d text := pg_get_functiondef('public.invoice_check(uuid)'::regprocedure); a constant text := $a$  return jsonb_build_object('faults', (select coalesce(jsonb_agg(z order by$a$;
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '3602: invoice_check is not as expected'; end if;
  execute replace(d, a, $b$  /* 10. 3602: local charges against the agreed rates and against last time */
  select t.faults, t.ok into v_pool, v_sell from public._lc_check_texts(i.id) t;
  v_f := v_f || coalesce(v_pool, '[]'); if v_sell then v_ok := v_ok || 'Local charges'::text; end if;
$b$ || a);
end $x$;

/* the older of the two merge functions names its tables one by one: a merged customer's own rates go along (the other one follows the foreign keys) */
insert into public._functions_before (migration, signature, body) values (3602, 'public.merge_parties(uuid,uuid)', pg_get_functiondef('public.merge_parties(uuid,uuid)'::regprocedure)) on conflict do nothing;
do $x$
declare d text := pg_get_functiondef('public.merge_parties(uuid,uuid)'::regprocedure); a constant text := '  update public.party_documents set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id;';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '3602: merge_parties is not as expected'; end if;
  execute replace(d, a, a || E'\n  update public.lc_rates set party_id = p_survivor where party_id = p_duplicate and tenant_id = s.tenant_id; -- 3602');
end $x$;

do $$ declare f text; begin
  foreach f in array array['_lc_may_bill()', '_lc_facts(uuid,uuid,uuid)', '_lc_boxes(uuid,uuid,uuid)', '_lc_line_type(uuid,text,uuid)', '_lc_billed(uuid,uuid,uuid,uuid,uuid)', '_lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', '_lc_check_texts(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['lc_for_invoice(uuid,uuid,uuid,date,uuid,jsonb)', 'lc_check_lines(uuid,uuid,uuid,uuid,jsonb)', 'lc_reason_set(uuid,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3602, '(done)', 'select 1');
