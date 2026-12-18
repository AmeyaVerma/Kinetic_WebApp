/**
 * 17 Dec (Siddharth): a party's finance ledger, for customers and vendors alike, in INR (the currency of RKS's books in Zoho).
 * Debit = the party owes us more (sales invoice, debit note, a payment we made to them).
 * Credit = we owe them more, or they paid (receipt, credit note, vendor bill, vendor credit).
 * Balance = debits less credits: "Dr" means the party owes us, "Cr" means we owe the party.
 * Kept free of the database and of React so a unit test can load it.
 */
export type LedgerKind = 'Opening balance' | 'Sales invoice' | 'Debit note' | 'Credit note' | 'Receipt' | 'Vendor bill' | 'Vendor credit' | 'Payment made'

export interface LedgerEntry {
  date: string // yyyy-mm-dd
  kind: LedgerKind
  ref: string
  /** what a person reads under the reference: booking, original currency amount, UTR */
  note?: string | null
  debit: number
  credit: number
}

export interface LedgerOpening { amount: number; date: string | null }

export interface LedgerRow extends LedgerEntry { balance: number }
export interface Ledger {
  opening: number
  rows: LedgerRow[]
  closing: number
  totalDebit: number
  totalCredit: number
  /** documents dated on or before the opening-balance date, left out because the opening balance already holds them */
  insideOpening: number
}

// On one day, documents that raise the balance come before the payments that settle them.
const ORDER: Record<LedgerKind, number> = { 'Opening balance': 0, 'Sales invoice': 1, 'Debit note': 2, 'Vendor bill': 3, 'Credit note': 4, 'Vendor credit': 5, Receipt: 6, 'Payment made': 7 }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function buildLedger(entries: LedgerEntry[], opening: LedgerOpening | null, from: string, to: string): Ledger {
  const cut = opening?.date ?? null
  let insideOpening = 0
  const live: LedgerEntry[] = []
  for (const e of entries) {
    if (!e.date || (!e.debit && !e.credit)) continue
    if (cut && e.date <= cut) { insideOpening++; continue }
    live.push(e)
  }
  live.sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || a.ref.localeCompare(b.ref))
  // The party's own opening balance counts from its date (or from the start when it has none)
  let open = opening && (!cut || cut < from) ? Number(opening.amount || 0) : 0
  for (const e of live) if (e.date < from) open += e.debit - e.credit
  open = r2(open)
  let bal = open
  let dr = 0, cr = 0
  const rows: LedgerRow[] = []
  // An opening balance dated inside the period shows as its own line on that date
  const openLine = opening && cut && cut >= from && cut <= to && Number(opening.amount) ? Number(opening.amount) : 0
  const inPeriod = live.filter((e) => e.date >= from && e.date <= to)
  if (openLine) inPeriod.unshift({ date: cut as string, kind: 'Opening balance', ref: 'Opening balance', note: 'Brought forward from the old books', debit: openLine > 0 ? openLine : 0, credit: openLine < 0 ? -openLine : 0 })
  for (const e of inPeriod) {
    bal = r2(bal + e.debit - e.credit)
    if (e.kind !== 'Opening balance') { dr += e.debit; cr += e.credit }
    rows.push({ ...e, balance: bal })
  }
  return { opening: open, rows, closing: bal, totalDebit: r2(dr), totalCredit: r2(cr), insideOpening }
}

const inr = (n: number) => Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** "12,500.00 Dr", "4,000.00 Cr", "0.00" */
export const drCr = (n: number) => (Math.abs(n) < 0.005 ? '0.00' : `${inr(n)} ${n > 0 ? 'Dr' : 'Cr'}`)
export const amt = (n: number) => (n ? inr(n) : '')
/** What the balance means, in words */
export const balanceMeaning = (n: number, name = 'The party') => (Math.abs(n) < 0.005 ? 'Nothing is owed either way.' : n > 0 ? `${name} owes us ₹${inr(n)}.` : `We owe ${name} ₹${inr(n)}.`)

/* ── From the ERP read (SQL 1268, party_ledger) ── */
export interface ErpLedgerDoc { kind: LedgerKind; date: string; ref: string; booking?: string | null; currency?: string | null; amount?: number | null; amount_inr: number; utr?: string | null }

/** Each ERP document becomes one ledger line, debit or credit by its kind. */
export function erpEntries(docs: ErpLedgerDoc[]): LedgerEntry[] {
  return docs.map((d) => {
    const a = Math.abs(Number(d.amount_inr) || 0)
    const debitSide = d.kind === 'Sales invoice' || d.kind === 'Debit note' || d.kind === 'Payment made'
    const notes = [d.booking ? `Booking ${d.booking}` : '', d.currency && d.currency !== 'INR' && d.amount != null ? `${d.currency} ${Number(d.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '', d.utr ? `UTR ${d.utr}` : '']
    return { date: String(d.date).slice(0, 10), kind: d.kind, ref: d.ref || d.kind, note: notes.filter(Boolean).join(' · ') || null, debit: debitSide ? a : 0, credit: debitSide ? 0 : a }
  })
}
