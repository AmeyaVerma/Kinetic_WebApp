/** Pure rules for change 7 (roll-overs), kept apart from the database calls so tests can run them offline. */
/**
 * Change 7 (Siddharth 19 Dec, "Go with this"): roll-overs on Kinetic NVOCC bookings, at POL loading or at transhipment, with
 * the reason (Customer, or Line/Agent) and a comment. Saved in kl_rollovers by kl_roll_over (SQL 1710), which also moves the
 * booking to the new vessel and ETA. Several roll-overs on one booking are all kept.
 */
export type RollGroup = 'Customer' | 'Line/Agent'
export const ROLL_REASONS: Record<RollGroup, string[]> = {
  Customer: ['Cargo not ready', 'Documents late', 'Customs hold'],
  'Line/Agent': ['No space', 'Overbooking', 'Port omission', 'No equipment'],
}

export interface Rollover {
  id: string
  bookingId: string
  legIndex: number
  atKind: 'POL' | 'Transhipment'
  atPort: string | null
  oldVessel: string | null
  oldVoyage: string | null
  oldEta: string | null
  newVessel: string
  newVoyage: string | null
  newEtd: string | null
  newEta: string | null
  reasonGroup: RollGroup
  reason: string
  comment: string | null
  daysAdded: number | null
  direction: string | null
  shippingLine: string | null
  agentId: string | null
  rolledOn: string
  byName: string | null
}

export interface RollInput {
  bookingId: string
  legIndex: number
  atKind: 'POL' | 'Transhipment'
  atPort: string
  newVessel: string
  newVesselId: string | null
  newVoyage: string
  newEtd: string | null
  newEta: string | null
  reasonGroup: RollGroup
  reason: string
  comment: string
  byName: string
}

/** What is wrong with the form, in words for the person, or null when it can be saved. */
export function rollProblem(f: Pick<RollInput, 'newVessel' | 'reason' | 'reasonGroup' | 'atKind' | 'atPort' | 'newEtd' | 'newEta'>): string | null {
  if (!f.newVessel.trim()) return 'Pick the new vessel.'
  if (!f.reason.trim()) return 'Pick the reason.'
  if (f.atKind === 'Transhipment' && !f.atPort.trim()) return 'Type the transhipment port.'
  if (f.newEtd && f.newEta && f.newEta < f.newEtd) return 'The new ETA at POD is before the new ETD.'
  return null
}

/** "MSC Anna 214W to MSC Bella 220W": the vessel change in one line. */
export const vesselChange = (r: Pick<Rollover, 'oldVessel' | 'oldVoyage' | 'newVessel' | 'newVoyage'>) =>
  `${[r.oldVessel, r.oldVoyage].filter(Boolean).join(' ') || 'No vessel'} to ${[r.newVessel, r.newVoyage].filter(Boolean).join(' ')}`

/** "+7 days", "2 days earlier", "Same day", or '' when either ETA was missing */
export const daysWord = (d: number | null) => (d == null ? '' : d === 0 ? 'Same day' : d > 0 ? `+${d} day${d === 1 ? '' : 's'}` : `${-d} day${d === -1 ? '' : 's'} earlier`)

export interface RollGroupRow { name: string; count: number; customer: number; lineAgent: number; days: number; avgDays: number | null }

/** The report: roll-overs grouped by agent, line, port or reason, with total and average days added (unknown days left out of the average). */
export function rollupBy(rows: Rollover[], key: (r: Rollover) => string): RollGroupRow[] {
  const m = new Map<string, { count: number; customer: number; lineAgent: number; days: number; withDays: number }>()
  for (const r of rows) {
    const k = key(r) || 'Not set'
    const g = m.get(k) ?? { count: 0, customer: 0, lineAgent: 0, days: 0, withDays: 0 }
    g.count += 1
    if (r.reasonGroup === 'Customer') g.customer += 1
    else g.lineAgent += 1
    if (r.daysAdded != null) { g.days += r.daysAdded; g.withDays += 1 }
    m.set(k, g)
  }
  return [...m.entries()]
    .map(([name, g]) => ({ name, count: g.count, customer: g.customer, lineAgent: g.lineAgent, days: g.days, avgDays: g.withDays ? Math.round((g.days / g.withDays) * 10) / 10 : null }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}
