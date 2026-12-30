const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** "27/11/2026", "27-Nov-2026" or "2026-11-27" to an ISO day; '' when it is none of them, or no day of the calendar (45/13/2026). */
export function isoFromTyped(v: string | null | undefined): string {
  const s = (v ?? '').trim()
  const w = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ,]*(\d{4})$/), d = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  const mi = w ? MONTHS.indexOf(w[2].toLowerCase()) + 1 : d ? Number(d[2]) : 0, p = w ?? d
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : p && mi ? `${p[3]}-${String(mi).padStart(2, '0')}-${p[1].padStart(2, '0')}` : ''
  const t = iso ? new Date(iso + 'T00:00:00Z') : null
  return t && !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : ''
}
