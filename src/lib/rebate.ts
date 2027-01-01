/** SQL 1975 rebate rules, kept free of imports so the tests can load them (see lib/agentRates for the whole story). */

export type RebateDir = 'from' | 'to'
export const rebateDirOf = (v: string | null | undefined): RebateDir => (v === 'to' ? 'to' : 'from')

/** "Rebate from agent", "Rebate from Maersk", "Rebate to ABC Traders". */
export const rebateLabel = (dir: RebateDir, partyName?: string | null) =>
  `Rebate ${dir === 'to' ? 'to' : 'from'} ${partyName?.trim() || (dir === 'to' ? 'party' : 'agent')}`

/** The part of a rebate the booking's agent owes us: From, and the party blank or the agent's own party (as SQL agent_side_rebate). */
export const agentSideRebate = (rebate: number, dir: string | null | undefined, partyId: string | null | undefined, agentPartyId: string | null | undefined) =>
  rebateDirOf(dir) === 'to' ? 0 : !partyId || (!!agentPartyId && partyId === agentPartyId) ? rebate : 0

/**
 * 1 Jan 2027 (Siddharth): "in a sell have 2 columns Ocean freight and Incentive, this incentive plus ocean freight will be the final sell";
 * "payable to line will be final sell - incentive + rebate". The ocean freight and the incentive are typed; sell_rate keeps the final sell and
 * incentive_rate the part of it that is incentive, so the invoice, the certificate and the SOA read the final sell as before.
 */
type N = number | null | undefined
const r2 = (n: number) => Math.round(n * 100) / 100
/** Final sell of one container; null while neither part is typed. */
export const finalSell = (ocean: N, incentive: N): number | null => ((ocean ?? null) === null && (incentive ?? null) === null ? null : r2((ocean ?? 0) + (incentive ?? 0)))
/** The ocean freight inside a saved final sell; null when none is saved. */
export const oceanOf = (sell: N, incentive: N): number | null => { const o = r2((sell ?? 0) - (incentive ?? 0)); return sell && o > 0 ? o : null }
/** Payable to line = final sell − incentive + rebate, which is the ocean freight plus the rebate; null while there is no ocean freight. */
export const payableToLine = (ocean: N, rebate: N): number | null => (ocean ? r2(ocean + Math.max(rebate ?? 0, 0)) : null)
/** The rebate's name on the rates: "Rebate to agent", or with its direction and party when those are set otherwise. */
export const rebateHead = (dir: RebateDir, partyId: string | null | undefined, partyName?: string | null) => (dir === 'to' || partyId ? rebateLabel(dir, partyName) : 'Rebate to agent')

/** One booking's rebate: direction and party from its rate rows (the screen sets one for the whole booking). */
export const bookingRebate = (rows: { rebate_direction?: string | null; rebate_party_id?: string | null; rebate_rate?: number | null }[]) => {
  const r = rows.find((x) => Number(x.rebate_rate ?? 0) > 0) ?? rows[0]
  return { dir: rebateDirOf(r?.rebate_direction), partyId: r?.rebate_party_id ?? null }
}
