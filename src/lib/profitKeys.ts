/**
 * 1240 (Siddharth, 16 Dec: "anywhere in the erp, no kind of profits or loss should be shown to staff").
 * Profit, margin, loss and rebate are Admin only in every company, never a tick. This is the screen side of
 * public.profit_key() in 1240_hide_profit_from_staff.sql; keep the two lists the same.
 *
 * A key on this list is never open to a non-Admin: useAccess().can() answers false for it, the server's my_access()
 * and can() leave it out, and the Detailed access screen shows it as Admin only.
 * Staff keep seeing the sell and buy figures their own work needs (quotes, invoices, vendor bills); only the result
 * of taking one from the other (profit, margin, loss, rebate, GP) is hidden.
 */
const PROFIT_PREFIXES = [
  'rep.gp', // Reports: gross profit and its export
  'rep.profit', // Reports: profit by agent
  'rb.rates.profit', // booking Rates tab: profit figures
  'rb.rates.agent', // booking Rates tab: agent sell, buy and rebate (rebate is RKS's profit on the agent)
  'rb.costing', // booking costing sheet (estimated profit)
  'agents.money_totals', // agent money totals (profit and rebate per agent)
  'soa.', // agent statements of account (rebate and profit columns)
  'fin.home', // Finance home: owner dashboard (GP, GP per TEU, profit trend)
  'fin.overview', // Finance: profit and loss
  'fin.booking_profit', // Finance: estimated and actual GP per booking
  'fin.agents', // Finance: agent profit and rebate
  'fin.drill', // Finance: one booking's money including its profit
  'fin.sales', // Finance: sales with GP
  'fin.rep.agent_scorecard', // GP and rebate per agent
  'fin.rep.customer_profit', // customer profitability
  'fin.rep.fx_gain_loss', // FX gain or loss
  'fin.rep.gp_per_teu', // GP per TEU
  'fin.rep.margin_alerts', // margin alerts
  'fin.rep.leakage', // documents less bills below zero (a loss)
  'cfs.margin', // CFS margin per container
]
const PROFIT_WORDS = /(^|[._])(profit|profits|margin|margins|rebate|rebates|gp|pnl|loss)([._]|$)/i

export function isProfitKey(key: string): boolean {
  return PROFIT_PREFIXES.some((p) => key === p || key.startsWith(p.endsWith('.') ? p : `${p}.`)) || PROFIT_WORDS.test(key)
}
