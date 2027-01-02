import type { SellRow } from './freightSell.ts'

/** What an Admin sees of the booking's buy while deciding an invoice (siddharth, 2 Jan 2027: "also show the buy to admins when approving invoices"). Ocean freight only, never local charges. */
export interface BuyRow { type: string; currency: string; rate: number; /** containers, when the buy itself says */ qty: number | null; /** per container, goes back to the customer */ incentive: number }
export interface Money { currency: string; amount: number }
export interface BuyPart { type: string; qty: number | null; currency: string; rate: number }
/** total: null while the number of containers is not known. margin: null while a sell, a buy or a number is missing, so a wrong figure never shows. */
export interface BuyFacts { parts: BuyPart[]; total: Money[] | null; margin: Money[] | null; lack: 'buy' | 'sell' | 'buy and sell' | null }

const feet = (v: string | null | undefined) => /(20|40|45)/.exec(v ?? '')?.[1] ?? ''
const sum = (l: Money[]): Money[] => {
  const m = new Map<string, number>()
  for (const x of l) m.set(x.currency, (m.get(x.currency) ?? 0) + x.amount)
  return [...m].map(([currency, a]) => ({ currency, amount: Math.round(a * 100) / 100 }))
}

/** Margin = final sell − buy − incentive, as on the Rates card. */
export function buyFacts(buys: BuyRow[], sell: SellRow[]): BuyFacts {
  const boxes = sell.reduce((a, s) => a + s.qty, 0)
  const qtyOf = (b: BuyRow): number | null => {
    if (b.qty) return b.qty
    const same = sell.filter((s) => s.type === b.type)
    const near = same.length ? same : buys.length === 1 ? sell : buys.filter((x) => feet(x.type) === feet(b.type)).length === 1 ? sell.filter((s) => feet(s.type) === feet(b.type)) : []
    return near.reduce((a, s) => a + s.qty, 0) || null
  }
  const all = buys.map((b) => ({ ...b, qty: qtyOf(b) })), parts = all.filter((b) => b.rate > 0)
  const noBuy = !all.length || parts.length < all.length, noSell = !sell.length || sell.some((s) => !(s.rate > 0))
  const total = parts.length && parts.every((p) => p.qty) ? sum(parts.map((p) => ({ currency: p.currency, amount: p.qty! * p.rate }))) : null
  const whole = !noBuy && !noSell && !!total && all.reduce((a, b) => a + (b.qty ?? 0), 0) === boxes
  return {
    parts: parts.map(({ type, qty, currency, rate }) => ({ type, qty, currency, rate })), total,
    margin: whole ? sum([...sell.map((s) => ({ currency: s.currency, amount: s.qty * s.rate })), ...all.map((b) => ({ currency: b.currency, amount: -b.qty! * b.rate })), ...all.map((b) => ({ currency: sell[0].currency, amount: -b.qty! * b.incentive }))]) : null,
    lack: noBuy && noSell ? 'buy and sell' : noBuy ? 'buy' : noSell ? 'sell' : null,
  }
}

const n = (x: number, cur: string) => x.toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 })
export const moneyText = (l: Money[]): string => l.map((x) => `${x.amount < 0 ? '−' : ''}${x.currency} ${n(Math.abs(x.amount), x.currency)}`).join(' + ')
/** "3x20' at USD 1,200" */
export const partText = (p: BuyPart): string => { const f = feet(p.type), t = f ? `${f}'` : p.type; return p.qty ? `${p.qty}x${t} at ${p.currency} ${n(p.rate, p.currency)}` : `${p.currency} ${n(p.rate, p.currency)} per ${t}` }
