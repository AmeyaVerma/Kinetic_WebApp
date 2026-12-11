/**
 * T2 formatters (master plan "Dates" and "Money"). Swap for T1's shared formatters once T1-CP1 is merged; the output is the same.
 *  - dates: "08 Dec 2026", inside tables "08 Dec"; times in 24 hours, India time.
 *  - INR with Indian grouping (₹2,84,500); USD as $5,625.
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** YYYY-MM-DD of a date or timestamp, in India time. A plain YYYY-MM-DD is taken as it is. */
export function isoDay(v: string | null | undefined): string | null {
  if (!v) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
}

/** "08 Dec 2026", or "08 Dec" with short = true (inside tables). A missing date is a dash. */
export function fmtDay(v: string | null | undefined, short = false): string {
  const d = isoDay(v)
  if (!d) return '—'
  const [y, m, day] = d.split('-')
  return short ? `${day} ${MON[Number(m) - 1]}` : `${day} ${MON[Number(m) - 1]} ${y}`
}

/** 24-hour time, India time: "14:05". */
export function fmtTime(v: string | null | undefined): string {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(d)
}

/** "08 Dec 2026, 14:05" */
export const fmtDayTime = (v: string | null | undefined): string => (v ? `${fmtDay(v)}, ${fmtTime(v)}` : '—')

export const inr = (n: number): string => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n))
export const usd = (n: number): string => '$' + new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(n))
export const moneyIn = (n: number, cur: string | null | undefined): string =>
  (cur ?? 'INR') === 'INR' ? inr(n) : (cur ?? '') === 'USD' ? usd(n) : `${cur} ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(n))}`

/** Today in India, YYYY-MM-DD. */
export const todayIso = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
export const addDays = (day: string, n: number): string => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const daysBetween = (a: string, b: string): number => Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / 86_400_000)
export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`

/** Case-blind name key: "ACME TRADERS" and "Acme Traders" are one customer (section 10). */
export const nameKey = (s: string | null | undefined): string => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
/** The nicer spelling of a name seen in several capitalisations: prefer one that is not all capitals. */
export function pickSpelling(a: string, b: string): string {
  const shouty = (s: string) => s === s.toUpperCase() && /[A-Z]/.test(s)
  if (shouty(a) && !shouty(b)) return b
  return a
}
