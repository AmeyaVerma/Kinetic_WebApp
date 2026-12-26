/**
 * Kinetic NVOCC free days (owner, 26 Dec; SQL 3571). Three clocks, never mixed, each held by container type:
 *   p  empty picked up until gated in (exports, our own containers)    o  after gate-in, at the origin port    t  after discharge, at destination
 * A number is a standard of the company, typed for this booking, agreed with the customer, or not set. Bookings made before the standards hold
 * one number for all types ("form") that counts only once somebody has checked it. Days are calendar days, the first day included.
 */
export type FreeClock = 'p' | 'o' | 't'
export type FreeSrc = 'standard' | 'typed' | 'agreed' | 'checked' | 'form' | 'none'
export interface FreeNum { d: number | null; s: FreeSrc; by?: string | null }
export interface FreeRow { key: string; label: string; n: number; p?: FreeNum; o?: FreeNum; t?: FreeNum }
export interface FreeDays { direction: string; pol: string | null; old: boolean; line: number | null; rows: FreeRow[] }
export type FreeByType = Record<string, { label: string; n?: number; o_?: number; p?: FreeNum; o?: FreeNum; t?: FreeNum }>

export const FREE_CLOCKS: { key: FreeClock; label: string }[] = [
  { key: 'p', label: 'Empty pick-up to gate-in' }, { key: 'o', label: 'After gate-in' }, { key: 't', label: 'At destination' },
]
export const clockLabel = (c: FreeClock, pol?: string | null) => (c === 'o' && pol?.trim() ? `After gate-in at ${pol.trim()}` : FREE_CLOCKS.find((x) => x.key === c)!.label)
export const freeOk = (n: FreeNum | undefined): boolean => !!n && n.d !== null && n.s !== 'form' && n.s !== 'none'

/** What stands beside the number. */
export function freeSrcText(n: FreeNum | undefined, label: string, port?: string | null): string {
  switch (n?.s) {
    case 'standard': return 'Standard'
    case 'agreed': return 'Agreed with the customer'
    case 'typed': return `Typed for this booking${n.by ? ` by ${n.by}` : ''}`
    case 'checked': return `Checked${n.by ? ` by ${n.by}` : ''}`
    case 'form': return 'Not checked'
    default: return `Not set for ${label}${port?.trim() ? ` at ${port.trim()}` : ''}`
  }
}

/** The numbers by type as the database keeps them, in the booking's own order. */
export const freeRows = (m: FreeByType | null | undefined): FreeRow[] =>
  Object.entries(m ?? {}).sort((a, b) => (a[1].o_ ?? 0) - (b[1].o_ ?? 0)).map(([key, v]) => ({ key, label: v.label, n: v.n ?? 0, p: v.p, o: v.o, t: v.t }))

/** Kind of a container type on the standard list: "20GP" is "20 dry", "40RH" is "40 reefer". The database reads the same from the container type list. */
const KIND: Record<string, string> = { GP: 'dry', DV: 'dry', HC: 'dry', HD: 'dry', HQ: 'dry', RF: 'reefer', RH: 'reefer', REF: 'reefer', OT: 'open top', HCOT: 'open top', FR: 'flat rack', PL: 'platform', TK: 'tank', VH: 'ventilated', BU: 'bulk' }
export function groupOfType(type: string | null | undefined): string {
  const t = (type ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), m = t.match(/^(\d\d)([A-Z]+)$/)
  return m && KIND[m[2]] ? `${m[1]} ${KIND[m[2]]}` : t.toLowerCase()
}

interface HasFree { freeDays?: FreeByType | null; freeDaysOrigin?: number | null; freeDaysDest?: number | null; freeDaysCheckedAt?: string | null }
/**
 * Free days for a paper or a mail to the customer: "14", or "20' dry 14, 40' reefer 5" when the types differ. A number nobody has given or
 * checked is never told to a customer: it reads "To be confirmed" (or '' with blank = true).
 */
export function freeForCustomer(b: HasFree, clock: FreeClock, type?: string | null, blank = false): string {
  const tbc = blank ? '' : 'To be confirmed'
  if (!b.freeDays) {
    const n = clock === 't' ? b.freeDaysDest : b.freeDaysOrigin
    return b.freeDaysCheckedAt && n !== null && n !== undefined ? String(n) : tbc
  }
  const all = freeRows(b.freeDays), one = type ? all.filter((r) => r.key === groupOfType(type)) : []
  const rows = one.length ? one : all
  const say = rows.map((r) => (freeOk(r[clock]) ? String(r[clock]!.d) : ''))
  if (!say.some(Boolean)) return tbc
  if (new Set(say).size === 1) return say[0]
  return rows.map((r, i) => `${r.label} ${say[i] || 'to be confirmed'}`).join(', ')
}
/** The days for each type, when a booking's types differ; null when one number says it all (the BL clause then stays as it always was). */
export function mixedDays(b: HasFree, clock: FreeClock): { label: string; d: number }[] | null {
  const rows = freeRows(b.freeDays), set = rows.filter((r) => freeOk(r[clock])).map((r) => ({ label: r.label, d: r[clock]!.d as number }))
  return rows.length > 1 && set.length && (set.length < rows.length || new Set(set.map((x) => x.d)).size > 1) ? set : null
}
