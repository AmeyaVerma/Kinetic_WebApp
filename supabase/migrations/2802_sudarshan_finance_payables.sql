-- 2802 (Siddharth, 22 Dec, access plan): "Payables / purchases will be shown to Sudarshan sir but won't be able to be paid", and
-- "let him see Finance except sensitive things" in both companies.
-- 1. RKS: the Payables list (acc.payables.view) is no longer Admin only. Paying, deciding a variance and editing a bill stay Admin only.
-- 2. Kinetic: the non-sensitive Finance sections stop counting as Kinetic money keys, so a staff tick can open them there too:
--    receivables, payables, purchases, taxes, unmatched Zoho bills, sales register (no GP), no-dues, bank lines (no balances),
--    and the TDS, unbilled jobs and cash and collections reports. Everything else under fin.% (owner dashboard, P&L, booking profit,
--    sales by customer, agents, drill-through, GP per TEU, FX gain/loss, leakage, margin alerts, cash forecast, agent scorecard,
--    customer profitability), SOA, rates, FX entry and credit limits stay Kinetic money keys. profit_key() is unchanged.
-- 3. Sudarshan gets the Payables view in RKS and Kinetic, and the same Finance ticks at Kinetic as he holds at RKS.
-- Undo: 2802_undo.sql.
update public.access_items set admin_only = false
 where key = 'acc.payables.view' and company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';

create or replace function public.kl_money_key(p_key text)
 returns boolean language sql immutable as $function$
  select (p_key like 'soa.%'                  -- SOA and agent settlement
      or p_key like 'agents.agreement%'      -- agency agreements, commission, agent share
      or p_key like 'rb.rates%'              -- sell, buy, rebate, profit on a booking
      or p_key like 'rep.gp%' or p_key like 'rep.profit%'
      or p_key like 'fin.%'                  -- Finance section (owner dashboard, GP, FX gain/loss)
      or p_key like 'acc.fx_rate%' or p_key = 'home.fx_rate.use'
      or p_key like 'cust.credit_limit%'
      or p_key like 'rb.on_soa_chip%'
      or p_key like 'home.cards.money%'
      or p_key like '%.sales_owner%')
     -- 2802: the staff Finance sections with no profit in them
     and split_part(p_key, '.', 1) || '.' || split_part(p_key, '.', 2) || case when p_key like 'fin.rep.%' then '.' || split_part(p_key, '.', 3) else '' end
         not in ('fin.receivables', 'fin.payables', 'fin.purchases', 'fin.taxes', 'fin.unmatched_bills', 'fin.sales_register',
                 'fin.no_dues', 'fin.bank', 'fin.rep.tds', 'fin.rep.unbilled_jobs', 'fin.rep.cash_collections')
$function$;

insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.ten, 'be7d3715-3883-4584-82d2-323e96d64cc8'::uuid, 'acc.payables.view', '594349ec-eea9-40e1-82c9-3cf75ec36ac2'::uuid
  from (values ('1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid), ('346b813c-572d-487a-ba55-e800f04753fd'::uuid)) t(ten)
on conflict do nothing;
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, g.user_id, g.key, '594349ec-eea9-40e1-82c9-3cf75ec36ac2'::uuid
  from public.access_grants g
 where g.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
   and g.key like 'fin.%' and not public.profit_key(g.key)
on conflict do nothing;
