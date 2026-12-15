import { supabase } from './supabaseClient'

/**
 * Agent rates formula (Siddharth, 15 Dec 2026). One place for the card, the SOA screens and the statement.
 *
 * Collect shipment, per container type:
 *   Sell / unit, Buy / unit (the rate agreed with the agent), Payable to line / unit (what is paid to the shipping line),
 *   Rebate from agent / unit = Payable to line − Buy, never below 0 (worked out, not typed).
 *   Profit = Sell − Buy. Check: Sell − Payable to line + Rebate = Profit (when Payable to line is at least Buy).
 * Prepaid shipment: only Sell and Buy. Payable to line and the rebate are not used. Profit = Sell − Buy.
 * No field is required: a blank counts as 0 and never blocks a save. A blank Payable to line means no rebate.
 * The database works the same rule out in SQL 1164 (agent_rate_rebate).
 */

/** Rebate from the agent for one unit (or one total): Payable to line − Buy, 0 when that is 0 or less, 0 on a prepaid shipment. */
export const agentRebate = (buy: number | null | undefined, payableToLine: number | null | undefined, prepaid: boolean) =>
  prepaid || payableToLine === null || payableToLine === undefined ? 0 : Math.max(payableToLine - (buy ?? 0), 0)

/** Profit = Sell − Buy. The rebate is never added on top: it is the line's money coming back, already inside Buy. */
export const agentProfit = (sell: number | null | undefined, buy: number | null | undefined) => (sell ?? 0) - (buy ?? 0)

/** Prepaid as the profit engine reads it (SQL 0851, rule R8): the MBL freight terms, else the booking's freight terms. */
export const isPrepaidTerms = (mblTerms: string | null | undefined, freightTerms: string | null | undefined) =>
  ((mblTerms ?? '').trim() || (freightTerms ?? '')) === 'Prepaid'

/** Payable to line of a saved row: the saved figure, else (older rows) buy + rebate when a rebate was typed, else blank. */
export const savedPayableToLine = (row: { buy_rate: number | null; rebate_rate: number | null; line_paid_rate?: number | null }) =>
  row.line_paid_rate !== null && row.line_paid_rate !== undefined
    ? Number(row.line_paid_rate)
    : Number(row.rebate_rate ?? 0) > 0 ? Number(row.buy_rate ?? 0) + Number(row.rebate_rate) : null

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
