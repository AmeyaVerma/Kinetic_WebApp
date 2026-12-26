/**
 * Shipments to be filed on Odex (Ameya, 21 Dec: "make card for Shipments to be filed on odex, it should be 11 days prior POD eta and
 * should be there till the lifecycle step is clicked on"). Pure rules, no database, so the cards and the test agree.
 *
 *  - Checked: live RKS sea imports (not test, deleted, a child HBL, cancelled, closed or on hold), the same set the freight card checks.
 *  - Due 11 days before the ETA at POD (the booking's POD ETA, else its ETA), in India time. It shows from that day on, overdue after it.
 *  - Filed once the Lifecycle step "Filed on Odex" (imp_odex_filing, SQL 2420) is ticked or skipped. A booking whose DO request was
 *    already raised, or whose DO was received or released to the CHA, counts as filed too: those steps come after the filing.
 */
export const ODEX_LEAD_DAYS = 11

/** The Lifecycle step the card waits on. */
export const ODEX_STEP_CODE = 'imp_odex_filing'
/** Steps that need the Odex filing done first, so a tick on any of them also takes the booking off the card. */
export const ODEX_DONE_CODES = [ODEX_STEP_CODE, 'imp_odex', 'imp_do_received', 'imp_do_release_cha']

export interface OdexShip {
  id: string
  ref: string
  type: string
  mode: string
  customer: string
  vessel: string
  voyage: string
  pod: string
  /** the ETA at POD as an India-time day (YYYY-MM-DD), or null when not set */
  eta: string | null
  onHold: boolean
  cancelled: boolean
  closed: boolean
}

export interface OdexDueRow extends OdexShip {
  eta: string
  /** the day it should be filed by (ETA minus 11 days) */
  dueOn: string
  /** days past the due day: 0 = due today */
  late: number
  /** days from today to the ETA (negative once the ETA has passed) */
  toEta: number
}

const addDays = (day: string, n: number): string => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const between = (a: string, b: string): number => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)

/** Bookings that need an Odex filing at all: live sea imports, not on hold. */
export const odexChecked = (s: OdexShip): boolean =>
  s.type === 'Import' && /^sea/i.test(s.mode) && !s.cancelled && !s.closed && !s.onHold

/**
 * The card's rows: checked bookings due today or earlier and not filed, most overdue first.
 * `noEta` counts checked, unfiled bookings with no ETA at POD (they cannot be judged yet).
 */
export function odexToFile(ships: OdexShip[], filed: Set<string>, today: string): { rows: OdexDueRow[]; noEta: number; noEtaShips: { id: string; ref: string }[] } {
  const rows: OdexDueRow[] = []
  const noEtaShips: { id: string; ref: string }[] = []
  for (const s of ships) {
    if (!odexChecked(s) || filed.has(s.id)) continue
    if (!s.eta) { noEtaShips.push({ id: s.id, ref: s.ref }); continue }
    const dueOn = addDays(s.eta, -ODEX_LEAD_DAYS)
    if (dueOn > today) continue
    rows.push({ ...s, eta: s.eta, dueOn, late: between(dueOn, today), toEta: between(today, s.eta) })
  }
  rows.sort((a, b) => b.late - a.late || a.ref.localeCompare(b.ref))
  return { rows, noEta: noEtaShips.length, noEtaShips }
}

/** "Due today", "1 day overdue", "12 days overdue". */
export const odexLateWords = (late: number): string => (late <= 0 ? 'Due today' : `${late} day${late === 1 ? '' : 's'} overdue`)
