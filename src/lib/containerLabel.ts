/**
 * ONE formatter for "how many containers, of which type", used by the Bookings list, the DSR and the arrival-sheet downloads so they cannot drift apart.
 *
 * What it reads, in this order:
 *  1. container rows that carry a type (ff_containers.size_type), grouped: "8 × 40'RF, 8 × 20'GP";
 *  2. otherwise the booking's own size + type fields (what exports have today): "16 × 40'HC";
 *  3. otherwise just the count with the plain words "(type not set)". A type is never guessed.
 * If only some containers have a type, the rest read "N (type not set)" (or the booking's own size/type when it has one).
 */
export interface TypeCount { t: string; n: number }

export interface ContainerSource {
  /** The booking's container count (number_of_containers, any text starting with digits). */
  count?: number | string | null
  /** Typed container rows grouped by type, as the server or the shipments loader builds them. */
  types?: TypeCount[] | null
  /** The booking's own fields: size ("40'") and type ("HC"). */
  size?: string | null
  type?: string | null
}

export const TYPE_NOT_SET = '(type not set)'

const lead = (v: unknown): number => { const m = /^\s*(\d+)/.exec(String(v ?? '')); return m ? Number(m[1]) : 0 }

/** "40'" + "HC" -> "40'HC"; "40" -> "40'"; only a type -> the type. */
function ownType(size?: string | null, type?: string | null): string {
  const s = String(size ?? '').trim()
  const t = String(type ?? '').trim()
  // a bare number gets the foot mark ("20" -> "20'"); a size that already reads as a type ("20GP", "40'HC") stays as typed
  const sz = s && (/^\d+$/.test(s) ? `${s}'` : s)
  return `${sz}${t}`
}

/** Group raw (type text) values into TypeCount[], dropping blanks. */
export function groupTypes(raw: (string | null | undefined)[]): TypeCount[] {
  const m = new Map<string, number>()
  for (const r of raw) { const t = String(r ?? '').trim(); if (t) m.set(t, (m.get(t) ?? 0) + 1) }
  return [...m.entries()].map(([t, n]) => ({ t, n }))
}

export function containerBreakdown(o: ContainerSource): string {
  const count = lead(o.count)
  const typed = (o.types ?? []).filter((x) => x && String(x.t ?? '').trim() && x.n > 0)
    .sort((a, b) => b.n - a.n || a.t.localeCompare(b.t))
  const own = ownType(o.size, o.type)
  if (typed.length > 0) {
    const parts = typed.map((x) => `${x.n} × ${x.t.trim()}`)
    const rest = count - typed.reduce((n, x) => n + x.n, 0)
    if (rest > 0) parts.push(own ? `${rest} × ${own}` : `${rest} ${TYPE_NOT_SET}`)
    return parts.join(', ')
  }
  if (own) return count ? `${count} × ${own}` : own
  return count ? `${count} ${TYPE_NOT_SET}` : ''
}

/** The short form his invoices list uses (Siddharth, 24 Dec): "15X20", or "2X20 + 1X40" when sizes are mixed. Sizes only, no type; a count with no size is just the count. */
export function containerShort(o: ContainerSource): string {
  const feet = (v: unknown) => /(\d{2})/.exec(String(v ?? ''))?.[1] ?? ''
  const typed = (o.types ?? []).filter((x) => x && x.n > 0 && feet(x.t)), n = typed.reduce((a, x) => a + x.n, 0), count = Math.max(lead(o.count), n)
  const by = new Map<string, number>()
  for (const x of typed) by.set(feet(x.t), (by.get(feet(x.t)) ?? 0) + x.n)
  if (count > n) { const f = feet(o.size) || feet(o.type); by.set(f, (by.get(f) ?? 0) + count - n) }
  return [...by].sort(([a], [b]) => (a || '99').localeCompare(b || '99')).map(([f, k]) => (f ? `${k}X${f}` : String(k))).join(' + ')
}

/** Sum of the container counts, for totals that stay plain numbers. */
export const containerCount = (v: unknown): number => lead(v)

/** The quick-add summary: "20 × 20'HD + 3 × 40'RF". Groups keep the order they were added in, so the line reads the way the person typed it. Blank types are dropped. */
export function mixSummary(types: TypeCount[]): string {
  return types.filter((x) => x && String(x.t ?? '').trim() && x.n > 0).map((x) => `${x.n} × ${x.t.trim()}`).join(' + ')
}

/** Group type-per-row values by type in first-seen order (rows with no type are left out). */
export function groupInOrder(raw: (string | null | undefined)[]): TypeCount[] {
  const out: TypeCount[] = []
  for (const r of raw) {
    const t = String(r ?? '').trim()
    if (!t) continue
    const g = out.find((x) => x.t === t)
    if (g) g.n++; else out.push({ t, n: 1 })
  }
  return out
}

export const QUICK_ADD_MIN = 1
export const QUICK_ADD_MAX = 200
/** Quick-add quantity: a whole number from 1 to 200, else null. */
export function quickAddQty(v: unknown): number | null {
  const n = Number(String(v ?? '').trim())
  return Number.isInteger(n) && n >= QUICK_ADD_MIN && n <= QUICK_ADD_MAX ? n : null
}
