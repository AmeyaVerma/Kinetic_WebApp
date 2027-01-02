-- 4096 (kr/174, January change 11). RKS and Kinetic, freight forwarding.
-- For a customer on the list lc_from_past, a Local invoice starts with the charge items and rates last invoiced to them for the same line, POL and final destination
-- (ICD Tumb has on-carriage, Nhava Sheva has toll), not with the standard local charges. Accounts change them before approval. With no such invoice nothing is filled, and the page says so.
-- "Last invoiced" = the full local Tax Invoice of a booking: of several on one booking the one with the most charges; one of fewer than three charges is an additional one and is never copied.
-- The freight certificate's charge keeps its own rule (4064, 4094). On the list at the start: the one customer siddharth named, at RKS and at Kinetic.
-- After 4095. Undo: 4096_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4096) then raise exception '4096 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4095) then raise exception 'Run 4095 first. Nothing was changed.'; end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4096, '(done)', 'select 1');
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4096: % has changed. Nothing was changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4096, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

create table public.lc_from_past (
  tenant_id uuid not null references public.tenants(id) on delete cascade, party_id uuid not null references public.parties(id) on delete cascade,
  added_at timestamptz not null default now(), primary key (tenant_id, party_id));
revoke all on public.lc_from_past from public, anon, authenticated;
alter table public.lc_from_past enable row level security;
insert into public.lc_from_past (tenant_id, party_id) select p.tenant_id, p.id from public.parties p
  where p.id in ('3a50ed25-951d-4c85-b3e6-6458e7178552', 'ccb89f15-4433-417b-b603-852c797d69d7');

-- a port as written, for comparing: "Jawaharlal Nehru (Nhava Sheva)" is Nhava Sheva
create function public._lc_place(p text) returns text language sql immutable set search_path = '' as $f$
  select case when p ~* 'nhava' then 'NHAVASHEVA' else nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]+', '', 'g')), '') end $f$;

-- the customer's full local Tax Invoices, one per booking, newest first; same = same line, POL and final destination as the booking asked for
create function public._lc_past(p_ten uuid, p_ff uuid, p_party uuid, p_not uuid, p_before timestamptz default null)
returns table (id uuid, no text, day date, ff uuid, ref text, line text, pol text, dest text, same boolean, taxable numeric) language sql stable security definer set search_path = '' as $f$
  with me as (select f.booking_type bt, f.line_id, upper(btrim(f.line_name)) ln, public._lc_place(coalesce(nullif(btrim(f.port_of_loading), ''), f.origin)) pol, public._lc_place(coalesce(nullif(btrim(f.fpod), ''), f.destination)) dest
                from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_ten),
  one as (select distinct on (i.ff_shipment_id) i.id, coalesce(i.erp_ref, i.invoice_no) no, i.invoice_date, i.created_at, i.ff_shipment_id, i.total_inr, x.taxable
      from public.invoices i cross join lateral (select count(*) n, sum(coalesce(nullif(l.inr_amount, 0), l.taxable_amount + l.non_taxable_amount)) taxable from public.invoice_lines l where l.invoice_id = i.id) x
     where i.tenant_id = p_ten and i.party_id = p_party and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.ff_shipment_id is not null and i.ff_shipment_id is distinct from p_ff and i.id is distinct from p_not
       and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and not coalesce(i.is_test, false) and (p_before is null or i.created_at < p_before)
       and i.bill_type is distinct from 'additional_local' and public._invoice_bill_type(i.id) = 'local' and x.n >= 3
       and not (coalesce(i.total_inr, 0) > 1 and (select coalesce(sum(n.total_inr), 0) from public.invoices n where n.against_invoice_id = i.id and n.doc_kind = 'Credit Note' and n.locked_at is not null and n.deleted_at is null and n.cancelled_at is null) >= i.total_inr - 1)
     order by i.ff_shipment_id, x.n desc, i.invoice_date, i.created_at)
  select o.id, o.no, o.invoice_date, f.id, f.ref, f.line_name, coalesce(nullif(btrim(f.port_of_loading), ''), f.origin), coalesce(nullif(btrim(f.fpod), ''), f.destination),
         coalesce(f.booking_type = me.bt and (f.line_id = me.line_id or upper(btrim(f.line_name)) = me.ln) and public._lc_place(coalesce(nullif(btrim(f.port_of_loading), ''), f.origin)) = me.pol
           and public._lc_place(coalesce(nullif(btrim(f.fpod), ''), f.destination)) = me.dest, false), round(o.taxable, 2)
    from one o join public.ff_shipments f on f.id = o.ff_shipment_id and not coalesce(f.is_test, false) left join me on true
   order by o.invoice_date desc, o.no desc, o.created_at desc $f$;

create function public._lc_past_on(p_ten uuid, p_ff uuid, p_party uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select p_ff is not null and exists (select 1 from public.lc_from_past x where x.tenant_id = p_ten and x.party_id = p_party) $f$;

-- the item of the list for a charge as it was written on an older invoice ("DO FEES", "HB/L MANIFEST FEES"): only an item of the list can be saved (4046)
create function public._lc_past_item(p_ten uuid, p_item uuid, p_name text, p_sac text) returns uuid language sql stable security definer set search_path = '' as $f$
  with k as (select public._lc_key(replace(regexp_replace(regexp_replace(regexp_replace(upper(p_name), '^D/?O\M', 'DELIVERY ORDER'), '^WASHING\M', 'CONTAINER WASHING'), 'INSPECTION (&|AND) SURVEY', 'INSPECTION'), '&', ' AND ')) k)
  select coalesce(public._lc_item(p_ten, p_item, p_name), (select i.id from public.invoice_items i, k where i.tenant_id = p_ten and i.active and public._lc_key(replace(i.name, '&', ' AND ')) = k.k order by i.sac_hsn is not distinct from p_sac desc, length(i.name), i.name limit 1)) $f$;

-- what lc_for_invoice answers for such a customer: the same shape, and "past" = the invoice it came from (null: there is none)
create function public._lc_past_fill(p_ten uuid, p_ff uuid, p_party uuid, p_date date, p_invoice uuid, p_have jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare x record; l record; v_lines jsonb := '[]'; v_notes text[] := '{}'; v_boxes jsonb; v_then jsonb; v_n int; v_was int; v_types text; v_types_was text; v_bls int; v_need jsonb; v_no text; v_each boolean; v_qty numeric; v_on text[] := '{}'; v_ask text[] := '{}';
  v_day date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date); v_fx numeric; v_item uuid; v_name text; v_lost text[] := '{}';
begin
  select jsonb_build_object('line', nullif(btrim(f.line_name), ''), 'pol', coalesce(nullif(btrim(f.port_of_loading), ''), nullif(btrim(f.origin), '')), 'dest', coalesce(nullif(btrim(f.fpod), ''), nullif(btrim(f.destination), ''))) into v_need
    from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_ten;
  if v_need is null then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('type', coalesce(t.name, b.written), 'n', b.n) order by t.size_ft, t.name), '[]'), coalesce(sum(b.n), 0), string_agg(distinct coalesce(t.name, b.written), ', ') into v_boxes, v_n, v_types
    from public._lc_boxes(p_ten, p_ff, null) b left join public.container_types t on t.id = b.type_id;
  select greatest(coalesce(q.bls, 1), 1) into v_bls from public._lc_facts(p_ten, p_ff, null) q;
  select * into x from public._lc_past(p_ten, p_ff, p_party, p_invoice) q where q.same limit 1;
  if x.id is null then return jsonb_build_object('lines', v_lines, 'notes', to_jsonb(v_notes), 'past', null, 'need', v_need, 'boxes', v_boxes, 'bls', v_bls); end if;
  select coalesce(sum(b.n), 0), string_agg(distinct coalesce(t.name, b.written), ', ') into v_was, v_types_was from public._lc_boxes(p_ten, x.ff, null) b left join public.container_types t on t.id = b.type_id;
  for l in select m.*, public._lc_key(m.particulars) k from public.invoice_lines m where m.invoice_id = x.id and not public._is_cert_line(m.particulars) and m.rate > 0
             and m.particulars !~* '\m(OCEAN|SEA|AIR) ?FREIGHT\M|DETENTION|DEMURRAGE' and coalesce(m.uom, '') !~* '^(DAY|HOUR|SHIFT)' order by m.line_no loop
    v_item := public._lc_past_item(p_ten, l.item_id, l.particulars, l.sac_code);
    -- the wording last invoiced stays when that line had its item, or is the item's own name; an older wording takes the name of the list
    select case when l.item_id = i.id or public._lc_item(p_ten, null, l.particulars) = i.id then l.particulars else i.name end into v_name from public.invoice_items i where i.id = v_item;
    v_name := coalesce(v_name, l.particulars);
    continue when exists (select 1 from jsonb_array_elements(coalesce(p_have, '[]')) z where public._lc_key(z ->> 'name') in (l.k, public._lc_key(v_name)) or v_item is not null and z ->> 'item_id' = v_item::text);
    select min(b.no) into v_no from public._lc_billed(p_ten, p_ff, null, p_invoice, null) b where b.tight in (l.k, public._lc_key(v_name)) or v_item is not null and b.item_id = v_item;
    if v_no is not null then v_on := v_on || format('%s is already on %s, so it is not filled again.', v_name, v_no); continue; end if;
    -- per container when it was ever billed to this customer for more than one; once per booking when it stood as 1 on a booking of several containers
    v_each := l.qty > 1 or exists (select 1 from public._lc_past(p_ten, p_ff, p_party, p_invoice) q join public.invoice_lines m on m.invoice_id = q.id where m.qty > 1 and public._lc_key(m.particulars) = l.k);
    if not v_each and v_was <= 1 and v_n > 1 and not exists (select 1 from public._lc_past(p_ten, p_ff, p_party, p_invoice) q join public.invoice_lines m on m.invoice_id = q.id where public._lc_key(m.particulars) = l.k and m.qty = 1
         and (select sum(b.n) from public._lc_boxes(p_ten, q.ff, null) b) > 1) then v_ask := v_ask || v_name; end if;
    v_qty := case when v_each then v_n when l.particulars ~* '\mH ?B/?L\M' then v_bls else 1 end;
    continue when v_qty = 0;
    if v_item is null then v_lost := v_lost || v_name; end if;
    v_fx := case when l.currency = 'INR' then 1 else coalesce(public.fx_rate_on(l.currency, v_day), 0) end;
    if v_fx = 0 then v_notes := v_notes || format('No %s rate in the ERP for this day. Type the exchange rate on %s.', l.currency, v_name); end if;
    v_lines := v_lines || jsonb_build_object('item_id', v_item, 'name', v_name, 'sac', coalesce(l.sac_code, (select i.sac_hsn from public.invoice_items i where i.id = v_item)), 'gst', l.gst_rate, 'qty', v_qty, 'uom', coalesce(l.uom, 'NOS'), 'currency', l.currency, 'ex_rate', v_fx,
      'rate', round(l.rate - coalesce(l.discount, 0) / nullif(l.qty * coalesce(nullif(l.ex_rate, 0), 1), 0), 2), 'own', true);
  end loop;
  if v_n = 0 then v_notes := v_notes || 'The booking has no containers yet, so charges per container are not filled.'::text;
  elsif v_types is distinct from v_types_was then v_notes := v_notes || format('%s was for %s, this booking has %s. Check the rates per container.', x.no, coalesce(v_types_was, 'containers without a type'), v_types); end if;
  if cardinality(v_ask) > 0 then v_notes := v_notes || format('%s was for one container. Check whether these are per container: %s.', x.no, array_to_string(v_ask, ', ')); end if;
  if cardinality(v_lost) > 0 then v_notes := v_notes || format('Not in the Invoice items list, choose the item on the line: %s.', array_to_string(v_lost, ', ')); end if;
  return jsonb_build_object('lines', v_lines, 'notes', to_jsonb(v_notes || v_on), 'past', jsonb_build_object('id', x.id, 'no', x.no, 'on', x.day, 'ref', x.ref), 'need', v_need, 'boxes', v_boxes, 'bls', v_bls);
end $f$;

-- the list under the lines: null for every other customer
create function public.lc_past_invoices(p_ff uuid, p_party uuid, p_invoice uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare v_t uuid := public._lc_may_bill();
begin
  if not public._lc_past_on(v_t, p_ff, p_party) or not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t) then return null; end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by q.same desc, q.day desc, q.no desc), '[]') from (select p.*, (select string_agg(b.n || ' x ' || coalesce(t.name, b.written), ', ' order by t.name) from public._lc_boxes(v_t, p.ff, null) b left join public.container_types t on t.id = b.type_id) boxes
    from public._lc_past(v_t, p_ff, p_party, p_invoice) p) q);
end $f$;
revoke all on function public._lc_place(text), public._lc_past(uuid, uuid, uuid, uuid, timestamptz), public._lc_past_on(uuid, uuid, uuid), public._lc_past_item(uuid, uuid, text, text), public._lc_past_fill(uuid, uuid, uuid, date, uuid, jsonb), public.lc_past_invoices(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.lc_past_invoices(uuid, uuid, uuid) to authenticated;

select pg_temp.swap('public.lc_for_invoice(uuid,uuid,uuid,date,uuid,jsonb)', $a$  select * into f from public._lc_facts(v_ten, p_ff, p_booking);
$a$, $b$  if public._lc_past_on(v_ten, p_ff, p_party) then return public._lc_past_fill(v_ten, p_ff, p_party, p_date, p_invoice, p_have); end if; -- 4096
  select * into f from public._lc_facts(v_ten, p_ff, p_booking);
$b$);
-- such a customer's agreed rate is what was last invoiced for the same line, POL and final destination: measured against that invoice, not against the standard charges of the port or another line's invoice
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', $a$v_agent uuid := public._lc_agent(p_ten, p_ff, p_booking);
begin$a$, $b$v_agent uuid := public._lc_agent(p_ten, p_ff, p_booking); v_past uuid;
begin$b$);
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', $a$  v_set := exists (select 1 from public.lc_rates r where r.tenant_id = p_ten and r.created_at <= v_made);
$a$, $b$  v_set := exists (select 1 from public.lc_rates r where r.tenant_id = p_ten and r.created_at <= v_made);
  if public._lc_past_on(p_ten, p_ff, p_party) then select q.id into v_past from public._lc_past(p_ten, p_ff, p_party, p_invoice, case when v_lock is not null then v_made end) q where q.same limit 1; v_set := v_set and v_past is null; end if; -- 4096
$b$);
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', $a$and i.id is distinct from p_invoice and (v_lock is null or i.created_at < v_made)$a$, $b$and i.id is distinct from p_invoice and (v_past is null or i.id = v_past) and (v_lock is null or i.created_at < v_made)$b$);
notify pgrst, 'reload schema';
