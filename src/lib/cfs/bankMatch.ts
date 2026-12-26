import { SMALL } from './money.ts'

/** Which open invoice (money in) or bill (money out) a bank line is probably for. It only proposes; a person records the payment in the Paid panel. */
export interface BankLine { id: string; narration: string | null; ref: string | null; debit: number; credit: number; free: number }
export interface OpenItem { id: string; side: 'in' | 'out'; no: string; no2?: string | null; party: string; due: number; subtotal: number }
export interface Match { item: OpenItem; why: string; score: number }

const flat = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length > 3 && !['PRIVATE', 'LIMITED', 'INDIA', 'LOGISTICS', 'SHIPPING', 'INTERNATIONAL', 'ENTERPRISES', 'TRADING', 'SERVICES', 'COMPANY', 'GLOBAL'].includes(w))

export function matchLine(l: BankLine, items: OpenItem[]): Match | null {
  const side = l.credit > 0 ? 'in' : 'out'; const text = flat(`${l.narration ?? ''} ${l.ref ?? ''}`); const spaced = ` ${`${l.narration ?? ''} ${l.ref ?? ''}`.toUpperCase().replace(/[^A-Z0-9]+/g, ' ')} `
  const all = items.filter((i) => i.side === side && i.due >= SMALL).map((item): Match => {
    const no = [item.no, item.no2].some((n) => flat(n).length >= 5 && text.includes(flat(n)))
    const name = words(item.party).some((w) => spaced.includes(` ${w} `))
    const same = Math.abs(l.free - item.due) <= 1
    // a customer that cut TDS pays that much less; only the usual rates are tried
    const tds = side === 'in' && !same ? [2, 10, 1, 0.1].find((r) => Math.abs(l.free - (item.due - (item.subtotal * r) / 100)) <= 1) : undefined
    const why = [no && 'number', name && 'name', same ? 'amount' : tds !== undefined && `amount after ${tds}% TDS`].filter(Boolean).join(', ')
    return { item, why, score: (no ? 4 : 0) + (name ? 2 : 0) + (same ? 3 : tds !== undefined ? 2 : 0) }
  }).sort((a, b) => b.score - a.score)
  const best = all[0]
  // two that fit equally well are not a match; the amount alone counts only when it is exactly one invoice's
  return best && best.score >= 3 && best.score > (all[1]?.score ?? 0) ? best : null
}
