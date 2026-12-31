/**
 * Freight invoices not raised (Ameya, 21 Dec: "Freight invoices for a shipment should be raised and sent to customer 11 days before
 * vessel eta at pod, in not raised it should show us"). Pure rules, no database, so the card and the test agree.
 *
 *  - A booking's freight invoice is raised once it has a live sales invoice (Proforma or Tax Invoice, not deleted, cancelled or void)
 *    with a freight line: a line whose name says "freight" (Ocean freight, Sea freight, Air freight), not the INR "Freight certificate".
 *    That is the same test the DSR's ocean freight invoice date uses.
 *  - It is due 15 days before (Siddharth, 23 Dec; was 11) the ETA at POD (the booking's POD ETA, else its ETA), in India time.
 *  - Checked: live bookings (not test, deleted, a child HBL, cancelled, closed or on hold) with an ETA. An import on Prepaid HBL terms
 *    is left out: its freight is paid at origin, so there is no freight invoice to raise here.
 */
export const FREIGHT_LEAD_DAYS = 15
/** Taken off the list by Siddharth, 31 Dec: RKSF2627000054, by booking id. The booking itself is not changed. */
export const FREIGHT_NOT_ASKED: ReadonlySet<string> = new Set(['ab95a2ba-9f9c-46e7-b3de-70e026e67302'])

/** Lifecycle steps that say the freight invoice went to the customer (Ameya, 21 Dec: the booking stays on the card until this step is ticked or skipped; an invoice alone does not count). */
export const FREIGHT_STEP_CODES = ['imp_cust_freight_inv', 'exp_freight_invoice']

export const isFreightLine = (particulars: string | null | undefined): boolean => {
  const p = String(particulars ?? '')
  return /freight/i.test(p) && !/certificate/i.test(p)
}

export interface FreightShip {
  id: string
  ref: string
  type: string
  customer: string
  vessel: string
  voyage: string
  pod: string
  /** the ETA at POD as an India-time day (YYYY-MM-DD), or null when not set */
  eta: string | null
  hblTerms: string | null
  onHold: boolean
  cancelled: boolean
  closed: boolean
}

export interface FreightDueRow extends FreightShip {
  eta: string
  /** the day the freight invoice should have gone (ETA minus 15 days) */
  dueOn: string
  /** days past the due day: 0 = due today */
  late: number
  /** days from today to the ETA (negative once the ETA has passed) */
  toEta: number
  /** a proforma or tax invoice for it is in the ERP already; its Lifecycle step is still open, so the line stays */
  made?: boolean
}

const addDays = (day: string, n: number): string => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const between = (a: string, b: string): number => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)

/** Bookings that should be checked at all (live, not on hold, freight billed here). */
export const freightChecked = (s: FreightShip): boolean =>
  !s.cancelled && !s.closed && !s.onHold && !(s.type === 'Import' && String(s.hblTerms ?? '').toLowerCase() === 'prepaid')

/**
 * The card's rows: checked bookings whose freight invoice is due today or earlier and not raised, most overdue first.
 * `noEta` counts checked bookings with no freight invoice and no ETA (they cannot be judged yet).
 */
export function freightNotRaised(ships: FreightShip[], raised: Set<string>, today: string): { rows: FreightDueRow[]; noEta: number; noEtaShips: { id: string; ref: string }[] } {
  const rows: FreightDueRow[] = []
  const noEtaShips: { id: string; ref: string }[] = []
  for (const s of ships) {
    if (!freightChecked(s) || raised.has(s.id) || FREIGHT_NOT_ASKED.has(s.id)) continue
    if (!s.eta) { noEtaShips.push({ id: s.id, ref: s.ref }); continue }
    const dueOn = addDays(s.eta, -FREIGHT_LEAD_DAYS)
    if (dueOn > today) continue
    rows.push({ ...s, eta: s.eta, dueOn, late: between(dueOn, today), toEta: between(today, s.eta) })
  }
  rows.sort((a, b) => b.late - a.late || a.ref.localeCompare(b.ref))
  return { rows, noEta: noEtaShips.length, noEtaShips }
}

/** "Due today", "1 day overdue", "12 days overdue". */
export const lateWords = (late: number): string => (late <= 0 ? 'Due today' : `${late} day${late === 1 ? '' : 's'} overdue`)
