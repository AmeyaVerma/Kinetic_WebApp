/**
 * HBL or MBL not received yet (Siddharth, 28 Dec: "make a card and a filter for MBL or HBL not received yet ... only for shipments which have not
 * gotten the HBL and MBL yet and are going to sail in 3 days or less or have sailed"). Pure rules, no database, so the card on Home, the list on
 * Bookings and the test agree. Freight bookings of RKS and Kinetic.
 *
 *  - Checked: live sea bookings, import and export (not closed, cancelled or on hold).
 *  - Shown from 3 days before the ETD at POL, and for as long as one of the two is missing after sailing. A booking marked sailed counts with any ETD.
 *  - A BL is received once its number is on the booking, or its draft or final copy is in Documents.
 *  - Red from less than 2 days before the ETD (the HBL and MBL details should be in hand 2 days before sailing), amber before that.
 */
export const BL_SHOW_DAYS = 3
export const BL_READY_DAYS = 2
/** Taken off the list by Siddharth, 31 Dec: RKSF2627000040 and RKSF2627000042, by booking id. The bookings themselves are not changed. */
export const BL_NOT_ASKED: ReadonlySet<string> = new Set(['29d88a83-e2ae-4bac-a158-6aa1e73410e1', '1d09168b-c1d8-4d56-933c-832e356c5690'])
/** The document slots that count as received. */
export const BL_SLOTS = ['HBL', 'HBL_DRAFT', 'MBL', 'MBL_DRAFT']

export interface BlShip {
  id: string
  hbl: string
  mbl: string
  sea: boolean
  /** open, and not cancelled */
  live: boolean
  onHold: boolean
  /** marked on board, arrived or later */
  sailed: boolean
  /** the ETD at POL as an India-time day (YYYY-MM-DD), or null when not set */
  etd: string | null
}
export type BlMissing = 'HBL and MBL' | 'HBL' | 'MBL'
export interface BlNotInRow { missing: BlMissing; /** days from today to the ETD, negative once it has passed, null when not set */ toEtd: number | null; sailed: boolean; red: boolean }

const between = (a: string, b: string): number => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)

/** Which of the two is missing, or null when both are in. */
export function blMissing(s: Pick<BlShip, 'hbl' | 'mbl'>, files: ReadonlySet<string> | undefined): BlMissing | null {
  const h = !!s.hbl.trim() || !!files?.has('HBL') || !!files?.has('HBL_DRAFT')
  const m = !!s.mbl.trim() || !!files?.has('MBL') || !!files?.has('MBL_DRAFT')
  return h && m ? null : !h && !m ? 'HBL and MBL' : h ? 'MBL' : 'HBL'
}

/** The bookings to show, the ones on hold left out, and the ones with no ETD that cannot be checked, each by booking id. */
export function blNotIn(ships: BlShip[], files: ReadonlyMap<string, ReadonlySet<string>>, today: string): { rows: Map<string, BlNotInRow>; hold: string[]; noEtd: string[] } {
  const rows = new Map<string, BlNotInRow>(), hold: string[] = [], noEtd: string[] = []
  for (const s of ships) {
    if (!s.sea || !s.live || BL_NOT_ASKED.has(s.id)) continue
    const missing = blMissing(s, files.get(s.id))
    if (!missing) continue
    const toEtd = s.etd ? between(today, s.etd) : null
    if (!s.sailed && toEtd === null) { if (!s.onHold) noEtd.push(s.id); continue }
    if (!s.sailed && toEtd! > BL_SHOW_DAYS) continue
    if (s.onHold) { hold.push(s.id); continue }
    rows.set(s.id, { missing, toEtd, sailed: s.sailed, red: s.sailed || toEtd! < BL_READY_DAYS })
  }
  return { rows, hold, noEtd }
}

/** "Sails in 2 days", "Sails today", "Sailed 5 days ago", or "ETD passed 5 days ago" while nobody has marked it sailed. */
export function sailWords(r: Pick<BlNotInRow, 'toEtd' | 'sailed'>): string {
  const n = r.toEtd, days = (x: number) => `${x} day${x === 1 ? '' : 's'}`
  if (r.sailed) return n !== null && n < 0 ? `Sailed ${days(-n)} ago` : 'Sailed'
  if (n === null) return 'ETD not set'
  return n < 0 ? `ETD passed ${days(-n)} ago` : n === 0 ? 'Sails today' : n === 1 ? 'Sails tomorrow' : `Sails in ${days(n)}`
}
