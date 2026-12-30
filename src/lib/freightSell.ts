import type { EditorLine } from './invoiceCalc.ts'

/** The sell of a booking as its ocean freight lines (SQL 4052). `upto`: fewer containers may be billed, for one customer's part of an NVOCC booking. */
export interface SellRow { type: string | null; qty: number; upto: boolean; currency: string; rate: number }
export interface FreightSell { lines: SellRow[]; missing: string | null }

/** The same names as the database's _is_ocean_line: ocean, sea or air freight, or plain "Freight charges". Not a freight certificate, not rail freight. */
export const isOceanLine = (name: string | null | undefined): boolean => /\b(OCEAN|SEA|AIR) ?FREIGHT\b/i.test(name ?? '') || /^((20|40|45)\w* +)?FREIGHT( CHARGES?)?$/i.test((name ?? '').trim())

type Line = Pick<EditorLine, 'key' | 'name' | 'qty' | 'rate' | 'currency' | 'exRate' | 'discount'> & Partial<Pick<EditorLine, 'discountPct'>>
const same = (l: Line, r: SellRow) => l.currency === r.currency && l.rate === r.rate && !l.discount && !l.discountPct && (r.upto ? l.qty >= 0 && l.qty <= r.qty && Number.isInteger(l.qty) : l.qty === r.qty)

/**
 * The invoice's lines with the ocean freight as the sell says. Name, narration, GST and exchange rate of a line stay as they are; its quantity, currency, rate and discount follow the sell.
 * A line too many goes; one that is missing is put first (`make`), when the invoice is the freight invoice or has ocean freight. The same array comes back when nothing differs.
 */
export function takeSell<L extends Line>(lines: L[], sell: FreightSell, freight: boolean, make: (r: SellRow) => L): L[] {
  if (sell.missing || !sell.lines.length) return lines
  const ocean = lines.filter((l) => isOceanLine(l.name))
  if (!freight && !ocean.length) return lines
  const left = [...sell.lines], got = new Map<string, SellRow>()
  for (const l of ocean) { const i = left.findIndex((r) => r.currency === l.currency && r.rate === l.rate); if (i >= 0) got.set(l.key, left.splice(i, 1)[0]) }
  for (const l of ocean) if (!got.has(l.key) && left.length) got.set(l.key, left.shift()!)
  if (!left.length && got.size === ocean.length && ocean.every((l) => same(l, got.get(l.key)!))) return lines
  const kept = lines.flatMap((l) => {
    if (!isOceanLine(l.name)) return [l]
    const r = got.get(l.key)
    if (!r) return []
    if (same(l, r)) return [l]
    return [{ ...l, qty: r.upto && l.qty >= 1 && l.qty <= r.qty && Number.isInteger(l.qty) ? l.qty : r.qty, currency: r.currency, rate: r.rate, exRate: r.currency === 'INR' ? 1 : l.currency === r.currency ? l.exRate : 0, discount: 0, ...(l.discountPct != null ? { discountPct: 0 } : {}) }]
  })
  return [...left.map(make), ...kept]
}

/** The charge for a freight certificate; the same words as the database's _is_cert_line (SQL 4064). */
export const isCertLine = (name: string | null | undefined): boolean => /freight\s*cert/i.test(name ?? '')
