import { fmtDate } from './dates'

/**
 * The booking's date rules, said before Save (SQL 3323 refuses the same things). Only a date that is being changed is judged, so an old
 * odd date never stops another change. RKS audit F119.
 */
export interface VoyDates { polEta?: string | null; polEtd?: string | null; podEta?: string | null }
const day = (v: string | null | undefined): string => String(v ?? '').slice(0, 10)
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
export const daysBetween = (a: string, b: string): number => Math.round((ms(b) - ms(a)) / 86_400_000)

/** A year typed wrong: more than 3 years back or 2 years ahead. */
export const farDate = (d: string | null | undefined, today: string): boolean => {
  const x = day(d)
  return !!x && (!(ms(x) > 0) || daysBetween(x, today) > 1096 || daysBetween(today, x) > 731)
}

/** What is wrong with the new dates, or null. `before` is what is saved now. */
export function dateProblem(before: VoyDates, after: VoyDates, today: string): string | null {
  const b = { a: day(before.polEta), d: day(before.polEtd), p: day(before.podEta) }, n = { a: day(after.polEta), d: day(after.polEtd), p: day(after.podEta) }
  for (const [k, label] of [['a', 'POL ETA'], ['d', 'POL ETD'], ['p', 'POD ETA']] as const) if (n[k] !== b[k] && farDate(n[k], today)) return `${label} ${fmtDate(n[k])} is years away. Check the year.`
  if (n.a && n.d && n.a > n.d && (n.a !== b.a || n.d !== b.d)) return `POL ETD (${fmtDate(n.d)}) is before POL ETA (${fmtDate(n.a)}). The vessel cannot sail before it reaches the loading port.`
  if (n.d && n.p && n.d > n.p && (n.d !== b.d || n.p !== b.p)) return `POD ETA (${fmtDate(n.p)}) is before POL ETD (${fmtDate(n.d)}).`
  return null
}

export const BIG_MOVE_DAYS = 21
/** Dates moving more than 21 days, in words ("POD ETA from 18/01/2027 to 02/12/2026"): the person is asked once before these are saved. */
export function bigMoves(before: VoyDates, after: VoyDates): string[] {
  return ([['polEta', 'POL ETA'], ['polEtd', 'POL ETD'], ['podEta', 'POD ETA']] as const).flatMap(([k, label]) => {
    const a = day(before[k]), b = day(after[k])
    return a && b && Math.abs(daysBetween(a, b)) > BIG_MOVE_DAYS ? [`${label} from ${fmtDate(a)} to ${fmtDate(b)}`] : []
  })
}

/** The number of containers is 1 to 99. */
export const countProblem = (v: string | number | null | undefined): string | null => {
  const t = String(v ?? '').trim()
  if (!t) return null
  const n = Number(t.replace(/[^0-9]/g, ''))
  return n >= 1 && n <= 99 ? null : 'The number of containers must be from 1 to 99.'
}
