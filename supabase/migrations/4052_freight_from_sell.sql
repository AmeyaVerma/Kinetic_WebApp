-- 4052 (Siddharth, 29 Dec 2026: "a booking's sell is its ocean freight, it should be taken from the sell for a ocean freight invoice and couldnt be changed, for both companies"):
-- on a proforma for a booking the ocean freight is the booking's sell: containers, currency and rate, no discount. Refused when it is saved and when it is sent for approval.
-- RKS and Kinetic. Freight: the sell per container type (ff_agent_rates). Kinetic NVOCC: the Ocean Freight sell lines of the booking, per container; there a freight invoice may be for one customer's containers.
-- Invoices approved or made already are not touched, nor are credit and debit notes. Whoever may prepare invoices gets the sell of the booking for it, never the buy (before: Sudarshan's tick only).
-- After 4050. Undo: 4052_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4052) then raise exception '4052 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4050) then raise exception 'Run 4050 first. Nothing was changed.'; end if;
end $g$;

create function public._is_ocean_line(p text) returns boolean language sql immutable set search_path to 'public' as $f$
  select coalesce(p, '') ~* '\m(OCEAN|SEA|AIR) ?FREIGHT\M' or btrim(coalesce(p, '')) ~* '^((20|40|45)\w* +)?FREIGHT( CHARGES?)?$' $f$;

-- {"lines": [{"type", "qty", "upto", "currency", "rate"}], "missing": why there is none}. "upto": fewer containers may be billed (a customer's part of an NVOCC booking).
create function public._freight_sell(p_ff uuid, p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_l jsonb; v_n int; v_no text; v_rows int;
begin
  if p_ff is not null then
    with r as (select a.container_type t, public._box_key(a.container_type) k, coalesce(a.currency, 'USD') cur, a.sell_rate, a.saved_qty from public.ff_agent_rates a where a.ff_shipment_id = p_ff and a.sell_rate > 0),
    b as (select public._box_key(x.size_type) k, sum(x.n)::int n, min(x.size_type) t from public.rks_booking_box_types(p_ff) x where x.n > 0 group by 1),
    -- one rate and no container of that type written on the booking: the rate is for all of them
    one as (select (select count(*) from r) = 1 and not exists (select 1 from r join b on b.k = r.k) v),
    m as (select r.*, case when one.v then coalesce((select sum(b.n)::int from b), nullif(r.saved_qty, 0), 1) else (select b.n from b where b.k = r.k) end n from r cross join one)
    select (select jsonb_agg(jsonb_build_object('type', m.t, 'qty', m.n, 'upto', false, 'currency', m.cur, 'rate', m.sell_rate) order by m.t) from m where m.n > 0),
           (select string_agg(b.t, ', ' order by b.t) from b cross join one where not one.v and b.k not in (select r.k from r)) into v_l, v_no;
    if exists (select 1 from public.ff_agent_rates a where a.ff_shipment_id = p_ff and a.sell_rate > 0) and v_no is not null then
      return jsonb_build_object('lines', '[]'::jsonb, 'missing', format('The sell for %s is not entered on this booking. An Admin enters it on the Rates card first.', v_no));
    end if;
  elsif p_booking is not null then
    select greatest(coalesce(nullif(cardinality(public._nv_box_nos(b.id)), 0), nullif(substring(b.container_qty::text from '\d+'), '')::int, 1), 1) into v_n from public.bookings b where b.id = p_booking;
    select count(*) into v_rows from public.booking_charges c where c.booking_id = p_booking and c.type = 'sell' and c.amount > 0 and public._is_ocean_line(c.charge_name);
    -- the amount there is for the whole booking: per container where that comes out even, else as one amount
    select jsonb_agg(case when v_rows = 1 and round(c.amount / v_n, 2) * v_n = c.amount then jsonb_build_object('type', null, 'qty', v_n, 'upto', v_n > 1, 'currency', coalesce(c.currency, 'USD'), 'rate', round(c.amount / v_n, 2))
                                 else jsonb_build_object('type', null, 'qty', 1, 'upto', false, 'currency', coalesce(c.currency, 'USD'), 'rate', c.amount) end order by c.charge_name, c.id) into v_l
      from public.booking_charges c where c.booking_id = p_booking and c.type = 'sell' and c.amount > 0 and public._is_ocean_line(c.charge_name);
  end if;
  return jsonb_build_object('lines', coalesce(v_l, '[]'::jsonb), 'missing', case when v_l is null then 'The sell is not entered on this booking. An Admin enters it on the Rates card first; the ocean freight is taken from there.' end);
end $f$;

create function public._freight_sell_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from public.tenants t where t.id = p_tenant and t.company_kind in ('rks', 'kinetic')) $f$;

create function public.booking_freight_sell(p_ff uuid default null, p_booking uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._freight_sell_on(v_t) then return null; end if;
  if not public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'rb.invoicing.use'], false) then return null; end if;
  if not (exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) or p_ff is null and exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t)) then return null; end if;
  return public._freight_sell(p_ff, p_booking);
end $f$;

create function public._freight_sell_check(p_invoice uuid) returns void language plpgsql stable security definer set search_path to 'public' as $f$
declare i public.invoices%rowtype; v_s jsonb; v_want text; v_has text; v_say text;
begin
  select * into i from public.invoices where id = p_invoice;
  if i.type <> 'AR' or i.doc_kind <> 'Proforma' or coalesce(i.ff_shipment_id, i.booking_id) is null or not public._freight_sell_on(i.tenant_id) then return; end if;
  if i.bill_type is distinct from 'freight' and not exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and public._is_ocean_line(l.particulars)) then return; end if;
  v_s := public._freight_sell(i.ff_shipment_id, i.booking_id);
  if v_s ->> 'missing' is not null then raise exception '%', v_s ->> 'missing' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and public._is_ocean_line(l.particulars) and coalesce(l.discount, 0) <> 0) then
    raise exception 'The ocean freight is the sell on the booking, so it takes no discount. An Admin changes the sell on the Rates card.' using errcode = 'restrict_violation';
  end if;
  -- the same lines, whatever their order; where part of the containers may be billed, any whole number up to all of them
  select string_agg(format('%s %s %s', x ->> 'currency', (x ->> 'rate')::numeric::numeric(14,2), case when (x ->> 'upto')::boolean then 'part' else (x ->> 'qty')::numeric::numeric(14,3)::text end), '|' order by x ->> 'currency', (x ->> 'rate')::numeric, (x ->> 'qty')::numeric),
         string_agg(format('%s x %s %s', x ->> 'qty', x ->> 'currency', trim(trailing '.' from to_char((x ->> 'rate')::numeric, 'FM999,999,990.##'))), ' and ' order by x ->> 'currency', (x ->> 'rate')::numeric, (x ->> 'qty')::numeric)
    into v_want, v_say from jsonb_array_elements(v_s -> 'lines') x;
  select string_agg(format('%s %s %s', l.currency, l.rate::numeric(14,2), case when (v_s #>> '{lines,0,upto}')::boolean and l.qty = trunc(l.qty) and l.qty between 1 and (v_s #>> '{lines,0,qty}')::numeric then 'part' else l.qty::numeric(14,3)::text end), '|' order by l.currency, l.rate, l.qty)
    into v_has from public.invoice_lines l where l.invoice_id = i.id and public._is_ocean_line(l.particulars);
  if v_has is distinct from v_want then
    raise exception 'The ocean freight is the sell on the booking: %. It cannot be changed on the invoice. Open the invoice again to take it over; an Admin changes the sell on the Rates card.', v_say using errcode = 'restrict_violation';
  end if;
end $f$;

revoke all on function public._is_ocean_line(text), public._freight_sell(uuid, uuid), public._freight_sell_on(uuid), public._freight_sell_check(uuid), public.booking_freight_sell(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_freight_sell(uuid, uuid) to authenticated;

do $x$ declare r record; d text; begin
  for r in select * from (values
    ('public.save_invoice(jsonb)', $a$  return v_id;
end $a$, $b$  perform public._freight_sell_check(v_id); -- 4052
  return v_id;
end $b$),
    ('public.rks_invoice_approval_send(uuid,text,text)', $a$  v_fp := public._rks_appr_fingerprint(i.id);$a$, $b$  if v_kind = 'Proforma' then perform public._freight_sell_check(i.id); end if; -- 4052
  v_fp := public._rks_appr_fingerprint(i.id);$b$)) v(s, a, b)
  loop
    d := pg_get_functiondef(r.s::regprocedure);
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4052: % has changed.', r.s; end if;
    insert into public._functions_before (migration, signature, body) values (4052, r.s, d);
    execute replace(d, r.a, r.b);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4052, '(done)', 'select 1');
notify pgrst, 'reload schema';
