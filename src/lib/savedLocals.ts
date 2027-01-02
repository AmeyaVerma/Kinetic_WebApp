import { money, typedAmount, type SheetDiff } from './localWords.ts'

/** The local charges saved on a Kinetic NVOCC booking (siddharth, 2 Jan 2027; SQL 4098). Until somebody saves them they are the standard ones. Worked out by the database; only the sum on screen is made here. */
export type BkPer = 'container' | 'bl' | 'shipment'
export interface BkLocal { key: string; name: string; item_id?: string | null; per: BkPer; type_id: string | null; type: string | null; currency: string; amount: number | null; on: boolean }
export interface BkBox { type_id: string | null; type: string; n: number }
export interface BkLocals {
  from: 'reefer' | 'port' | 'none'; hold: boolean; saved: boolean; version: number; by: string | null; at: string | null; rows: BkLocal[]; notes: string[]; remarks?: string[]
  port?: string | null; dir?: string; boxes: BkBox[]; bls: number; can_rates: boolean; can_tick: boolean; shut: string | null
}
export type TypedLocal = BkLocal & { text: string }

export const perWord = (r: Pick<BkLocal, 'per' | 'type'>) => (r.per === 'container' ? (r.type ? `per ${r.type}` : 'per container') : r.per === 'bl' ? 'per BL' : 'per shipment')
/** How many of a charge the booking has */
export const qtyOf = (r: Pick<BkLocal, 'per' | 'type_id'>, boxes: BkBox[], bls: number) =>
  r.per === 'container' ? boxes.filter((b) => !r.type_id || b.type_id === r.type_id).reduce((n, b) => n + b.n, 0) : r.per === 'bl' ? Math.max(1, bls) : 1
const r2 = (n: number) => Math.round(n * 100) / 100
/** What is ticked, per currency, without GST. A charge at actuals has no amount yet and is not in it. */
export function sumLocals(rows: BkLocal[], boxes: BkBox[], bls: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) if (r.on && r.amount != null) out[r.currency] = r2((out[r.currency] ?? 0) + r.amount * qtyOf(r, boxes, bls))
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== 0))
}
export const typedRows = (rows: BkLocal[]): TypedLocal[] => rows.map((r) => ({ ...r, text: r.amount == null ? '' : String(r.amount) }))
export const cleanRows = (rows: TypedLocal[]): BkLocal[] => rows.map(({ text, ...r }) => ({ ...r, name: r.name.trim().replace(/\s+/g, ' '), amount: typedAmount(text) ?? null }))
/** What stops a save, in words */
export function wrongRow(rows: TypedLocal[]): string {
  for (const r of rows) {
    if (!r.name.trim()) return 'A charge has no name.'
    if (typedAmount(r.text) === undefined) return `${r.name}: "${r.text}" is not an amount.`
    if (/\b(ocean|sea|air) ?freight\b/i.test(r.name)) return 'Ocean freight is the sell of the booking. It is not a local charge.'
  }
  const seen = new Set<string>()
  for (const r of rows.filter((x) => x.on)) { const k = [r.name.trim().toUpperCase(), r.per, r.type_id].join('|'); if (seen.has(k)) return `${r.name} is ticked twice.`; seen.add(k) }
  return ''
}
const say = (r: BkLocal) => `${money(r.amount, r.currency)} ${perWord(r)}`
/** What a save changes, old beside new, for "Are you sure?" */
export function localsDiff(a: BkLocal[], b: BkLocal[]): SheetDiff[] {
  const was = new Map(a.map((r) => [r.key, r])), now = new Set(b.map((r) => r.key)), full = (r: BkLocal) => `${say(r)}, ${r.on ? 'charged' : 'not charged'}`
  return [...b.flatMap((r) => { const o = was.get(r.key)
    if (!o) return [{ name: r.name, was: 'not in the list', now: full(r) }]
    const rate = say(o) !== say(r), on = o.on !== r.on
    if (!rate && !on && o.name === r.name) return []
    return [{ name: o.name, was: on ? full(o) : say(o), now: `${o.name !== r.name ? `${r.name}, ` : ''}${on ? full(r) : say(r)}` }] }),
  ...a.filter((r) => !now.has(r.key)).map((r) => ({ name: r.name, was: full(r), now: 'taken out' }))]
}
