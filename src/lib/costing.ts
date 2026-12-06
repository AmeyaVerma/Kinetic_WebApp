/** E1.4 costing maths, free of the database so a unit test can load it. Rejected bills and purchase invoices still waiting for Admin approval never count as cost. */
export interface CostSell { quantity: number; sell_rate: number; currency: string }
export interface CostBill { amount_inr: number; status: string }
export const costingMath = (sell: CostSell[], costs: CostBill[], inrPerUsd: number) => {
  const sellInr = sell.reduce((a, l) => a + l.quantity * l.sell_rate * (l.currency === 'USD' ? inrPerUsd : 1), 0)
  const costInr = costs.filter((c) => c.status !== 'Rejected' && c.status !== 'Waiting').reduce((a, c) => a + Number(c.amount_inr || 0), 0)
  const gp = sellInr - costInr
  return { sellInr, costInr, gp, gpPct: sellInr > 0 ? (gp / sellInr) * 100 : 0 }
}
