/**
 * Slot cost per NVOCC booking (21 Dec, Siddharth's approved idea 2). Pure rules, no Supabase, so tests/kinetic can run them.
 * Kinetic owns its boxes and buys slots on carriers' vessels: the slot is a buy cost per box. Saved slot rows become buy lines
 * ("Slot cost 20GP - partner"), so every margin on screen (sell - buy) already counts them. See SQL 2510.
 */

export interface KlSlotRow { boxType: string; boxes: number; rate: number; currency: string; slotPartner: string; rateId: string | null }

/** USD equivalent at the fixed planning rate the charge sheet has always used (84). Only for totals and the margin. */
export const usdEq = (n: number, cur: string) => (cur === 'INR' ? n / 84 : n)

/** "20GP", "40HC", "40RF" from a box type as typed on a booking ("20 GP", "20HD", "40 REF", "20"). */
export function slotBoxType(t: string | null | undefined): string {
  const s = (t ?? '').toUpperCase().replace(/\s+/g, '')
  const size = s.match(/^(20|40|45)/)?.[1] ?? ''
  if (!size) return s || 'BOX'
  const rest = s.slice(size.length).replace(/'|FT|FEET/g, '')
  const kind = rest === '' || rest === 'HD' || rest === 'DV' || rest === 'DC' || rest === 'ST' ? 'GP' : rest === 'REF' || rest === 'RH' || rest === 'RE' ? 'RF' : rest
  return size + kind
}

/** How many boxes of each type the booking carries: from its container rows when they are filled, else its type x quantity. */
export function slotBoxCounts(b: { containerType?: string | null; containerQty?: number | null; containerDetails?: { containerType?: string | null; containerNo?: string | null }[] | null }): { boxType: string; boxes: number }[] {
  const rows = (b.containerDetails ?? []).filter((r) => (r.containerType ?? '').trim() || (r.containerNo ?? '').trim())
  const m = new Map<string, number>()
  if (rows.length) for (const r of rows) { const k = slotBoxType(r.containerType || b.containerType); m.set(k, (m.get(k) ?? 0) + 1) }
  else if ((b.containerQty ?? 0) > 0) m.set(slotBoxType(b.containerType), Number(b.containerQty))
  return [...m.entries()].map(([boxType, boxes]) => ({ boxType, boxes }))
}

export const slotRowTotal = (r: Pick<KlSlotRow, 'boxes' | 'rate'>): number => Math.round(r.boxes * r.rate * 100) / 100

/** Totals per currency (slot lines can be in USD and INR on one booking). */
export function slotTotals(rows: Pick<KlSlotRow, 'boxes' | 'rate' | 'currency'>[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) { const c = (r.currency || 'USD').toUpperCase(); out[c] = Math.round(((out[c] ?? 0) + slotRowTotal(r)) * 100) / 100 }
  return out
}

/** True when a buy line is one the slot card wrote (so the card does not count it twice next to the other buy lines). */
export const isSlotLine = (name: string | null | undefined): boolean => /^slot cost\b/i.test((name ?? '').trim())

/**
 * The real margin in one currency view (USD equivalent at the planning rate the Rates tab uses).
 * `slotSaved` false means the booking has no slot cost yet, so the margin is not the real one.
 */
export function realMargin(lines: { type: 'buy' | 'sell'; amount: number; currency: string; name: string }[], usdEq: (n: number, c: string) => number, boxes: number) {
  const sell = lines.filter((l) => l.type === 'sell').reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
  const slot = lines.filter((l) => l.type === 'buy' && isSlotLine(l.name)).reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
  const otherBuy = lines.filter((l) => l.type === 'buy' && !isSlotLine(l.name)).reduce((a, l) => a + usdEq(l.amount, l.currency), 0)
  const margin = sell - slot - otherBuy
  return {
    sell, slot, otherBuy, margin, slotSaved: slot > 0,
    perBox: boxes > 0 ? margin / boxes : null,
    pct: sell > 0 ? (margin / sell) * 100 : null,
  }
}
