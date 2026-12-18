/**
 * One way to show a date (REQ-043, Siddharth 49/58/68): DD/MM/YYYY, in Indian time. Dates and times
 * are stored in UTC; only the showing is converted. A date-only value (a plain
 * YYYY-MM-DD with no time) is shown as that calendar day, never shifted.
 */
const IST = 'Asia/Kolkata'

type Parts = { d: string; m: string; y: string; hh: string; mm: string } // m is the two-digit month

function istParts(date: Date): Parts {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]))
  return { d: p.day, m: p.month, y: p.year, hh: p.hour, mm: p.minute }
}

function toDate(v: string | number | Date | null | undefined): Date | null {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 181: the India calendar day of a date or timestamp as YYYY-MM-DD (a plain YYYY-MM-DD is kept as it is). Empty for nothing. */
export function istDay(v: string | number | Date | null | undefined): string {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = toDate(v)
  if (!d) return ''
  const p = istParts(d)
  return `${p.y}-${p.m}-${p.d}`
}

/** 04/11/2026 (empty string for nothing). */
export function fmtDate(v: string | number | Date | null | undefined): string {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-')
    return `${d}/${m}/${y}`
  }
  const d = toDate(v)
  if (!d) return ''
  const p = istParts(d)
  return `${p.d}/${p.m}/${p.y}`
}

/** 04/11/2026 14:30 IST. */
export function fmtDateTime(v: string | number | Date | null | undefined): string {
  const d = toDate(v)
  if (!d) return ''
  const p = istParts(d)
  return `${p.d}/${p.m}/${p.y} ${p.hh}:${p.mm} IST`
}

/**
 * Makes the browser's argument-less toLocaleDateString() and toLocaleString()
 * show the standard format everywhere at once. Calls that pass their own locale or
 * options (the PDF templates, number formatting) are left alone.
 */
// No arguments, or only the India / UK locale with no options (one format, 10/12/2026, everywhere).
const plainCall = (a: unknown[]) => a.length === 0 || (a.length === 1 && (a[0] === 'en-GB' || a[0] === 'en-IN'))
export function installDateFormat() {
  const proto = Date.prototype
  const origDate = proto.toLocaleDateString
  const origString = proto.toLocaleString
  proto.toLocaleDateString = function (this: Date, ...args: Parameters<Date['toLocaleDateString']>) {
    return plainCall(args) && !Number.isNaN(this.getTime()) ? fmtDate(this) : origDate.apply(this, args)
  }
  proto.toLocaleString = function (this: Date, ...args: Parameters<Date['toLocaleString']>) {
    return plainCall(args) && !Number.isNaN(this.getTime()) ? fmtDateTime(this) : origString.apply(this, args)
  }
}
