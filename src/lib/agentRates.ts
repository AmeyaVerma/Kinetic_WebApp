import { supabase } from './supabaseClient'

/**
 * Agent rates (Siddharth, 16 Dec 2026). One place for the card, the SOA screens and the statement.
 *
 * Every figure is typed; nothing is filled in by the system.
 * Collect shipment, per container type: Sell / unit, Buy / unit, Payable to line / unit, Rebate from agent / unit, all typed.
 *   Check (never a block): Buy should equal Payable to line − Rebate from agent; a row where it does not is flagged with the expected Buy.
 *   Profit = Sell − Buy (the typed Buy).
 * Prepaid shipment: only Sell and Buy. Payable to line and the rebate are not used. Profit = Sell − Buy.
 * No field is required: a blank counts as 0 and never blocks a save.
 * The database keeps every figure as typed from SQL 1243 on (the 0850/1164 trigger that worked the rebate out is removed).
 */

/** Rebate from the agent for one unit (or one total): as typed, never below 0; 0 on a prepaid shipment. */
export const agentRebate = (rebate: number | null | undefined, prepaid: boolean) => (prepaid ? 0 : Math.max(rebate ?? 0, 0))

/** Profit = Sell − Buy. The rebate is never added on top. */
export const agentProfit = (sell: number | null | undefined, buy: number | null | undefined) => (sell ?? 0) - (buy ?? 0)

/**
 * The Buy check on a collect row: null when there is nothing to check (prepaid, or Payable to line blank) or Buy matches
 * Payable to line − Rebate; otherwise the Buy that would match.
 */
export const buyMismatch = (buy: number | null | undefined, payableToLine: number | null | undefined, rebate: number | null | undefined, prepaid: boolean) => {
  if (prepaid || payableToLine === null || payableToLine === undefined) return null
  const expected = Math.round((payableToLine - (rebate ?? 0)) * 100) / 100
  return Math.abs((buy ?? 0) - expected) < 0.005 ? null : expected
}

/** Prepaid as the profit engine reads it (SQL 0851, rule R8): the MBL freight terms, else the booking's freight terms. */
export const isPrepaidTerms = (mblTerms: string | null | undefined, freightTerms: string | null | undefined) =>
  ((mblTerms ?? '').trim() || (freightTerms ?? '')) === 'Prepaid'

/** Payable to line of a saved row: the saved figure, else (older rows) buy + rebate when a rebate was saved, else blank. */
export const savedPayableToLine = (row: { buy_rate: number | null; rebate_rate: number | null; line_paid_rate?: number | null }) =>
  row.line_paid_rate !== null && row.line_paid_rate !== undefined
    ? Number(row.line_paid_rate)
    : Number(row.rebate_rate ?? 0) > 0 ? Number(row.buy_rate ?? 0) + Number(row.rebate_rate) : null

/** One saved row, per unit, as typed. Prepaid: no Payable to line and no rebate. */
export const savedAgentRate = (row: { sell_rate: number | null; buy_rate: number | null; rebate_rate: number | null; line_paid_rate?: number | null }, prepaid: boolean) => ({
  sell: Number(row.sell_rate ?? 0), buy: Number(row.buy_rate ?? 0),
  paid: prepaid ? null : savedPayableToLine(row), rebate: agentRebate(Number(row.rebate_rate ?? 0), prepaid),
})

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
