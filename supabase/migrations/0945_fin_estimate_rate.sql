-- 0945: Finance "Booking profit" showed booking 053 at ₹0 with "no rate" (bug 9 from the Rohit and Seema admin test).
-- Why: an estimate (costing sheet) line is valued at the rate of the booking's profit day, and 053's profit day is its ETA in
-- Feb 2027. No rate can exist for a day that has not come yet, so every estimate line was left out. The booking page uses the
-- latest rate instead, which is why it showed ₹23,825.
-- Change: ESTIMATE lines only (est_sell, est_buy, est_paid, est_rebate) whose day is after today (India time) use the latest
-- rate on or before today, the same rate the booking page shows. Actual documents (invoices, bills, receipts) keep rule R7
-- unchanged: that day's rate or nothing. A past or today's profit day keeps R7 for estimates too.
-- Patches public._fin_lines in place (pg_get_functiondef + replace), so earlier changes to it are kept. Safe to run twice.

create or replace function public.fin_rate_est(p_tenant uuid, p_currency text, p_day date) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select case
    when coalesce(p_currency, 'INR') = 'INR' then 1::numeric
    when p_day is null or p_day <= (now() at time zone 'Asia/Kolkata')::date then public.fin_rate(p_tenant, p_currency, p_day)
    else (select r.rate_inr from public.fx_rates r
           where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_inr > 0
             and r.rate_date <= (now() at time zone 'Asia/Kolkata')::date
           order by r.rate_date desc limit 1) end
$$;
revoke all on function public.fin_rate_est(uuid, text, date) from public, anon, authenticated;

do $do$
declare v_oid oid; v_def text; v_new text;
  a1 constant text := 'public.fin_rate(x.tenant_id, x.currency, x.day) as r) rc';
  b1 constant text := 'case when x.kind like ''est\_%'' then public.fin_rate_est(x.tenant_id, x.currency, x.day) else public.fin_rate(x.tenant_id, x.currency, x.day) end as r) rc';
  a2 constant text := 'public.fin_rate(x.tenant_id, ''USD'', x.day) as r) ru';
  b2 constant text := 'case when x.kind like ''est\_%'' then public.fin_rate_est(x.tenant_id, ''USD'', x.day) else public.fin_rate(x.tenant_id, ''USD'', x.day) end as r) ru';
begin
  select p.oid into v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '_fin_lines';
  if v_oid is null then raise exception '0945: public._fin_lines was not found (run 0851 first)'; end if;
  v_def := pg_get_functiondef(v_oid);
  if position('fin_rate_est' in v_def) > 0 then raise notice '0945: already applied'; return; end if;
  if position(a1 in v_def) = 0 or position(a2 in v_def) = 0 then raise exception '0945: the rate lookups in _fin_lines were not found; nothing changed'; end if;
  v_new := replace(replace(v_def, a1, b1), a2, b2);
  execute v_new;
end $do$;
revoke all on function public._fin_lines(uuid[]) from public, anon, authenticated;
