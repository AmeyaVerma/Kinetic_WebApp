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
 * January changes 1 and 2 (Siddharth, formulas approved on 2 Jan 2027; SQL 4082). Final sell = ocean freight + incentive; payable to line = buy + rebate.
 * Ocean freight and incentive are typed; sell_rate keeps the final sell and incentive_rate the part of it that is incentive, so the invoice, the certificate
 * and the SOA read the final sell as before.
 */
type N = number | null | undefined
const r2 = (n: number) => Math.round(n * 100) / 100
/** Final sell of one container; null while neither part is typed. */
export const finalSell = (ocean: N, incentive: N): number | null => ((ocean ?? null) === null && (incentive ?? null) === null ? null : r2((ocean ?? 0) + (incentive ?? 0)))
/** The ocean freight inside a saved final sell; null when none is saved. */
export const oceanOf = (sell: N, incentive: N): number | null => { const o = r2((sell ?? 0) - (incentive ?? 0)); return sell && o > 0 ? o : null }
/** Payable to line = buy + rebate, on every booking; null while there is no buy. */
export const payableToLine = (buy: N, rebate: N): number | null => (buy ? r2(buy + Math.max(rebate ?? 0, 0)) : null)
/** The rebate's name on the rates; with its direction and party when those are set otherwise than the booking's agent. */
export const rebateHead = (dir: RebateDir, partyId: string | null | undefined, partyName?: string | null) => (dir === 'to' || partyId ? rebateLabel(dir, partyName) : 'Rebate')

/** One booking's rebate: direction and party from its rate rows (the screen sets one for the whole booking). */
export const bookingRebate = (rows: { rebate_direction?: string | null; rebate_party_id?: string | null; rebate_rate?: number | null }[]) => {
  const r = rows.find((x) => Number(x.rebate_rate ?? 0) > 0) ?? rows[0]
  return { dir: rebateDirOf(r?.rebate_direction), partyId: r?.rebate_party_id ?? null }
}
