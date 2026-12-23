/**
 * T2 formatters (master plan "Dates" and "Money"). Dates and money go through T1's shared formatters (src/components/ui/format.ts).
 *  - dates: "08 Dec 2026", inside tables "08 Dec"; times in 24 hours, India time.
 *  - INR with Indian grouping (₹2,84,500); USD as $5,625.
 */
import { fmtDay as uiFmtDay, fmtDayShort as uiFmtDayShort, fmtDayTime as uiFmtDayTime, fmtINR, fmtMoney, fmtTime as uiFmtTime, fmtUSD } from '../ui/format'

/** YYYY-MM-DD of a date or timestamp, in India time. A plain YYYY-MM-DD is taken as it is. */
export function isoDay(v: string | null | undefined): string | null {
  if (!v) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
}

/** "08 Dec 2026", or "08 Dec" with short = true (inside tables), from T1's formatters. A missing date is a dash. */
export function fmtDay(v: string | null | undefined, short = false): string {
  const d = isoDay(v)
  if (!d) return '—'
  return short ? uiFmtDayShort(d) : uiFmtDay(d)
}
/** 24-hour time, India time: "14:05". */
export const fmtTime = (v: string | null | undefined): string => uiFmtTime(v)
/** "08 Dec 2026, 14:05" */
export const fmtDayTime = (v: string | null | undefined): string => (v ? uiFmtDayTime(v) : '—')
/** ₹2,84,500 */
export const inr = (n: number): string => fmtINR(n)
/** $5,625 */
export const usd = (n: number): string => fmtUSD(n)
export const moneyIn = (n: number, cur: string | null | undefined): string => fmtMoney(n, cur || 'INR')
export const todayIso = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
export const addDays = (day: string, n: number): string => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const daysBetween = (a: string, b: string): number => Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / 86_400_000)
/** Siddharth, 23 Dec: every arriving or sailing card says how far the arrival is: "12 days to arrival", "Arrives today", "ETA passed 2 days ago". */
export function arrivalWords(eta: string | null | undefined, today = todayIso()): string {
  const d = isoDay(eta)
  if (!d) return 'ETA not set'
  const n = daysBetween(today, d)
  return n < 0 ? `ETA passed ${plural(-n, 'day')} ago` : n === 0 ? 'Arrives today' : `${plural(n, 'day')} to arrival`
}
export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`

/** Case-blind name key: "ACME TRADERS" and "Acme Traders" are one customer (section 10). */
export const nameKey = (s: string | null | undefined): string => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
/** The nicer spelling of a name seen in several capitalisations: prefer one that is not all capitals. */
export function pickSpelling(a: string, b: string): string {
  const shouty = (s: string) => s === s.toUpperCase() && /[A-Z]/.test(s)
  if (shouty(a) && !shouty(b)) return b
  return a
}
