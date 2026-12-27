/** The tariff form's charges as 20 and 40 ft cells, and back to rows. Pure, so it can be tested. */
export interface AddonRow { code: string; label: string; size: string | null; unit: string | null; rate: number | null; multiplier: number | null }
/** `one`: one figure for the charge (the 45 ft percentage). `was`: how it is stored now: one row for every size, a row per size, or new. */
export interface ChargeCells { code: string; label: string; unit: string | null; one: boolean; r20: string; r40: string; was: 'any' | 'sized' | 'none'; onlySize?: string }
const s = (v: number | null | undefined) => (v == null ? '' : String(v))
const n = (v: string) => (v.trim() === '' ? null : Number(v.replace(/,/g, '')))

export function chargeCells(rows: AddonRow[]): ChargeCells[] {
  const out = new Map<string, ChargeCells>()
  rows.filter((r) => !r.multiplier).forEach((r) => {
    const pct = r.code === 'size45_pct'; const c = out.get(r.code) ?? { code: r.code, label: r.label, unit: r.unit, one: pct, r20: '', r40: '', was: r.size && !pct ? 'sized' as const : 'any' as const, ...(pct && r.size ? { onlySize: r.size } : {}) }
    if (pct) c.r20 = c.r40 = s(r.rate)
    else if (!r.size) { c.r20 = c.r20 || s(r.rate); c.r40 = c.r40 || s(r.rate) }
    else { c.was = 'sized'; if (/^20/.test(r.size)) c.r20 = s(r.rate); else c.r40 = s(r.rate) }
    out.set(r.code, c)
  })
  return [...out.values()]
}
/** The same rate for both sizes stays one row; two rates become a row per size. */
export function chargeRows(cells: ChargeCells[]): AddonRow[] {
  return cells.flatMap((c) => {
    const row = (size: string | null, v: string): AddonRow => ({ code: c.code, label: c.label, size, unit: c.unit, rate: n(v), multiplier: null })
    if (c.one) return [row(c.onlySize ?? null, c.r20)]
    if (c.was !== 'sized' && n(c.r20) === n(c.r40)) return [row(null, c.r20)]
    return [row('20', c.r20), row('40', c.r40)]
  })
}
export function slabProblem(rows: { day_from: number; day_to: number | null; rate20: number | null; rate40: number | null }[]): string | null {
  for (const [i, r] of rows.entries()) {
    const last = i === rows.length - 1
    if (!last && (r.day_to == null || !Number.isInteger(r.day_to) || r.day_to < r.day_from)) return `Slab ${i + 1}: give the last day, ${r.day_from} or later.`
    if (last && r.day_to != null) return 'The last slab runs on: it has no last day.'
    if (r.rate20 == null && r.rate40 == null) return `Slab ${i + 1} has no rate.`
  }
  return null
}
