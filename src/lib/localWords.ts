/** Words and amounts of the local charges lists (reefer tariff, SQL 4002; saved per booking, SQL 4098). */
const inr = (n: number) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2 })
export const money = (amount: number | null, currency: string) => (amount == null ? 'At actuals' : currency === 'USD' ? `$${inr(amount)}` : currency === 'INR' ? `₹${inr(amount)}` : `${currency} ${inr(amount)}`)
export const sumWords = (s: Record<string, number>) => Object.keys(s).sort().map((c) => money(s[c], c)).join(' + ') || 'Nothing set'

/** An amount as typed: '' = at actuals, undefined = not an amount */
export function typedAmount(t: string): number | null | undefined {
  const s = t.replace(/[,\s₹$]/g, '')
  return s === '' ? null : /^\d{1,9}(\.\d{1,2})?$/.test(s) ? Number(s) : undefined
}
export interface SheetDiff { name: string; was: string; now: string }
