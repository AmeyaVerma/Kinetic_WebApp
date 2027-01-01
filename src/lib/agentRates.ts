import { supabase } from './supabaseClient'
import { payableToLine, rebateDirOf, type RebateDir } from './rebate'

export { agentSideRebate, bookingRebate, finalSell, oceanOf, payableToLine, rebateDirOf, rebateHead, rebateLabel, type RebateDir } from './rebate'

/**
 * Agent rates, per container type. One place for the card, the SOA screens and the statement. Admins only, by the database.
 * January changes 1 to 3 (Siddharth, 2 Jan 2027, SQL 4082): ocean freight and incentive are typed and together are the final sell; the buy is typed once and
 * then locked for everyone; the rebate is typed; payable to line = buy + rebate, worked out by the database. Profit = final sell − incentive − buy.
 * The rebate has a direction and a party (SQL 1975): only a From rebate with no party, or the agent's own, is money the agent owes us, and on a Prepaid
 * booking it does not go on the agent's SOA.
 */

/** Rebate from the agent for one unit (or one total): as typed, never below 0; 0 on a prepaid shipment. */
export const agentRebate = (rebate: number | null | undefined, prepaid: boolean) => (prepaid ? 0 : Math.max(rebate ?? 0, 0))

/** Profit = Sell − Buy − Incentive (2270). The rebate is never added on top. */
export const agentProfit = (sell: number | null | undefined, buy: number | null | undefined, incentive?: number | null) => (sell ?? 0) - (buy ?? 0) - (incentive ?? 0)

/** Prepaid as the profit engine reads it (SQL 0851, rule R8): the MBL freight terms, else the booking's freight terms. */
export const isPrepaidTerms = (mblTerms: string | null | undefined, freightTerms: string | null | undefined) =>
  ((mblTerms ?? '').trim() || (freightTerms ?? '')) === 'Prepaid'

/**
 * Prepaid or collect for one booking, as the SOA shows it (Ameya, 20 Dec): HBL and MBL collect = Collect; HBL collect and MBL prepaid = Prepaid.
 * Same test as the money (isPrepaidTerms: MBL terms, else the booking's terms), so a Prepaid tag always means Sell and Buy only.
 * MBL terms (and the booking's terms) blank: 'Not set', even when the HBL is filled, because the MBL decides the money.
 */
export type FreightKind = 'Prepaid' | 'Collect' | 'Not set'
export const freightKind = (t: { hbl_freight_terms?: string | null; mbl_freight_terms?: string | null; freight_terms?: string | null }): FreightKind => {
  if (isPrepaidTerms(t.mbl_freight_terms, t.freight_terms)) return 'Prepaid'
  // the MBL decides (with the booking's own terms when the MBL is blank), as for the money
  return ((t.mbl_freight_terms ?? '').trim() || (t.freight_terms ?? '').trim()) === 'Collect' ? 'Collect' : 'Not set'
}

/** One saved row, per unit. Prepaid: no rebate from the agent. */
export const savedAgentRate = (row: { sell_rate: number | null; buy_rate: number | null; rebate_rate: number | null; line_paid_rate?: number | null; incentive_rate?: number | null }, prepaid: boolean) => ({
  sell: Number(row.sell_rate ?? 0), buy: Number(row.buy_rate ?? 0), incentive: Math.max(Number(row.incentive_rate ?? 0), 0),
  paid: payableToLine(Number(row.buy_rate ?? 0), Number(row.rebate_rate ?? 0)), rebate: agentRebate(Number(row.rebate_rate ?? 0), prepaid),
})

export interface AgentRateRow {
  ff_shipment_id: string; container_type: string; currency: 'USD' | 'INR'; sell_rate: number; buy_rate: number; rebate_rate: number
  line_paid_rate: number | null; saved_qty: number | null
  /** SQL 1975; 'from' and null on a server without it */
  rebate_direction: RebateDir; rebate_party_id: string | null
  /** SQL 2270; 0 on a server without it */
  incentive_rate: number
}

/** Display names of parties by id (for the rebate party). */
export async function loadPartyNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))]
  if (!want.length) return new Map()
  const { data } = await supabase.from('parties').select('id, display_name, legal_name').in('id', want)
  return new Map(((data as { id: string; display_name: string | null; legal_name: string | null }[] | null) ?? []).map((p) => [p.id, p.display_name || p.legal_name || '']))
}

/** The agent rate rows of one or more bookings (Admin only on the server). Reads line_paid_rate, or works without it before SQL 0850 is on. */
export async function loadAgentRateRows(shipIds: string[]): Promise<AgentRateRow[]> {
  if (!shipIds.length) return []
  const cols = 'ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty'
  const withInc = await supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate, ${REBATE_COLS}, ${INCENTIVE_COL}`).in('ff_shipment_id', shipIds)
  const first = withInc.error?.code === '42703' ? await supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate, ${REBATE_COLS}`).in('ff_shipment_id', shipIds) : withInc
  const data = first.error?.code === '42703'
    ? ((await supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate`).in('ff_shipment_id', shipIds)).data
      ?? (await supabase.from('ff_agent_rates').select(cols).in('ff_shipment_id', shipIds)).data)
    : first.data
  return ((data as Partial<AgentRateRow>[] | null) ?? []).map((r) => ({ ...r, line_paid_rate: r.line_paid_rate ?? null, rebate_direction: rebateDirOf(r.rebate_direction), rebate_party_id: r.rebate_party_id ?? null, incentive_rate: Math.max(Number(r.incentive_rate ?? 0), 0) } as AgentRateRow))
}

/** The rebate columns from SQL 1975 (direction and party); readers fall back without them before 1975 is on. */
export const REBATE_COLS = 'rebate_direction, rebate_party_id'
/** The incentive column from SQL 2270; readers fall back without it before 2270 is on. */
export const INCENTIVE_COL = 'incentive_rate'

/** Is this booking prepaid (rule R8)? Read from its freight terms. */
export async function loadBookingPrepaid(shipId: string): Promise<boolean> {
  const { data } = await supabase.from('ff_shipments').select('mbl_freight_terms, freight_terms').eq('id', shipId).maybeSingle()
  const t = data as { mbl_freight_terms: string | null; freight_terms: string | null } | null
  return isPrepaidTerms(t?.mbl_freight_terms, t?.freight_terms)
}
