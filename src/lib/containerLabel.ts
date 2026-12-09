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
  const sz = s && (/['′]/.test(s) ? s : `${s}'`)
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

/** Sum of the container counts, for totals that stay plain numbers. */
export const containerCount = (v: unknown): number => lead(v)
