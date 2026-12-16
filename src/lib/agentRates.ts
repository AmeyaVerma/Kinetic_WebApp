import { supabase } from './supabaseClient'

/**
 * Agent rates formula (Siddharth, 16 Dec 2026, replaces 15 Dec). One place for the card, the SOA screens and the statement.
 *
 * Collect shipment, per container type:
 *   Sell / unit, Payable to line / unit (what is paid to the shipping line), Rebate from agent / unit (typed),
 *   Buy / unit = Payable to line − Rebate from agent (worked out, never typed; 0 when that is below 0).
 *   Profit = Sell − Buy. Sell and Buy never go into working out Buy.
 * Prepaid shipment: only Sell and Buy, both typed. Payable to line and the rebate are not used. Profit = Sell − Buy.
 * No field is required: a blank counts as 0 and never blocks a save. The rebate is never more than Payable to line.
 * The database keeps the same rule in SQL 1243 (ff_agent_rates.buy_rate is saved as the worked-out Buy, so every reader still works).
 */

/** The rebate that counts on a collect booking: as typed, never below 0 and never more than Payable to line. */
export const agentRebateUsed = (payableToLine: number | null | undefined, rebate: number | null | undefined) =>
  Math.min(Math.max(rebate ?? 0, 0), Math.max(payableToLine ?? 0, 0))

/** Buy for one unit (or one total). Collect: Payable to line − Rebate from agent, never below 0. Prepaid: the typed Buy. */
export const agentBuy = (payableToLine: number | null | undefined, rebate: number | null | undefined, prepaid: boolean, typedBuy?: number | null) =>
  prepaid ? (typedBuy ?? 0) : Math.max((payableToLine ?? 0) - agentRebateUsed(payableToLine, rebate), 0)

/** Rebate from the agent for one unit (or one total): as typed (capped at Payable to line), 0 on a prepaid shipment. */
export const agentRebate = (payableToLine: number | null | undefined, rebate: number | null | undefined, prepaid: boolean) =>
  prepaid ? 0 : agentRebateUsed(payableToLine, rebate)

/** Profit = Sell − Buy. The rebate is never added on top: Buy already is Payable to line less the rebate. */
export const agentProfit = (sell: number | null | undefined, buy: number | null | undefined) => (sell ?? 0) - (buy ?? 0)

/** Prepaid as the profit engine reads it (SQL 0851, rule R8): the MBL freight terms, else the booking's freight terms. */
export const isPrepaidTerms = (mblTerms: string | null | undefined, freightTerms: string | null | undefined) =>
  ((mblTerms ?? '').trim() || (freightTerms ?? '')) === 'Prepaid'

/** Payable to line of a saved row: the saved figure, else (older rows) buy + rebate when either is filled, else blank. */
export const savedPayableToLine = (row: { buy_rate: number | null; rebate_rate: number | null; line_paid_rate?: number | null }) =>
  row.line_paid_rate !== null && row.line_paid_rate !== undefined
    ? Number(row.line_paid_rate)
    : Number(row.buy_rate ?? 0) + Number(row.rebate_rate ?? 0) > 0 ? Number(row.buy_rate ?? 0) + Number(row.rebate_rate ?? 0) : null

/** One saved row, per unit, read with the 16 Dec rule. Collect: Buy = Payable to line − Rebate. Prepaid: saved Buy, no rebate. */
export const savedAgentRate = (row: { sell_rate: number | null; buy_rate: number | null; rebate_rate: number | null; line_paid_rate?: number | null }, prepaid: boolean) => {
  const paid = savedPayableToLine(row)
  const rebate = agentRebate(paid, Number(row.rebate_rate ?? 0), prepaid)
  return { sell: Number(row.sell_rate ?? 0), paid: prepaid ? null : paid, rebate, buy: agentBuy(paid, Number(row.rebate_rate ?? 0), prepaid, Number(row.buy_rate ?? 0)) }
}

export interface AgentRateRow {
  ff_shipment_id: string; container_type: string; currency: 'USD' | 'INR'; sell_rate: number; buy_rate: number; rebate_rate: number
  line_paid_rate: number | null; saved_qty: number | null
}

/** The agent rate rows of one or more bookings (Admin only on the server). Reads line_paid_rate, or works without it before SQL 0850 is on. */
export async function loadAgentRateRows(shipIds: string[]): Promise<AgentRateRow[]> {
  if (!shipIds.length) return []
  const cols = 'ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty'
  const first = await supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate`).in('ff_shipment_id', shipIds)
  const data = first.error?.code === '42703' ? (await supabase.from('ff_agent_rates').select(cols).in('ff_shipment_id', shipIds)).data : first.data
  return ((data as Partial<AgentRateRow>[] | null) ?? []).map((r) => ({ ...r, line_paid_rate: r.line_paid_rate ?? null } as AgentRateRow))
}

/** Is this booking prepaid (rule R8)? Read from its freight terms. */
export async function loadBookingPrepaid(shipId: string): Promise<boolean> {
  const { data } = await supabase.from('ff_shipments').select('mbl_freight_terms, freight_terms').eq('id', shipId).maybeSingle()
  const t = data as { mbl_freight_terms: string | null; freight_terms: string | null } | null
  return isPrepaidTerms(t?.mbl_freight_terms, t?.freight_terms)
}
