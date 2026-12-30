-- 4070 (kr/123, siddharth, 30 Dec 2026: "Make a final profit cards"). RKS and Kinetic, freight forwarding and NVOCC. Admins only.
-- One reading for the four cards on Home, in the MD view and in Finance: ocean freight (sell less buy), gross (sales less purchase), net (less every indirect expense), after tax.
-- The profit of a booking stays the one there is: _rks_profit (freight) and _kl_nv_profit_all (NVOCC); the month of a booking is the one Finance uses (_fin_bookings).
-- The tax rate is typed by an Admin for each financial year; until then there is no figure after tax. Every rate typed is kept.
-- After 4067. Undo: 4070_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 4070) then raise exception '4070 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4067) then raise exception 'Run 4067 first. Nothing was changed.'; end if;
end $once$;

create table public.profit_tax_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  fy int not null check (fy between 2020 and 2100), -- the year the financial year begins in: 2026 = April 2026 to March 2027
  rate numeric(5, 2) not null check (rate >= 0 and rate <= 60),
  set_by uuid not null, set_by_name text, set_at timestamptz not null default clock_timestamp());
create index profit_tax_rates_latest on public.profit_tax_rates (tenant_id, fy, set_at desc);
alter table public.profit_tax_rates enable row level security;
revoke all on public.profit_tax_rates from public, anon, authenticated; -- read and written by the two functions below only

create function public.profit_cards(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); m0 date := date_trunc('month', p_from)::date; m1 date := date_trunc('month', p_to)::date; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_fx numeric; v_fy int; v_out jsonb;
begin
  if auth.uid() is null or v_t is null or not public._rks_pay_rules(v_t) or not coalesce(public.is_admin(), false) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if m0 is null or m1 is null or m1 < m0 or m1 > m0 + 366 then raise exception 'Choose a period of up to a year.' using errcode = 'invalid_parameter_value'; end if;
  perform set_config('app.fin_part', '', true); -- both parts of Kinetic
  v_fy := extract(year from m1)::int - case when extract(month from m1) < 4 then 1 else 0 end;
  select r.rate_inr into v_fx from public.fx_rates r where r.tenant_id = v_t and r.currency = 'USD' order by r.rate_date desc limit 1; -- the rate _rks_profit takes
  with b as materialized (
    select f.booking_id id, f.ref, f.booking_customer customer, f.lane, f.containers n, f.service like 'NVOCC%' nv, coalesce(f.profit_month, date_trunc('month', f.made)::date) m, coalesce(f.sailed, f.made) d
      from public._fin_bookings(array[v_t]) f left join public.ff_shipments s on s.id = f.booking_id
     where coalesce(f.profit_month, date_trunc('month', f.made)::date) between m0 and m1
       and (s.id is null or s.parent_id is null and coalesce(s.workflow_status, '') <> 'Cancelled' and s.booking_type in ('Import', 'Export'))),
  fp as materialized (select * from public._rks_profit(v_t)),
  np as materialized (select * from public._kl_nv_profit_all(v_t, null) where public._fin_nv(v_t)),
  -- NVOCC ocean freight: the Sell typed on the booking, and the slot cost (typed per container type, else the buy line)
  ns as (select c.booking_id id, sum(c.amount * public._kl_fx_near(v_t, coalesce(c.currency, 'INR'), b.d)) v, bool_or(public._kl_fx_near(v_t, coalesce(c.currency, 'INR'), b.d) is null) nofx
           from public.booking_charges c join b on b.id = c.booking_id and b.nv where c.type = 'sell' and c.charge_name ~* '(ocean|sea) ?freight' and coalesce(c.amount, 0) <> 0 group by 1),
  nb as (select x.id, sum(x.v * public._kl_fx_near(v_t, x.cur, x.d)) v, bool_or(public._kl_fx_near(v_t, x.cur, x.d) is null) nofx from (
           select b.id, b.d, c.currency cur, c.boxes * c.rate v from public.kl_booking_slot_costs c join b on b.id = c.booking_id and b.nv where coalesce(c.rate, 0) > 0
           union all select b.id, b.d, coalesce(c.currency, 'INR'), c.amount from public.booking_charges c join b on b.id = c.booking_id and b.nv
             where c.type = 'buy' and coalesce(c.amount, 0) <> 0 and public._kl_cost_part(c.charge_name) = 'slot' and not exists (select 1 from public.kl_booking_slot_costs s where s.booking_id = b.id and coalesce(s.rate, 0) > 0)) x group by 1),
  oc as materialized (
    select b.id, case when b.nv then case when ns.nofx then null else ns.v end else public._rks_rate_inr(b.id, b.n, v_fx, 'sell') end sell, case when b.nv then case when nb.nofx then null else nb.v end else public._rks_rate_inr(b.id, b.n, v_fx, 'buy') end buy
      from b left join ns on ns.id = b.id left join nb on nb.id = b.id),
  -- gross = sales - lines and vendors - ocean freight; the last is the buy of a Prepaid booking, whose line freight invoice is not ours
  g as (
    select b.*, round(oc.sell, 2) sell, round(oc.buy, 2) buy, coalesce(fp.booking_id, np.booking_id) is not null billed,
           coalesce(fp.sales_inr, np.income, 0) sales, coalesce(fp.cost_inr, np.cost, 0) bills, case when fp.terms = 'Prepaid' then coalesce(fp.freight_sales_inr, 0) - coalesce(fp.freight_margin_inr, 0) else 0 end freight,
           coalesce(fp.profit_inr, np.profit) gross, coalesce(fp.complete, cardinality(np.missing) = 0, false) complete, coalesce(fp.missing, np.missing, '{}') missing, coalesce(fp.terms, np.terms) terms
      from b join oc on oc.id = b.id left join fp on fp.booking_id = b.id and not b.nv left join np on np.booking_id = b.id and b.nv),
  -- the same rules as the MIS report: office expenses by their month before claimable GST, a renewal in the month it was renewed, salaries as one total a month
  sal as materialized (select * from public._mis_salaries(v_t, m0) s where s.m <= m1),
  off as materialized (
    select x.month m, x.name, public._office_cost(x) inr, 'office' k from public.office_expense_bills x where x.tenant_id = v_t and x.removed_at is null and x.month between m0 and m1
    union all select date_trunc('month', r.last_renewed)::date, r.name, round(r.amount / (1 + case when r.gst_claimable then coalesce(r.gst_pct, 0) else 0 end / 100), 2), 'renewal' from public.office_expense_renewals r
     where r.tenant_id = v_t and r.removed_at is null and r.amount > 0 and date_trunc('month', r.last_renewed)::date between m0 and m1),
  ex as (
    select o.m, o.name, o.inr, o.k from off o where coalesce(o.inr, 0) <> 0 and o.m not in (select s.m from sal s where s.n <= 1)
    union all select s.m, 'Staff salaries', s.inr, 'salary' from sal s where s.n > 1
    -- one person paid: nobody's salary is shown, so the month is one line
    union all select s.m, 'Office and staff together', s.inr + (select sum(o.inr) from off o where o.m = s.m), 'both' from sal s where s.n <= 1 and exists (select 1 from off o where o.m = s.m and o.inr <> 0))
  select jsonb_build_object('from', m0, 'to', m1, 'today', v_today, 'usd', v_fx, 'fy', v_fy,
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'ref', g.ref, 'nv', g.nv, 'customer', g.customer, 'lane', g.lane, 'n', g.n, 'm', to_char(g.m, 'YYYY-MM'), 'sell', g.sell, 'buy', g.buy, 'terms', g.terms,
        'billed', g.billed, 'sales', round(g.sales, 2), 'bills', round(g.bills, 2), 'freight', round(g.freight, 2), 'gross', round(g.gross, 2), 'complete', g.complete, 'missing', to_jsonb(g.missing)) order by g.m desc, g.ref desc) from g), '[]'::jsonb),
    -- costs and income of a month that belong to no booking: empty moves, repairs, the agent SOA
    'loose', coalesce((select jsonb_agg(jsonb_build_object('name', np.booking_ref, 'm', to_char(np.month, 'YYYY-MM'), 'sales', np.income, 'bills', np.cost, 'gross', np.profit, 'complete', cardinality(np.missing) = 0, 'missing', to_jsonb(np.missing)) order by np.month desc, np.booking_ref)
        from np where np.booking_id is null and np.month between m0 and m1), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(ex.m, 'YYYY-MM'), 'name', ex.name, 'inr', round(ex.inr, 2), 'k', ex.k) order by ex.m desc, ex.k = 'salary' desc, ex.inr desc) from ex), '[]'::jsonb),
    'no_office', coalesce((select jsonb_agg(to_char(q.m, 'YYYY-MM') order by q.m) from (select x::date m from generate_series(m0, least(m1, date_trunc('month', v_today)::date), interval '1 month') x) q where not exists (select 1 from off o where o.m = q.m and o.inr <> 0)), '[]'::jsonb),
    'no_salary', coalesce((select jsonb_agg(to_char(q.m, 'YYYY-MM') order by q.m) from (select x::date m from generate_series(m0, least(m1, date_trunc('month', v_today)::date), interval '1 month') x) q where not exists (select 1 from sal s where s.m = q.m)), '[]'::jsonb),
    'one_paid', coalesce((select jsonb_agg(to_char(s.m, 'YYYY-MM') order by s.m) from sal s where s.n <= 1 and not exists (select 1 from off o where o.m = s.m and o.inr <> 0)), '[]'::jsonb),
    -- bills in Zoho on no booking: said beside the figures, never in them
    'zoho_loose', (select jsonb_build_object('n', count(*), 'inr', coalesce(round(sum(z.sub_total * coalesce(z.exchange_rate, 1)), 2), 0)) from public.zoho_books_docs z
        where z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft') and z.ff_shipment_id is null and date_trunc('month', z.doc_date)::date between m0 and m1),
    'tax', (select jsonb_build_object('rate', r.rate, 'by', r.set_by_name, 'at', r.set_at) from public.profit_tax_rates r where r.tenant_id = v_t and r.fy = v_fy order by r.set_at desc limit 1))
  into v_out;
  return v_out;
end $f$;

create function public.profit_tax_rate_set(p_fy int, p_rate numeric) returns void language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not public._rks_pay_rules(v_t) or not coalesce(public.is_admin(), false) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if p_fy is null or p_fy not between 2020 and 2100 then raise exception 'Choose the financial year.' using errcode = 'invalid_parameter_value'; end if;
  if p_rate is null or p_rate < 0 or p_rate > 60 then raise exception 'Type the tax rate as a percentage between 0 and 60.' using errcode = 'invalid_parameter_value'; end if;
  insert into public.profit_tax_rates (tenant_id, fy, rate, set_by, set_by_name) values (v_t, p_fy, round(p_rate, 2), auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()));
end $f$;
revoke all on function public.profit_cards(date, date), public.profit_tax_rate_set(int, numeric) from public, anon;
grant execute on function public.profit_cards(date, date), public.profit_tax_rate_set(int, numeric) to authenticated;

insert into public._functions_before (migration, signature, body) values (4070, '(done)', 'select 1');
notify pgrst, 'reload schema';
