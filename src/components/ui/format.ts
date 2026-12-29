/**
 * Money and date formatters for the redesign (spec section 3, master plan "Dates").
 *   fmtINR(284500)        -> "₹2,84,500"      (Indian grouping)
 *   fmtUSD(5625)          -> "$5,625"
 *   fmtMoney(v, 'EUR')    -> "€5,625"         (USD, EUR, AED, GBP, SGD, INR)
 *   fmtDay('2026-12-08')  -> "08/12/2026"     (Siddharth 49/58/68: DD/MM/YYYY in every label and box)
 *   fmtDayShort(...)      -> "08/12/2026"     (same format inside tables)
 *   fmtTime(...)          -> "14:30"          (24 hours, India time)
 *   fmtDayTime(...)       -> "08/12/2026, 14:30"
 *   fmtInputDate(...)     -> "08/12/2026"     (what date boxes show and accept)
 *   parseInputDate("08/12/2026") -> "2026-12-08"
 * Empty input gives an empty string, never "Invalid Date" or "NaN".
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const IST = 'Asia/Kolkata'

type DateIn = string | number | Date | null | undefined
type NumIn = number | string | null | undefined

function num(v: NumIn): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.-]/g, ''))
  return Number.isFinite(n) ? n : null
}

/** "2,84,500" or "5,625"; `decimals` 0 by default, rounds half away from zero. */
export function fmtNumber(v: NumIn, { decimals = 0, indian = false }: { decimals?: number; indian?: boolean } = {}): string {
  const n = num(v)
  if (n === null) return ''
  return new Intl.NumberFormat(indian ? 'en-IN' : 'en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n)
}

/** ₹2,84,500 (Indian grouping). Pass decimals: 2 for paise. */
export function fmtINR(v: NumIn, decimals = 0): string {
  const n = num(v)
  if (n === null) return ''
  return `${n < 0 ? '-' : ''}₹${fmtNumber(Math.abs(n), { decimals, indian: true })}`
}

/** $5,625. Pass decimals: 2 for cents. */
export function fmtUSD(v: NumIn, decimals = 0): string {
  const n = num(v)
  if (n === null) return ''
  return `${n < 0 ? '-' : ''}$${fmtNumber(Math.abs(n), { decimals })}`
}

export type Currency = 'INR' | 'USD' | 'EUR' | 'AED' | 'GBP' | 'SGD'
const SYMBOL: Record<Currency, string> = { INR: '₹', USD: '$', EUR: '€', AED: 'AED ', GBP: '£', SGD: 'S$' }

/** Any of the five trade currencies plus INR. INR keeps Indian grouping; the rest group in thousands. */
export function fmtMoney(v: NumIn, currency: Currency | string = 'INR', decimals = 0): string {
  const c = (String(currency).toUpperCase() as Currency)
  if (c === 'INR') return fmtINR(v, decimals)
  const n = num(v)
  if (n === null) return ''
  const sym = SYMBOL[c] ?? `${c} `
  return `${n < 0 ? '-' : ''}${sym}${fmtNumber(Math.abs(n), { decimals })}`
}

function toDate(v: DateIn): Date | null {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

type Parts = { d: string; m: string; y: string; hh: string; mm: string }
function parts(v: DateIn): Parts | null {
  // A plain YYYY-MM-DD is a calendar day: show it as that day, never shifted by time zone.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-')
    return { d, m, y, hh: '00', mm: '00' }
  }
  const d = toDate(v)
  if (!d) return null
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  return { d: p.day, m: p.month, y: p.year, hh: p.hour, mm: p.minute }
}

/** 08/12/2026 */
export function fmtDay(v: DateIn): string { const p = parts(v); return p ? `${p.d}/${p.m}/${p.y}` : '' }
/** 08/12/2026 (inside tables too: one date format everywhere) */
export function fmtDayShort(v: DateIn): string { return fmtDay(v) }
/** 14:30 (24 hours, India time) */
export function fmtTime(v: DateIn): string { const p = parts(v); return p ? `${p.hh}:${p.mm}` : '' }
/** 08/12/2026, 14:30 */
export function fmtDayTime(v: DateIn): string { const p = parts(v); return p ? `${p.d}/${p.m}/${p.y}, ${p.hh}:${p.mm}` : '' }
/** 08/12/2026, what date boxes show (never MM/DD/YYYY). */
export function fmtInputDate(v: DateIn): string { return fmtDay(v) }

/** "08/12/2026", "8/12/26", "08-12-2026" (day first), "08-Dec-2026", "8 dec 2026" or "2026-12-08" -> "2026-12-08"; with `bare` also eight digits, day first: "08122026"; anything else -> null. */
export function parseInputDate(s: string, bare = false): string | null {
  const t = s.trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]))
  m = t.match(/^(\d{1,2})[\s\-/.]([A-Za-z]{3})[a-z]*[\s\-/.,]+(\d{4})$/)
  if (m) {
    const mi = MONTHS.findIndex((x) => x.toLowerCase() === m![2].toLowerCase())
    if (mi < 0) return null
    return valid(Number(m[3]), mi + 1, Number(m[1]))
  }
  m = t.match(/^(\d{1,2})[\-/.](\d{1,2})[\-/.](\d{4}|\d{2})$/) ?? (bare ? t.match(/^(\d{2})(\d{2})(\d{4})$/) : null)
  if (m) return valid(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1]))
  return null
}

/** Why a date box refuses what was typed (`iso` is what parseInputDate read), in words; '' when it is right. `now` is the date that stands there already: its year is not questioned. */
export function inputDateProblem(iso: string | null, { min, max, now }: { min?: string; max?: string; now?: string } = {}): string {
  if (!iso) return 'Not a date. Type it as DD/MM/YYYY'
  if (min && iso < min) return `Not before ${fmtInputDate(min)}`
  if (max && iso > max) return `Not after ${fmtInputDate(max)}`
  const y = Number(iso.slice(0, 4))
  return iso !== now && (y < 1900 || y > new Date().getFullYear() + 30) ? `Check the year: ${y}` : ''
}

function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
