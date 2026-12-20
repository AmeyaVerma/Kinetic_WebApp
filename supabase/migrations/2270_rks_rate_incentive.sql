-- 2270 (20 Dec 2026, Ameya): "in buy sell payable to line rates for every shipment, add incentive option.
-- profit will now be sell - buy - incentive".
--
-- What changes
--  * ff_agent_rates gets incentive_rate: incentive per container of that type, in the row's currency, typed, never below 0.
--    Existing rows get 0, so every profit figure reads exactly as today until someone types an incentive.
--    ff_agent_rates is already Admin only on RKS (policies "agent rates read" + rks_money_admin_only), so the column is too.
--  * Rate profit is now Sell − Buy − Incentive:
--      - profit engine lines (_fin_lines) get a new kind est_incentive (qty x incentive);
--      - booking profit (_fin_core_fin_booking_profit): est_cost = Buy + Incentive, est_gp = Sell − Buy − Incentive. The "buy"
--        column stays Buy alone. Profit by month, agent profit, company P&L, sales, GP per TEU, margin alerts and the drill all read
--        est_gp/est_cost from here, so they follow;
--      - unbilled jobs (_fin_core_fin_unbilled_jobs): est_gp takes off the incentive;
--      - agent money report (agent_report_money): profit_usd takes off the incentive (new helper _stmt_incentive_usd).
--  * NOT changed on purpose: agent statements and the agent SOA (_stmt_fig, _stmt_rows, _stmt_totals, statement_booking_view,
--    agent_soa_month). Their "profit" is the amount the agent settles with us, and the incentive is our own cost, not the agent's.
--  * Actual GP (revenue − cost from real invoices and bills) is not changed: an incentive paid by a bill counts there once.
--  * save_agent_rates takes incentive_rate per row (rows without the key keep theirs); the audit records changes.
-- Every function is patched from its live text (exact match counts checked), so nothing else in them moves.
begin;

alter table public.ff_agent_rates add column if not exists incentive_rate numeric not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ff_agent_rates_incentive_chk') then
    alter table public.ff_agent_rates add constraint ff_agent_rates_incentive_chk check (incentive_rate >= 0);
  end if;
end $$;
comment on column public.ff_agent_rates.incentive_rate is '2270: incentive per container of this type (row currency). Rate profit = Sell − Buy − Incentive.';

create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2270: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;

-- 1. profit engine lines: est_incentive
select pg_temp.patch_fn('public._fin_lines(uuid[])'::regprocedure,
  $o$('est_buy', q.n * r.buy_rate),$o$,
  $n$('est_buy', q.n * r.buy_rate),
        ('est_incentive', q.n * coalesce(r.incentive_rate, 0)) /*2270*/,$n$, 1);

-- 2. booking profit: est_cost = Buy + Incentive, est_gp = Sell − Buy − Incentive
select pg_temp.patch_fn('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure,
  $o$count(*) filter (where l.kind = 'est_buy' and (l.inr is null or l.usd is null))) as eb,$o$,
  $n$count(*) filter (where l.kind = 'est_buy' and (l.inr is null or l.usd is null))) as eb,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_incentive'), sum(l.usd) filter (where l.kind = 'est_incentive'), sum(l.amount) filter (where l.kind = 'est_incentive' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_incentive' and (l.inr is null or l.usd is null))) as ei /*2270*/,$n$, 1);
select pg_temp.patch_fn('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure,
  $o$coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.er,$o$,
  $n$coalesce(a.es, public.fin_m(0, 0, 0, 0)), public.fin_m_add(coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.ei, public.fin_m(0, 0, 0, 0))) /*2270 cost*/, coalesce(a.er,$n$, 1);
select pg_temp.patch_fn('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure,
  $o$public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0))),$o$,
  $n$public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), public.fin_m_add(coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.ei, public.fin_m(0, 0, 0, 0)))) /*2270 gp*/,$n$, 1);

-- 3. unbilled jobs: estimated GP takes off the incentive
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure,
  $o$y.kind in ('proforma', 'est_sell', 'est_buy', 'est_rebate')$o$, $n$y.kind in ('proforma', 'est_sell', 'est_buy', 'est_rebate', 'est_incentive' /*2270*/)$n$, 1);
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure,
  $o$when 'est_buy' then -l.inr end$o$, $n$when 'est_buy' then -l.inr when 'est_incentive' then -l.inr end$n$, 1);
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure,
  $o$when 'est_buy' then -l.usd end$o$, $n$when 'est_buy' then -l.usd when 'est_incentive' then -l.usd end$n$, 1);
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure,
  $o$when 'est_buy' then -l.amount end$o$, $n$when 'est_buy' then -l.amount when 'est_incentive' then -l.amount end$n$, 1);

-- 4. agent money report: profit takes off the incentive (USD, same rate and container count as _stmt_fig)
create or replace function public._stmt_incentive_usd(p_ship uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(case when r.currency = 'USD' then q.n * r.incentive_rate when u.rate is not null then q.n * r.incentive_rate / u.rate else 0 end), 0)
    from public.ff_agent_rates r
    join (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = p_ship group by c.size_type) q on q.t = r.container_type
    left join lateral (select x.rate from public.usd_rate_on(public.booking_request_date(p_ship)) x) u on true
   where r.ff_shipment_id = p_ship
$$;
revoke all on function public._stmt_incentive_usd(uuid) from public, anon, authenticated;
select pg_temp.patch_fn('public.agent_report_money(uuid, date, date)'::regprocedure,
  $o$f.sell_usd - f.buy_usd, f.unconverted$o$, $n$f.sell_usd - f.buy_usd - public._stmt_incentive_usd(s.id) /*2270*/, f.unconverted$n$, 1);

-- 5. save_agent_rates: incentive per unit as typed (rows without the key, from older screens, keep theirs)
select pg_temp.patch_fn('public.save_agent_rates(uuid, jsonb, text)'::regprocedure,
  $o$  -- 1975: rebate direction and party as sent$o$,
  $n$  -- 2270: incentive per unit as typed (blank = 0); rows without the key keep theirs
  update public.ff_agent_rates a
     set incentive_rate = x.inc, updated_at = now()
    from (select nullif(trim(e->>'container_type'), '') as t, greatest(coalesce(nullif(e->>'incentive_rate', '')::numeric, 0), 0) as inc
            from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e where e ? 'incentive_rate') x
   where a.ff_shipment_id = p_ship and a.container_type = x.t and a.incentive_rate is distinct from x.inc;
  -- 1975: rebate direction and party as sent$n$, 1);

-- 6. audit: incentive changes
select pg_temp.patch_fn('public.audit_agent_rates()'::regprocedure,
  $o$    if new.currency is distinct from old.currency then$o$,
  $n$    if new.incentive_rate is distinct from old.incentive_rate then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Incentive per unit', old.incentive_rate::text, new.incentive_rate::text); end if; /*2270*/
    if new.currency is distinct from old.currency then$n$, 1);

commit;
