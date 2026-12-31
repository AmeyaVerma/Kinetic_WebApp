/** Security deposits of RKS and Kinetic (SQL 4073): money a customer leaves with us for one booking. Not a payment and not income until it is used on an invoice. */
export interface DepMove { id: string; kind: 'invoice' | 'returned'; amount: number; on: string; reference: string | null; mode: string | null; proof: string | null; note: string | null; by: string | null; off: boolean }
export interface Deposit {
  id: string; no: string; party_id: string; party: string; party_code: string | null; ff_id: string | null; booking_id: string | null; booking: string; on: string; amount: number; left: number; mode: string; reference: string
  bank: boolean; proof: string | null; note: string | null; by: string | null; voided_at: string | null; void_reason: string | null; /** the day the last box came back empty; null while one is out */ empty_on: string | null; do_out: boolean; moves: DepMove[]
}
export type DepView = 'after' | 'with' | 'all'
export const DEP_VIEWS: { key: DepView; label: string }[] = [{ key: 'after', label: 'Still with us after empty return' }, { key: 'with', label: 'All with us' }, { key: 'all', label: 'Every deposit' }]

export const isHeld = (d: Pick<Deposit, 'left' | 'voided_at'>) => !d.voided_at && Number(d.left) > 0.005
/** Every box is back empty and money is still with us: to be used on an invoice or given back. */
export const isDue = (d: Pick<Deposit, 'left' | 'voided_at' | 'empty_on'>) => isHeld(d) && !!d.empty_on
export const viewOf = (rows: Deposit[], v: DepView) => {
  const list = rows.filter((d) => (v === 'after' ? isDue(d) : v === 'with' ? isHeld(d) : true))
  return v === 'after' ? list.sort((a, b) => a.empty_on!.localeCompare(b.empty_on!) || a.no.localeCompare(b.no)) : list
}
export const heldSum = (rows: Deposit[]) => Math.round(rows.filter(isHeld).reduce((a, d) => a + Number(d.left), 0) * 100) / 100
/** whole days since the last empty return */
export const daysSince = (day: string, today: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 86400000))
export const daysWord = (n: number) => (n === 0 ? 'today' : n === 1 ? '1 day ago' : `${n} days ago`)
export function stateOf(d: Deposit): { text: string; tone: 'ok' | 'warn' | 'off' } {
  if (d.voided_at) return { text: 'Voided', tone: 'off' }
  if (!isHeld(d)) return { text: 'Settled', tone: 'off' }
  return d.empty_on ? { text: 'Empties back, still with us', tone: 'warn' } : { text: 'With us', tone: 'ok' }
}
export const bookingHref = (d: Pick<Deposit, 'ff_id' | 'booking'>) => `/${d.ff_id ? 'freight' : 'nvocc'}/${encodeURIComponent(d.booking)}?tab=invoicing`
/** What of an invoice a deposit can pay, in the invoice's own currency. */
export const canUse = (left: number, inv: { balance: number; rate: number }) => Math.round(Math.min(Number(inv.balance), Number(left) / (Number(inv.rate) || 1)) * 100) / 100
