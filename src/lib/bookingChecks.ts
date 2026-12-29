import { fmtDate } from './dates'
import { daysBetween, farDate } from './bookingDates'

/**
 * Checks on a booking, said on the form before Save. SQL 4040 refuses the impossible ones too. "Problem" stops the save, "note" is an amber line and stops nothing.
 * Only a value being changed is judged, so an old odd value never stops another change. Pure functions; tests/booking/checks.test.mjs.
 */
const day = (v: unknown): string => String(v ?? '').slice(0, 10)

export const LONG_TRANSIT = 90, MAX_TRANSIT = 180
/** More than 180 days on the water: a wrong year. */
export function transitProblem(etd: unknown, eta: unknown): string | null {
  const a = day(etd), b = day(eta), n = a && b ? daysBetween(a, b) : 0
  return n > MAX_TRANSIT ? `ETA (${fmtDate(b)}) is ${n} days after ETD (${fmtDate(a)}). Check the year.` : null
}
/** 91 to 180 days: possible, so only said. */
export function transitNote(etd: unknown, eta: unknown): string | null {
  const a = day(etd), b = day(eta), n = a && b ? daysBetween(a, b) : 0
  return n > LONG_TRANSIT && n <= MAX_TRANSIT ? `ETA is ${n} days after ETD. Check the dates.` : null
}

/** Packages: a whole number from 1. Freight also takes words after the number ("500 cartons"); NVOCC takes the number only. */
export function packagesProblem(v: string | number | null | undefined, words = false): string | null {
  const t = String(v ?? '').trim()
  if (!t) return null
  const ok = words ? /[1-9]/.test(t) && !/^-/.test(t) && !/^\d+\.\d{1,2}$/.test(t) : /^\d{1,7}$/.test(t) && Number(t) >= 1
  return ok ? null : `Packages must be a whole number, 1 or more${words ? '' : ', without commas or words'}.`
}

type Leg = { etdOrigin?: string | null; etaDestination?: string | null; plannedSiCutoff?: string | null; plannedCyCutoff?: string | null; plannedVgmCutoff?: string | null }
/** The amber lines under the dates of a vessel. */
export function legNotes(l: Leg): string[] {
  const etd = day(l.etdOrigin), out: string[] = [], t = transitNote(l.etdOrigin, l.etaDestination)
  if (t) out.push(t)
  for (const [label, v] of [['SI', l.plannedSiCutoff], ['VGM', l.plannedVgmCutoff], ['CY', l.plannedCyCutoff]] as const)
    if (etd && day(v) > etd) out.push(`The ${label} cut-off (${fmtDate(day(v))}) is after the ETD (${fmtDate(etd)}).`)
  return out
}

type Rec = Record<string, unknown>
const DATES: [string, string][] = [['hblDate', 'HBL date'], ['mblDate', 'MBL date'], ['igmDate', 'IGM date'], ['arrivalDate', 'Arrival date'], ['doValidUpto', 'DO valid up to']]
/** What stops the save of a Kinetic NVOCC booking, or null. `before` is the booking as saved, `after` as it would be. */
export function nvEditProblem(before: Rec, after: Rec, today: string): string | null {
  const changed = (k: string) => String(before[k] ?? '') !== String(after[k] ?? '')
  if (changed('packages')) { const p = packagesProblem(after.packages as string); if (p) return p }
  if (changed('measurementM3') && Number(after.measurementM3) < 0) return 'The measurement cannot be less than zero.'
  if (changed('hsCode') && String(after.hsCode ?? '').trim().length > 40) return 'The HS code is too long. Check what was pasted.'
  const legs = (after.vesselLegs as Leg[] | null | undefined) ?? []
  if (after.vesselLegs !== before.vesselLegs) {
    const was = (before.vesselLegs as Leg[] | null | undefined) ?? [{ etdOrigin: before.etd as string, etaDestination: before.eta as string }]
    for (const [i, l] of legs.entries()) {
      if (day(l.etdOrigin) === day(was[i]?.etdOrigin) && day(l.etaDestination) === day(was[i]?.etaDestination)) continue
      for (const [label, v, o] of [['ETD', l.etdOrigin, was[i]?.etdOrigin], ['ETA', l.etaDestination, was[i]?.etaDestination]] as const)
        if (day(v) !== day(o) && farDate(v, today)) return `${label} ${fmtDate(day(v))} is years away. Check the year.`
      const t = transitProblem(l.etdOrigin, l.etaDestination)
      if (t) return t
    }
  }
  const etd = day(legs[0]?.etdOrigin ?? after.etd)
  for (const [k, label] of DATES) {
    const d = day(after[k])
    if (!d || !changed(k)) continue
    if (farDate(d, today)) return `${label} ${fmtDate(d)} is years away. Check the year.`
    if (etd && d < etd && (k === 'arrivalDate' || k === 'doValidUpto')) return `${label} (${fmtDate(d)}) is before the vessel sailed (${fmtDate(etd)}).`
    if (etd && k === 'igmDate' && daysBetween(d, etd) > 60) return `IGM date (${fmtDate(d)}) is long before the vessel sailed (${fmtDate(etd)}). Check the year.`
  }
  return null
}

/** A date box that still holds something that is not a date: ours (DateInput) or the browser's own. The save waits and the cursor goes there. */
export function badDateLeft(root: ParentNode = document): boolean {
  const el = [...root.querySelectorAll<HTMLInputElement>('input[data-bad-date], input[type="date"], input[type="datetime-local"]')].find((x) => x.hasAttribute('data-bad-date') || x.validity?.badInput)
  el?.focus()
  return !!el
}
export const BAD_DATE = 'Not saved: a date is not a real date. Correct it or empty the box.'

/** Loss on one container (Admin screens only): sell typed, and below what it costs. Null when there is no loss or no sell. */
export function lossPerBox(sell: number | null, buy: number | null, incentive: number | null = 0): number | null {
  if (!sell || sell <= 0) return null
  const loss = (buy ?? 0) + (incentive ?? 0) - sell
  return loss > 0 ? Math.round(loss * 100) / 100 : null
}

/** The lane rule of a freight booking, as the database has it. A port whose country is not known is not judged. */
const inIndia = (c: string | null | undefined): boolean | null => (c?.trim() ? /^(india|in|ind)$/i.test(c.trim()) : null)
export function freightLane(type: string | null | undefined, polCountry: string | null | undefined, podCountry: string | null | undefined): { pol?: string; pod?: string } {
  if (type === 'Export' && inIndia(polCountry) === false) return { pol: 'An Export must start at an Indian port.' }
  if (type === 'Import' && inIndia(podCountry) === false) return { pod: 'An Import must end at an Indian port.' }
  return {}
}
/** Import or Export from the two ports; '' for a cross trade, a move inside India, or a country that is not known. */
export function directionOf(polCountry: string | null | undefined, podCountry: string | null | undefined): 'Import' | 'Export' | '' {
  const a = inIndia(polCountry), b = inIndia(podCountry)
  return a === true && b === false ? 'Export' : a === false && b === true ? 'Import' : ''
}

/** Same job: ETD within 7 days of each other; with an ETD missing on either side, made within the last 7 days. */
export function sameJobDates(etd: string | null | undefined, other: { etd: string | null; made: string | null }, today: string): boolean {
  const a = day(etd), b = day(other.etd)
  return a && b ? Math.abs(daysBetween(a, b)) <= 7 : !!other.made && daysBetween(day(other.made), today) <= 7
}

/** How a paper compares: what is said, and its colour. Nothing read is never "matches". */
export function agreeWords(rows: { status: string }[], good: string): { text: string; tone: 'bad' | 'warn' | 'ok' } {
  const n = (s: string) => rows.filter((r) => r.status === s).length, diffs = n('differs'), same = n('match'), unread = n('could not read')
  const rest = unread ? `${unread} could not be read` : ''
  if (diffs) return { text: [`${diffs} difference${diffs === 1 ? '' : 's'}`, rest].filter(Boolean).join(', '), tone: 'bad' }
  if (!same) return { text: unread ? 'Could not be read, check by eye' : 'Nothing to compare yet', tone: 'warn' }
  return unread ? { text: `${same} field${same === 1 ? ' agrees' : 's agree'}, ${rest}`, tone: 'warn' } : { text: good, tone: 'ok' }
}

/** One vessel per name for a pick list: the one on the most bookings, then one with an IMO number, then the first. Two different IMO numbers are two ships. */
export function oneVesselPerName<T>(rows: T[], of: (r: T) => { name: string; imo: string; used: number }): T[] {
  const best = new Map<string, T>(), key = (r: T) => of(r).name.trim().toLowerCase().replace(/\s+/g, ' ')
  const imos = (k: string) => new Set(rows.filter((r) => key(r) === k).map((r) => of(r).imo.trim()).filter(Boolean)).size
  for (const r of rows) {
    const k = key(r), b = best.get(k), x = of(r), y = b && of(b)
    if (!y || x.used > y.used || (x.used === y.used && !!x.imo.trim() && !y.imo.trim())) best.set(k, r)
  }
  return rows.filter((r) => { const k = key(r); return best.get(k) === r || (imos(k) > 1 && !!of(r).imo.trim() && rows.find((q) => key(q) === k && of(q).imo.trim() === of(r).imo.trim()) === r) })
}
