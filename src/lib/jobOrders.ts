/**
 * Job orders to be sent (Ameya, 21 Dec: "add a similar card for Job orders to be sent, in the home and mnr page, job orders need to be
 * sent 11 days before pod eta ... Not applicable to bookings where ... there is no cfs involved"). Pure rules, no database, so the
 * cards and the test agree. Same shape as lib/odexFiling.ts.
 *
 *  - Checked: live RKS sea imports (not test, deleted, a child HBL, cancelled, closed or on hold), as on the Odex card,
 *    and only those whose final place is Nhava Sheva (see needsJobOrder).
 *  - Due 15 days before (Siddharth, 23 Dec; was 11) the ETA at POD (the booking's POD ETA, else its ETA), in India time. It shows from that day on, overdue after it.
 *  - Sent once the Lifecycle step "Job order sent to CFS" (imp_job_order) is ticked or skipped.
 */
export const JOB_ORDER_LEAD_DAYS = 15

/** The Lifecycle step the card waits on. */
export const JOB_ORDER_STEP_CODE = 'imp_job_order'

/**
 * Siddharth, 28 Dec: a job order is sent only where the FPOD is Nhava Sheva (the POD when no FPOD is filled); none for Hazira, Mundra or an ICD.
 * The same test takes the step off the Lifecycle of the others (SQL 4017). Neither place filled yet: the step stays.
 */
export const needsJobOrder = (fpod: string | null | undefined, pod: string | null | undefined): boolean => {
  const last = (fpod ?? '').trim() || (pod ?? '').trim()
  return !last || /nhava *sheva|jawaharlal nehru|\bjnpt\b|\binnsa/i.test(last)
}

export interface JobOrderShip {
  id: string
  ref: string
  type: string
  mode: string
  customer: string
  vessel: string
  voyage: string
  pod: string
  fpod: string
  podPortId: string | null
  fpodPortId: string | null
  /** the ETA at POD as an India-time day (YYYY-MM-DD), or null when not set */
  eta: string | null
  onHold: boolean
  cancelled: boolean
  closed: boolean
}

export interface JobOrderDueRow extends JobOrderShip {
  eta: string
  /** the day the job order should go by (ETA minus 15 days) */
  dueOn: string
  /** days past the due day: 0 = due today */
  late: number
  /** days from today to the ETA (negative once the ETA has passed) */
  toEta: number
}

const addDays = (day: string, n: number): string => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const between = (a: string, b: string): number => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)

/** Bookings that need a job order at all: live sea imports, not on hold, going to Nhava Sheva. */
export const jobOrderChecked = (s: JobOrderShip): boolean =>
  s.type === 'Import' && /^sea/i.test(s.mode) && !s.cancelled && !s.closed && !s.onHold && needsJobOrder(s.fpod, s.pod)

/**
 * The card's rows: checked bookings due today or earlier with no job order sent, most overdue first.
 * `noEta` counts checked, unsent bookings with no ETA at POD (they cannot be judged yet).
 */
export function jobOrdersToSend(ships: JobOrderShip[], sent: Set<string>, today: string): { rows: JobOrderDueRow[]; noEta: number; noEtaShips: { id: string; ref: string }[] } {
  const rows: JobOrderDueRow[] = []
  const noEtaShips: { id: string; ref: string }[] = []
  for (const s of ships) {
    if (!jobOrderChecked(s) || sent.has(s.id)) continue
    if (!s.eta) { noEtaShips.push({ id: s.id, ref: s.ref }); continue }
    const dueOn = addDays(s.eta, -JOB_ORDER_LEAD_DAYS)
    if (dueOn > today) continue
    rows.push({ ...s, eta: s.eta, dueOn, late: between(dueOn, today), toEta: between(today, s.eta) })
  }
  rows.sort((a, b) => b.late - a.late || a.ref.localeCompare(b.ref))
  return { rows, noEta: noEtaShips.length, noEtaShips }
}

/** "Due today", "1 day overdue", "12 days overdue". */
export const jobOrderLateWords = (late: number): string => (late <= 0 ? 'Due today' : `${late} day${late === 1 ? '' : 's'} overdue`)
