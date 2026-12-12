/* ── TEU (Import TEU = 0 fix, change 28) ─────────────────────────────────────────────────────────── */

/**
 * TEU of one container from its type text. 20 ft = 1, 40 ft and 45 ft = 2.
 * Reads the size wherever it sits in the text ("40'HC", "40HC", "1x40 HC", "HC 40", "40 FT") and also the ISO 6346 size-type
 * codes that line arrival notices and import sheets carry ("22G1" = 20 ft, "42G1"/"45G1"/"45R1" = 40 ft, "L5G1" = 45 ft).
 * The old Volume tab only read a size at the very start of the text, so "22G1", "45G1" (ISO codes) and "HC40" all counted 0.
 * Returns 0 when no size can be read.
 */
export function teuOfType(raw: string | null | undefined): number {
  const t = String(raw ?? '').toUpperCase().replace(/\s+/g, ' ').trim()
  if (!t) return 0
  const iso = /^([24L])([0-9A-Z])([A-Z])([0-9A-Z])$/.exec(t.replace(/\s/g, ''))
  const m = /(?:^|[^0-9])(20|40|45)(?![0-9])/.exec(t)
  if (m) return m[1] === '20' ? 1 : 2
  if (iso) return iso[1] === '2' ? 1 : 2
  return 0
}

export interface TeuInput {
  /** Container rows grouped by type (from ff_containers). Rows with a blank type count under '' */
  rows: { t: string; n: number }[]
  /** number_of_containers on the booking (any text starting with digits). */
  count: string | number | null | undefined
  /** The booking's own size and type fields. */
  size: string | null | undefined
  type: string | null | undefined
}

const lead = (v: unknown): number => { const m = /^\s*(\d+)/.exec(String(v ?? '')); return m ? Number(m[1]) : 0 }

/**
 * Containers and TEU of one booking.
 * Containers: the container rows, or the booking's own count when it is larger (rows not entered yet).
 * TEU: each typed row by its type; every other container by the booking's own size or type (what imports usually carry);
 * whatever is left has no size anywhere and is returned as `unsized` instead of being guessed.
 */
export function teuOfBooking(x: TeuInput): { containers: number; teu: number; teu20: number; teu40: number; unsized: number } {
  const rowsTotal = x.rows.reduce((a, r) => a + r.n, 0)
  const containers = Math.max(rowsTotal, lead(x.count))
  let teu20 = 0, teu40 = 0, typed = 0
  for (const r of x.rows) {
    const k = teuOfType(r.t)
    if (k === 1) { teu20 += r.n; typed += r.n } else if (k === 2) { teu40 += r.n; typed += r.n }
  }
  const rest = containers - typed
  const own = teuOfType(`${x.size ?? ''} ${x.type ?? ''}`) || teuOfType(x.type) || teuOfType(x.size)
  let unsized = 0
  if (rest > 0) {
    if (own === 1) teu20 += rest
    else if (own === 2) teu40 += rest
    else unsized = rest
  }
  return { containers, teu: teu20 + 2 * teu40, teu20, teu40, unsized }
}

