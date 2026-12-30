/**
 * IGM to be filed (Siddharth, 28 Dec: "need a card for IGM to be filed for Import nvocc bookings arriving within 4 days and less or arrived").
 * Pure rules, no database, so the card and the test agree. Kinetic NVOCC imports.
 *
 *  - Shown from 4 days before the ETA at POD, and for as long as it is not filed after that. A booking marked arrived counts with any ETA.
 *  - Filed once the Lifecycle step "IGM filed by the surveyor" is ticked or the IGM number is on the booking.
 *  - Not shown: cross trades (no Indian IGM), bookings on hold, and those already delivered, whose cargo has left customs.
 *  - Red from 1 day before the ETA, amber before that. With no ETA nothing can be counted, so those are named on a line of their own.
 */
export const IGM_SHOW_DAYS = 4
export const IGM_RED_DAYS = 1
export const IGM_STEP = 'lc_igm_filed'

export interface IgmShip { id: string; ref: string; importing: boolean; crossTrade: boolean; held: boolean; /** 0 Booked .. 5 Arrived, 6 Delivered (klStages) */ stage: number; eta: string | null; ticked: boolean; igmNo: string | null }
export interface IgmRow { id: string; /** days from today to the ETA, negative once it has passed, null when not set */ toEta: number | null; arrived: boolean; red: boolean }

const between = (a: string, b: string): number => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)
export const igmFiled = (s: Pick<IgmShip, 'ticked' | 'igmNo'>): boolean => s.ticked || !!s.igmNo?.trim()

export function igmDue(ships: IgmShip[], today: string): { rows: IgmRow[]; noEta: { id: string; ref: string }[] } {
  const rows: IgmRow[] = [], noEta: { id: string; ref: string }[] = []
  for (const s of ships) {
    if (!s.importing || s.crossTrade || s.held || s.stage >= 6 || igmFiled(s)) continue
    const arrived = s.stage === 5, toEta = s.eta ? between(today, s.eta.slice(0, 10)) : null
    if (!arrived && toEta === null) { noEta.push({ id: s.id, ref: s.ref }); continue }
    if (!arrived && toEta! > IGM_SHOW_DAYS) continue
    rows.push({ id: s.id, toEta, arrived, red: arrived || toEta! <= IGM_RED_DAYS })
  }
  // arrived first, then the one due next
  const at = (r: IgmRow) => (r.arrived ? -1000 + (r.toEta ?? 0) : r.toEta!)
  return { rows: rows.sort((a, b) => at(a) - at(b)), noEta }
}

/** "Arrives in 2 days", "Arrives today", "Arrived", or "ETA passed 3 days ago" while nobody has marked it arrived. */
export function igmWords(r: Pick<IgmRow, 'toEta' | 'arrived'>): string {
  const n = r.toEta, days = (x: number) => `${x} day${x === 1 ? '' : 's'}`
  if (r.arrived) return n !== null && n < 0 ? `Arrived, ETA was ${days(-n)} ago` : 'Arrived'
  if (n === null) return 'ETA not set'
  return n < 0 ? `ETA passed ${days(-n)} ago` : n === 0 ? 'Arrives today' : n === 1 ? 'Arrives tomorrow' : `Arrives in ${days(n)}`
}

/** What is wrong with an IGM number, or null: it is digits only, as customs gives it. */
export const igmNoProblem = (v: string | null | undefined): string | null => (!v?.trim() || /^\d{3,10}$/.test(v.trim()) ? null : /^\d+$/.test(v.trim()) ? 'Check this IGM number: it is usually 7 digits.' : 'An IGM number has digits only.')
/** What is wrong with an IGM date, or null: still to come, or years ago. */
export function igmDateProblem(date: string | null | undefined, today: string): string | null {
  const d = date?.slice(0, 10)
  if (!d) return null
  return d > today ? 'This IGM date is still to come.' : between(d, today) > 366 ? 'This IGM date is more than a year ago. Check the year.' : null
}
/** Said, never a stop: an IGM is sometimes filed before the ship leaves the last port. */
export const igmDateNote = (date: string | null | undefined, etd: string | null | undefined): string | null => (date && etd && date.slice(0, 10) < etd.slice(0, 10) ? `Before the ship sailed (${etd.slice(8, 10)}/${etd.slice(5, 7)}/${etd.slice(0, 4)}). Check the date.` : null)
