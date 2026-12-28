/**
 * The next number of a series (invoice, proforma, credit and debit note, NOC). The first number is typed once in Settings, for example FTM/26-27/0885.
 *  - the next one is one more than the highest number already used with the same beginning;
 *  - the year part (26-27, or 2026-27) moves by itself on 1 April, and the count starts again at 1.
 * It only fills the box: the person can still change it, and the database refuses a number used twice.
 */
export const fyOf = (iso: string) => { const y = Number(iso.slice(0, 4)); return Number(iso.slice(5, 7)) >= 4 ? y : y - 1 }

const YEAR = /(^|[^\d])(20)?(\d{2})-(\d{2})(?!\d)/

/** the beginning of the series for a day, and whether the year had to move */
export function seriesOn(first: string, iso: string): { start: string; width: number; from: number; moved: boolean } | null {
  const m = first.trim().match(/^(.*?)(\d+)$/)
  if (!m) return null
  let start = m[1]; let moved = false
  const y = start.match(YEAR)
  if (y && (Number(y[3]) + 1) % 100 === Number(y[4])) {
    const fy = fyOf(iso)
    if (Number(y[3]) !== fy % 100) {
      moved = true
      const p = (n: number) => String(n % 100).padStart(2, '0')
      start = start.replace(YEAR, `${y[1]}${y[2] ?? ''}${p(fy)}-${p(fy + 1)}`)
    }
  }
  return { start, width: m[2].length, from: Number(m[2]), moved }
}

export function nextNumber(first: string | null | undefined, used: (string | null | undefined)[], iso: string): string {
  const s = seriesOn(first ?? '', iso)
  if (!s) return ''
  const low = s.start.toLowerCase(); let top = 0
  for (const u of used) {
    const t = (u ?? '').trim()
    if (!t.toLowerCase().startsWith(low)) continue
    const rest = t.slice(s.start.length)
    if (/^\d{1,9}$/.test(rest)) top = Math.max(top, Number(rest))
  }
  const n = top > 0 ? top + 1 : s.moved ? 1 : s.from
  return s.start + String(n).padStart(s.width, '0')
}

export type Series = 'inv' | 'pi' | 'cn' | 'dn' | 'noc'
export const seriesKey = (s: Series, cfs: string) => `${s}_pattern_${cfs.toLowerCase()}`
export const SERIES: { key: Series; label: string }[] = [
  { key: 'inv', label: 'Tax invoice' }, { key: 'pi', label: 'Proforma' }, { key: 'cn', label: 'Credit note' }, { key: 'dn', label: 'Debit note' }, { key: 'noc', label: 'NOC for gate pass' },
]

/** A bill number without its punctuation, capitals and leading zeros: INV-001, inv/1 and INV001 are one number; 1/11 and 11/1 are two. The database compares the same way (_cfs_no_key). */
export const noKey = (s: string) => (s.toLowerCase().match(/\d+|[a-z]+/g) ?? [s.trim().toLowerCase()]).map((x) => (/^\d/.test(x) ? x.replace(/^0+(?=\d)/, '') : x)).join('-')
