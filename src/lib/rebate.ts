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
 * The Buy check on a collect row: null when there is nothing to check (prepaid, or Payable to line blank) or Buy matches
 * Payable to line − Rebate (From) or Payable to line + Rebate (To); otherwise the Buy that would match.
 */
export const buyMismatch = (buy: number | null | undefined, payableToLine: number | null | undefined, rebate: number | null | undefined, prepaid: boolean, dir: RebateDir = 'from') => {
  if (prepaid || payableToLine === null || payableToLine === undefined) return null
  const expected = Math.round((payableToLine + (dir === 'to' ? 1 : -1) * (rebate ?? 0)) * 100) / 100
  return Math.abs((buy ?? 0) - expected) < 0.005 ? null : expected
}

/** One booking's rebate: direction and party from its rate rows (the screen sets one for the whole booking). */
export const bookingRebate = (rows: { rebate_direction?: string | null; rebate_party_id?: string | null; rebate_rate?: number | null }[]) => {
  const r = rows.find((x) => Number(x.rebate_rate ?? 0) > 0) ?? rows[0]
  return { dir: rebateDirOf(r?.rebate_direction), partyId: r?.rebate_party_id ?? null }
}
