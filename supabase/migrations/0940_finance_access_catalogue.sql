-- 0940 — Finance in Detailed access (Siddharth, 12 Dec: "add the finance pages things in the detailed access permissions,
-- so admin can have freedom over who sees and uses what"). RKS only. Kinetic and Fedrex are not changed.
--
-- Adds one View and one Use box for every Finance page, report and list, on the page "Finance":
--   View = open that page or report (its figures, charts and tables).
--   Use  = download its tables (Excel, PDF, CSV). Use needs View (requires), like every other box.
-- Nobody is ticked: every staff member starts with all Finance boxes off. Admin always has all of Finance (access_new).
-- The boxes are tickable (not Admin only): access_items gets the rows with money = true and admin_only = false,
-- so the Permissions page tags them Money and 0833's Admin-only rule does not lock them.
-- 0941 makes the Finance database functions follow these boxes; 0942 adds the reads a ticked staff member needs.
-- Runs once; running it again changes nothing (on conflict do nothing).

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('fin.home.view',            'rks', 'Finance', 'Home: owner dashboard (month''s GP, overdue, payables due, GP per TEU), profit trend, overdue by customer: see', 'view', null, 3000),
  ('fin.home.use',             'rks', 'Finance', 'Home: owner dashboard (month''s GP, overdue, payables due, GP per TEU), profit trend, overdue by customer: do', 'use', 'fin.home.view', 3001),
  ('fin.unmatched_bills.view', 'rks', 'Finance', 'Home: Bills not yet matched in Zoho list: see', 'view', null, 3002),
  ('fin.unmatched_bills.use',  'rks', 'Finance', 'Home: Bills not yet matched in Zoho list: do', 'use', 'fin.unmatched_bills.view', 3003),
  ('fin.overview.view',        'rks', 'Finance', 'Overview: profit and loss, profit by month: see', 'view', null, 3004),
  ('fin.overview.use',         'rks', 'Finance', 'Overview: profit and loss, profit by month: do', 'use', 'fin.overview.view', 3005),
  ('fin.booking_profit.view',  'rks', 'Finance', 'Booking profit: estimated and actual GP per booking and per month: see', 'view', null, 3006),
  ('fin.booking_profit.use',   'rks', 'Finance', 'Booking profit: estimated and actual GP per booking and per month: do', 'use', 'fin.booking_profit.view', 3007),
  ('fin.sales.view',           'rks', 'Finance', 'Sales: by customer, service and lane, billed on proforma: see', 'view', null, 3008),
  ('fin.sales.use',            'rks', 'Finance', 'Sales: by customer, service and lane, billed on proforma: do', 'use', 'fin.sales.view', 3009),
  ('fin.receivables.view',     'rks', 'Finance', 'Receivables: open invoices and ageing: see', 'view', null, 3010),
  ('fin.receivables.use',      'rks', 'Finance', 'Receivables: open invoices and ageing: do', 'use', 'fin.receivables.view', 3011),
  ('fin.payables.view',        'rks', 'Finance', 'Payables: open vendor bills by vendor: see', 'view', null, 3012),
  ('fin.payables.use',         'rks', 'Finance', 'Payables: open vendor bills by vendor: do', 'use', 'fin.payables.view', 3013),
  ('fin.purchases.view',       'rks', 'Finance', 'Purchases and expenses: vendor bills per month, other expenses: see', 'view', null, 3014),
  ('fin.purchases.use',        'rks', 'Finance', 'Purchases and expenses: vendor bills per month, other expenses: do', 'use', 'fin.purchases.view', 3015),
  ('fin.agents.view',          'rks', 'Finance', 'Agents: agent profit and rebate, rebate by booking: see', 'view', null, 3016),
  ('fin.agents.use',           'rks', 'Finance', 'Agents: agent profit and rebate, rebate by booking: do', 'use', 'fin.agents.view', 3017),
  ('fin.taxes.view',           'rks', 'Finance', 'Taxes (GST, TDS from Zoho): see', 'view', null, 3018),
  ('fin.taxes.use',            'rks', 'Finance', 'Taxes (GST, TDS from Zoho): do', 'use', 'fin.taxes.view', 3019),
  ('fin.drill.view',           'rks', 'Finance', 'Click a figure to open the bookings behind it and one booking''s money (invoices, bills, profit): see', 'view', null, 3020),
  ('fin.drill.use',            'rks', 'Finance', 'Click a figure to open the bookings behind it and one booking''s money (invoices, bills, profit): do', 'use', 'fin.drill.view', 3021),
  ('fin.rep.gp_per_teu.view',          'rks', 'Finance', 'Report: GP per TEU: see', 'view', null, 3030),
  ('fin.rep.gp_per_teu.use',           'rks', 'Finance', 'Report: GP per TEU: do', 'use', 'fin.rep.gp_per_teu.view', 3031),
  ('fin.rep.fx_gain_loss.view',        'rks', 'Finance', 'Report: Exchange gain/loss: see', 'view', null, 3032),
  ('fin.rep.fx_gain_loss.use',         'rks', 'Finance', 'Report: Exchange gain/loss: do', 'use', 'fin.rep.fx_gain_loss.view', 3033),
  ('fin.rep.leakage.view',             'rks', 'Finance', 'Report: Leakage: see', 'view', null, 3034),
  ('fin.rep.leakage.use',              'rks', 'Finance', 'Report: Leakage: do', 'use', 'fin.rep.leakage.view', 3035),
  ('fin.rep.cash_forecast.view',       'rks', 'Finance', 'Report: Cash forecast: see', 'view', null, 3036),
  ('fin.rep.cash_forecast.use',        'rks', 'Finance', 'Report: Cash forecast: do', 'use', 'fin.rep.cash_forecast.view', 3037),
  ('fin.rep.tds.view',                 'rks', 'Finance', 'Report: TDS: see', 'view', null, 3038),
  ('fin.rep.tds.use',                  'rks', 'Finance', 'Report: TDS: do', 'use', 'fin.rep.tds.view', 3039),
  ('fin.rep.unbilled_jobs.view',       'rks', 'Finance', 'Report: Unbilled jobs: see', 'view', null, 3040),
  ('fin.rep.unbilled_jobs.use',        'rks', 'Finance', 'Report: Unbilled jobs: do', 'use', 'fin.rep.unbilled_jobs.view', 3041),
  ('fin.rep.margin_alerts.view',       'rks', 'Finance', 'Report: Margin alerts: see', 'view', null, 3042),
  ('fin.rep.margin_alerts.use',        'rks', 'Finance', 'Report: Margin alerts: do', 'use', 'fin.rep.margin_alerts.view', 3043),
  ('fin.rep.cash_collections.view',    'rks', 'Finance', 'Report: Cash and collections (overdue invoices): see', 'view', null, 3044),
  ('fin.rep.cash_collections.use',     'rks', 'Finance', 'Report: Cash and collections (overdue invoices): do', 'use', 'fin.rep.cash_collections.view', 3045),
  ('fin.rep.agent_scorecard.view',     'rks', 'Finance', 'Report: Agent scorecard: see', 'view', null, 3046),
  ('fin.rep.agent_scorecard.use',      'rks', 'Finance', 'Report: Agent scorecard: do', 'use', 'fin.rep.agent_scorecard.view', 3047),
  ('fin.rep.customer_profit.view',     'rks', 'Finance', 'Report: Customer profitability: see', 'view', null, 3048),
  ('fin.rep.customer_profit.use',      'rks', 'Finance', 'Report: Customer profitability: do', 'use', 'fin.rep.customer_profit.view', 3049)
on conflict (key) do nothing;

-- The redesign item list (Permissions page tags): Money, never Admin only, one row per RKS company.
insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, case when c.kind = 'view' then 'page' else 'button' end, false, true, c.requires, c.sort
  from public.access_catalogue c
 cross join public.tenants t
 where c.key like 'fin.%' and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;

