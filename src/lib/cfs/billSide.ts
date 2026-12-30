import type { BillLink } from './billSales'

export interface SideRow { key: string; name: string; bought: number; sold: number; word: 'below' | 'not sold' | 'cost' | '' }
const r2 = (n: number) => Math.round(n * 100) / 100
/**
 * Bought beside sold, one row per charge, before GST. A bill on several sales invoices counts here with its lines for the containers of this one; its lines without a container are split equally.
 * `costOnly`: charges only a CFS bills to Fedrex (port transport, lifts): they are a cost, not something forgotten on the sale.
 */
export function sideBySide(bills: Pick<BillLink, 'bill_no' | 'subtotal' | 'shared' | 'lines'>[], sale: { charge_code?: string | null; description: string; amount: number }[], boxes: string[], costOnly: (code: string) => boolean): { rows: SideRow[]; bought: number; sold: number } {
  const m = new Map<string, SideRow>()
  const at = (code: string | null | undefined, name: string) => { const key = code || `?${name.trim().toUpperCase()}`; const got = m.get(key); if (got) return got; const row: SideRow = { key, name: name.replace(/ \((20|40)(?: ft|')\)$/, ''), bought: 0, sold: 0, word: '' }; m.set(key, row); return row }
  sale.forEach((l) => { at(l.charge_code, l.description).sold += Number(l.amount) })
  // an old bill typed as one sum has no lines: its whole sum counts
  bills.forEach((b) => (b.lines.length ? b.lines : [{ code: null, name: `Bill ${b.bill_no}`, box: null, amount: b.subtotal }]).forEach((l) => {
    const part = b.shared < 2 ? 1 : l.box ? (boxes.includes(l.box) ? 1 : 0) : 1 / b.shared
    if (part) at(l.code, l.name).bought += Number(l.amount) * part
  }))
  const rows = [...m.values()].map((r) => { const bought = r2(r.bought); const sold = r2(r.sold); return { ...r, bought, sold, word: (bought > 0 && sold === 0 ? (costOnly(r.key) ? 'cost' : 'not sold') : bought - sold > 0.5 ? 'below' : '') as SideRow['word'] } }).filter((r) => r.bought || r.sold)
  return { rows, bought: r2(rows.reduce((s, r) => s + r.bought, 0)), sold: r2(rows.reduce((s, r) => s + r.sold, 0)) }
}
