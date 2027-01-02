import { inR, type FInvoice, type Range } from './companyFigures.ts'
import { ckey, type OwedDoc } from './customerFigures.ts'
/**
 * The Money page and Outstanding ageing (January changes 31 and 39), RKS and Kinetic: pure rules over money_figures and agent_soa_net (SQL 4089).
 *  Payables billed  purchase invoices of the period with GST: the bill in Zoho, or the uploaded file while Zoho does not have it.
 *  Ageing           days from the date of the invoice, not from its due date. Approved proformas not paid yet count, as everywhere in Outstanding.
 */
export type BillKind = 'freight' | 'local' | 'both' | 'other' | 'slot' | 'terminal' | 'haulage' | 'depot' | 'repair'
export interface Bill { id: string; no: string; party: string; d: string | null; due: string | null; inr: number; bal: number; kind: BillKind; z: boolean; ff: string | null; nv: string | null; ref: string | null }
export interface MoneyData { today: string; bills: Bill[]; unread: number; owed: OwedDoc[]; kinds: Record<string, string> }
export interface SoaNet { credit: number; paid: number; net: number; /** of the credit, on bookings with no MBL terms */ blank: number; agents: { id: string | null; name: string; credit: number; paid: number; net: number }[] }

const add = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0)
export const BILL_WORD: Record<BillKind, string> = { freight: 'Freight', local: 'Local', both: 'Freight and local', other: 'Other', slot: 'Slot', terminal: 'Terminal', haulage: 'Haulage', depot: 'Depot', repair: 'Repair' }
export const billsIn = (m: MoneyData, r: Range) => m.bills.filter((b) => inR(b.d, r))
/** "12 freight · 48 local" */
export function billWords(l: Bill[]): string {
  const n = new Map<BillKind, number>(); for (const b of l) n.set(b.kind, (n.get(b.kind) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${c} ${BILL_WORD[k].toLowerCase()}`).join(' · ')
}
export const billState = (b: Bill, today: string): 'Paid' | 'Past due' | 'Open' => (b.bal < 1 ? 'Paid' : b.due && b.due < today ? 'Past due' : 'Open')
/** What is left on a sales invoice: paid, part of it, all of it. */
export function saleState(i: FInvoice, owed: OwedDoc[]): 'Paid' | 'Part paid' | 'Outstanding' | 'Credit note' {
  if (i.kind === 'Credit Note') return 'Credit note'
  const o = owed.find((x) => x.id === i.id)
  return !o ? 'Paid' : o.inr < i.inr - 1 ? 'Part paid' : 'Outstanding'
}
export interface Aged { key: string; name: string; n: number; a: number; b: number; c: number; sum: number; /** days of its oldest invoice */ oldest: number | null }
export const ageOf = (d: string | null | undefined, today: string) => (d ? Math.max(0, Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000)) : null)
/** Per customer in three bands, the largest first. An invoice without a date stands in the first band. */
export function ageing(owed: OwedDoc[], today: string): Aged[] {
  const m = new Map<string, Aged>()
  for (const o of owed) {
    const key = ckey(o.cid, o.party), x = m.get(key) ?? { key, name: o.party, n: 0, a: 0, b: 0, c: 0, sum: 0, oldest: null }, age = ageOf(o.d, today)
    x.n++; x.sum += o.inr; x[(age ?? 0) <= 30 ? 'a' : age! <= 60 ? 'b' : 'c'] += o.inr
    if (age !== null) x.oldest = Math.max(x.oldest ?? 0, age)
    m.set(key, x)
  }
  return [...m.values()].sort((x, y) => y.sum - x.sum || x.name.localeCompare(y.name))
}
export const total = (l: { inr: number }[]) => add(l, (x) => x.inr)
