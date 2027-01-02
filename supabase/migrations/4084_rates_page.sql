-- 4084 (kr/159, January changes 7, 15, 17, 33): the Rates page of RKS and Kinetic. One read of every booking's rates, one save for the missing ones, and the figures an Admin types
-- (target margin now; margin floor and targets use the same table later). Admins only, refused here and not only on the screen.
set local lock_timeout = '5s';
do $$ begin if exists (select 1 from public._functions_before where migration = 4084) then raise exception '4084 has already been run'; end if; end $$;

create table public.admin_figures (
  tenant_id uuid not null references public.tenants(id), key text not null check (key in ('target_margin', 'margin_floor', 'target_teu', 'target_profit', 'target_customer_teu')), scope text not null default '',
  value numeric not null check (value >= 0), set_by uuid, set_by_name text, set_at timestamptz not null default now(), primary key (tenant_id, key, scope));
alter table public.admin_figures enable row level security;
revoke all on public.admin_figures from public, anon, authenticated;
comment on table public.admin_figures is 'Figures an Admin types: target margin and margin floor in USD per TEU, targets by period (scope). Read and written through functions only.';

create function public._rates_admin() returns uuid language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or public._portal_fenced() or not public._rks_pay_rules(v_t) or not coalesce(public.is_company_admin(v_t), false) then raise exception 'Rates are for Admins.' using errcode = 'insufficient_privilege'; end if;
  return v_t;
end $f$;

create function public.admin_figures_read() returns table (key text, scope text, value numeric, set_by_name text, set_at timestamptz) language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin();
begin return query select a.key, a.scope, a.value, a.set_by_name, a.set_at from public.admin_figures a where a.tenant_id = v_t order by 1, 2; end $f$;

create function public.admin_figure_save(p_key text, p_scope text, p_value numeric) returns void language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin();
begin
  if p_value < 0 then raise exception 'The figure cannot be less than zero.' using errcode = 'check_violation'; end if;
  if p_value is null then delete from public.admin_figures a where a.tenant_id = v_t and a.key = p_key and a.scope = coalesce(p_scope, ''); return; end if;
  insert into public.admin_figures (tenant_id, key, scope, value, set_by, set_by_name) values (v_t, p_key, coalesce(p_scope, ''), round(p_value, 2), auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()))
  on conflict (tenant_id, key, scope) do update set value = excluded.value, set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = clock_timestamp();
end $f$;

-- container types of an NVOCC booking with their count, written as the slot cost writes them ("20GP"; as slotBoxCounts in klSlotRules.ts)
create function public._nv_boxes(p_booking uuid) returns table (box_type text, n integer) language sql stable security definer set search_path = '' as $f$
  with t as (select coalesce(nullif(btrim(e ->> 'containerType'), ''), b.container_type) v, 1 n from public.bookings b cross join lateral jsonb_array_elements(case jsonb_typeof(b.container_details) when 'array' then b.container_details else '[]' end) e
               where b.id = p_booking and btrim(concat(e ->> 'containerType', e ->> 'containerNo')) <> ''),
  a as (select * from t union all select b.container_type, coalesce(nullif(substring(b.container_qty::text from '\d+'), '')::int, 0) from public.bookings b where b.id = p_booking and not exists (select 1 from t)),
  c as (select upper(regexp_replace(a.v, '\s+', '', 'g')) v, a.n from a where btrim(coalesce(a.v, '')) <> '')
  select coalesce(substring(c.v from '^(20|40|45)') || case when x.k in ('', 'HD', 'DV', 'DC', 'ST') then 'GP' when x.k in ('REF', 'RH', 'RE') then 'RF' else x.k end, c.v), sum(c.n)::int
    from c cross join lateral (select regexp_replace(regexp_replace(c.v, '^(20|40|45)', ''), '''|FT|FEET', '', 'g') k) x group by 1 $f$;

-- one row for each container type of each booking that is not cancelled; rates are per container, teu is the size of one container
create function public._rates_rows(p_t uuid, p_booking uuid default null) returns table (id uuid, nv boolean, ref text, cid text, customer text, pol text, pod text, fpod text, line text, agent text, aid text, typ text, etd date, made date, closed date,
  box text, n integer, teu numeric, cur text, sell numeric, inc numeric, buy numeric, buy_cur text, rebate numeric, ver text) language sql stable security definer set search_path = 'public' as $f$
  select s.id, false, s.ref, s.booking_party_id::text, coalesce(nullif(btrim(y.display_name), ''), nullif(btrim(s.customer_name), ''), ''), coalesce(nullif(btrim(s.port_of_loading), ''), nullif(btrim(s.origin), ''), ''), coalesce(btrim(s.destination), ''), coalesce(btrim(s.fpod), ''),
         nullif(btrim(s.line_name), ''), coalesce(a.name, nullif(btrim(s.agent_name), ''), nullif(btrim(s.origin_agent_name), '')), s.agent_ref::text, s.booking_type, coalesce(s.pol_etd::date, s.etd::date), (s.created_at at time zone 'Asia/Kolkata')::date, (s.closed_at at time zone 'Asia/Kolkata')::date,
         t.b, t.n, nullif(public.ops_teu_factor(t.b), 0), coalesce(r.currency, 'USD'), nullif(r.sell_rate, 0), nullif(r.incentive_rate, 0), nullif(r.buy_rate, 0), coalesce(r.currency, 'USD'), nullif(r.rebate_rate, 0),
         coalesce((select max(v.updated_at)::text from public.ff_agent_rates v where v.ff_shipment_id = s.id), '')
    from public.ff_shipments s left join public.parties y on y.id = s.booking_party_id left join public.agents a on a.id = s.agent_ref
    cross join lateral (select coalesce(q.size_type, w.container_type) b, coalesce(q.n, 0) n from (select * from public.rks_booking_box_types(s.id) z where z.n > 0) q full join (select g.container_type from public.ff_agent_rates g where g.ff_shipment_id = s.id and (g.sell_rate > 0 or g.buy_rate > 0)) w on w.container_type = q.size_type) t
    left join public.ff_agent_rates r on r.ff_shipment_id = s.id and r.container_type = t.b
   where s.tenant_id = p_t and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' and s.booking_type in ('Import', 'Export') and (p_booking is null or s.id = p_booking)
  union all
  select b.id, true, b.booking_ref, b.booking_party_id, coalesce(nullif(btrim(y.display_name), ''), nullif(btrim(b.booking_party_name), ''), ''), coalesce(btrim(b.pol), ''), coalesce(btrim(b.pod), ''), coalesce(btrim(b.final_place_of_discharge), ''),
         coalesce(c.slot_partner, nullif(btrim(b.shipping_line), '')), a.name, g.id, b.direction, (b.etd at time zone 'Asia/Kolkata')::date, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date), public._book_closed_on(b.id),
         t.box_type, t.n, nullif(public.ops_teu_factor(t.box_type), 0), coalesce(o.currency, 'USD'), nullif(o.each, 0), nullif(p.incentive_rate, 0), coalesce(nullif(c.rate, 0), nullif(u.each, 0)), coalesce(c.currency, u.currency, 'USD'), nullif(p.rebate_rate, 0), concat_ws('|', o.each, o.currency, p.incentive_rate)
    from public.bookings b left join public.parties y on y.id::text = b.booking_party_id cross join lateral public._nv_boxes(b.id) t
    cross join lateral (select nullif(btrim(case when b.direction = 'Import' then b.origin_agent_id else coalesce(b.pod_agent_id::text, b.destination_agent_id) end), '') id) g left join public.agents a on a.id::text = g.id and a.tenant_id = b.tenant_id
    left join lateral (select h.currency, coalesce(h.per_box, round(h.amount / public._nv_box_count(b.id), 2)) each from public.booking_charges h where h.booking_id = b.id and h.type = 'sell' and h.charge_name ~* '(ocean|sea) ?freight' order by h.id limit 1) o on true
    -- a slot cost typed as one charge before the slot card, where the card has none
    left join lateral (select max(h.currency) currency, round(sum(h.amount) / public._nv_box_count(b.id), 2) each from public.booking_charges h where h.booking_id = b.id and h.type = 'buy' and public._kl_cost_part(h.charge_name) = 'slot'
                         and not exists (select 1 from public.kl_booking_slot_costs k where k.booking_id = b.id and k.rate > 0) having count(distinct h.currency) = 1) u on true
    left join public.kl_booking_slot_costs c on c.booking_id = b.id and c.box_type = t.box_type left join public.booking_rate_parts p on p.booking_id = b.id
   where b.tenant_id = p_t and public.kl_tenant(p_t) and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and (p_booking is null or b.id = p_booking) $f$;

create function public.rates_board() returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin();
begin
  return jsonb_build_object('today', (now() at time zone 'Asia/Kolkata')::date, 'usd', public.fin_rate(v_t, 'USD', (now() at time zone 'Asia/Kolkata')::date), 'target_margin', (select a.value from public.admin_figures a where a.tenant_id = v_t and a.key = 'target_margin' and a.scope = ''),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.etd desc nulls first, r.ref desc, r.box) from public._rates_rows(v_t) r), '[]'::jsonb));
end $f$;

-- the missing rates of one booking, typed in the table. p_rows: [{box, ocean, incentive, buy}]; a key left out stays as it is. A saved buy never changes (4082 refuses it too).
create function public.rates_fill(p_id uuid, p_nv boolean, p_rows jsonb, p_ver text) returns void language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin(); v_all jsonb; v_bad text; v_each numeric; v_inc numeric; v_line uuid; v_cur text; v_n int; v_item record; v_p record;
begin
  create temp table if not exists _fill (box text, n int, cur text, buy_cur text, sell0 numeric, inc0 numeric, buy0 numeric, rebate numeric, ver text, sell numeric, inc numeric, buy numeric) on commit drop;
  delete from _fill;
  insert into _fill select r.box, r.n, r.cur, r.buy_cur, r.sell, r.inc, r.buy, r.rebate, r.ver from public._rates_rows(v_t, p_id) r where r.nv = p_nv;
  if not found then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from _fill f where f.ver is distinct from coalesce(p_ver, '')) then raise exception 'Someone saved rates on this booking since you opened the list. Reload and type them again.' using errcode = 'restrict_violation'; end if;
  select x ->> 'box' into v_bad from jsonb_array_elements(coalesce(p_rows, '[]')) x where least(coalesce((x ->> 'ocean')::numeric, 0), coalesce((x ->> 'incentive')::numeric, 0), coalesce((x ->> 'buy')::numeric, 0)) < 0 limit 1;
  if v_bad is not null then raise exception 'A rate cannot be less than zero.' using errcode = 'check_violation'; end if;
  update _fill f set inc = coalesce((x ->> 'incentive')::numeric, f.inc0, 0), buy = coalesce((x ->> 'buy')::numeric, f.buy0), sell = coalesce((x ->> 'ocean')::numeric, f.sell0 - coalesce(f.inc0, 0)) from jsonb_array_elements(coalesce(p_rows, '[]')) x where x ->> 'box' = f.box;
  update _fill f set inc = coalesce(f.inc, f.inc0, 0), buy = coalesce(f.buy, f.buy0), sell = coalesce(f.sell, f.sell0 - coalesce(f.inc0, 0));
  if exists (select 1 from _fill f where f.inc > 0 and coalesce(f.sell, 0) = 0) then raise exception 'Type the ocean freight as well as the incentive.' using errcode = 'check_violation'; end if;
  if exists (select 1 from _fill f where f.buy0 > 0 and f.buy is distinct from f.buy0) then raise exception 'The buy of this booking is saved and cannot be changed by anyone.' using errcode = 'restrict_violation'; end if;
  if not p_nv then
    select jsonb_agg(jsonb_build_object('container_type', f.box, 'currency', f.cur, 'sell_rate', coalesce(f.sell + f.inc, 0), 'buy_rate', coalesce(f.buy, 0), 'rebate_rate', coalesce(f.rebate, 0), 'incentive_rate', f.inc)) into v_all from _fill f;
    perform public.save_agent_rates(p_id, v_all, nullif(p_ver, ''));
    return;
  end if;
  -- NVOCC: the ocean freight and the incentive are one rate for every container type of the booking
  select max(f.sell + f.inc), max(f.inc), max(f.cur), max(public._nv_box_count(p_id)) into v_each, v_inc, v_cur, v_n from _fill f where f.sell > 0;
  if exists (select 1 from _fill f where f.sell > 0 and (f.sell + f.inc, f.inc) is distinct from (v_each, v_inc)) then raise exception 'The ocean freight and the incentive are the same for every container of an NVOCC booking.' using errcode = 'check_violation'; end if;
  if exists (select 1 from _fill f where f.buy is distinct from f.buy0) then
    perform public.kl_set_booking_slot_costs(p_id, (select jsonb_agg(jsonb_build_object('box_type', f.box, 'boxes', f.n, 'rate', f.buy, 'currency', f.buy_cur, 'slot_partner', c.slot_partner, 'rate_id', c.rate_id)) from _fill f left join public.kl_booking_slot_costs c on c.booking_id = p_id and c.box_type = f.box where f.buy > 0));
  end if;
  if v_each is distinct from (select max(f.sell0) from _fill f) and v_each > 0 then
    select h.id into v_line from public.booking_charges h where h.booking_id = p_id and h.type = 'sell' and h.charge_name ~* '(ocean|sea) ?freight' order by h.id limit 1;
    if v_line is not null then update public.booking_charges h set per_box = v_each where h.id = v_line;
    else
      select i.id, i.name into v_item from public.invoice_items i where i.tenant_id = v_t and i.active and i.name in ('OCEAN FREIGHT CHARGES', 'OCEAN FREIGHT') order by i.name desc limit 1;
      if v_item.id is null then raise exception 'The items list has no Ocean Freight.' using errcode = 'no_data_found'; end if;
      insert into public.booking_charges (tenant_id, booking_id, charge_code_id, item_id, charge_name, type, amount, per_box, currency) values (v_t, p_id, v_item.id::text, v_item.id, v_item.name, 'sell', round(v_each * v_n, 2), v_each, v_cur);
    end if;
  end if;
  select * into v_p from public.booking_rate_parts r where r.booking_id = p_id;
  if coalesce(v_inc, 0) <> coalesce(v_p.incentive_rate, 0) then
    perform public.booking_rate_parts_save(null, p_id, jsonb_build_object('incentive', v_inc, 'rebate', coalesce(v_p.rebate_rate, 0), 'ancillary', coalesce(v_p.ancillary, 0), 'ancillary_cur', coalesce(v_p.ancillary_cur, 'USD')));
  end if;
end $f$;

revoke all on function public._rates_admin(), public._nv_boxes(uuid), public._rates_rows(uuid, uuid), public.admin_figures_read(), public.admin_figure_save(text, text, numeric), public.rates_board(), public.rates_fill(uuid, boolean, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_figures_read(), public.admin_figure_save(text, text, numeric), public.rates_board(), public.rates_fill(uuid, boolean, jsonb, text) to authenticated;
insert into public._functions_before (migration, signature, body) values (4084, '(done)', 'select 1');
notify pgrst, 'reload schema';
