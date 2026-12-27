/**
 * 17 Dec (Siddharth): a party's finance ledger, for customers and vendors alike, in INR (the currency of RKS's books in Zoho).
 * Debit = the party owes us more (sales invoice, debit note, a payment we made to them).
 * Credit = we owe them more, or they paid (receipt, credit note, vendor bill, vendor credit).
 * Balance = debits less credits: "Dr" means the party owes us, "Cr" means we owe the party.
 * Kept free of the database and of React so a unit test can load it.
 */
export type LedgerKind = 'Opening balance' | 'Sales invoice' | 'Debit note' | 'Credit note' | 'Receipt' | 'Vendor bill' | 'Vendor credit' | 'Payment made'
  // 19 Dec (change 4, SQL 1540): a vendor bill's TDS, advances, and what only Zoho itemises (write-offs, bank charges, journals)
  | 'TDS deducted' | 'Advance received' | 'Advance paid' | 'Write-off' | 'Bank charges' | 'Journal'

export interface LedgerEntry {
  date: string // yyyy-mm-dd
  kind: LedgerKind
  ref: string
  /** what a person reads under the reference: booking, original currency amount, UTR */
  note?: string | null
  debit: number
  credit: number
  /** the document the line came from, for the buttons on it (apply / void an advance) */
  doc?: ErpLedgerDoc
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
const ORDER: Record<LedgerKind, number> = {
  'Opening balance': 0, 'Sales invoice': 1, 'Debit note': 2, 'Vendor bill': 3, 'TDS deducted': 4, Journal: 5, 'Credit note': 6, 'Vendor credit': 7,
  'Advance received': 8, 'Advance paid': 9, Receipt: 10, 'Bank charges': 11, 'Write-off': 12, 'Payment made': 13,
}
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

/* ── From the ERP read (SQL 1268, extended by 1540) and from the Zoho read (edge function zoho-invoice, action ledger) ── */
export interface ErpLedgerDoc {
  kind: LedgerKind; date: string; ref: string; booking?: string | null; currency?: string | null; amount?: number | null; amount_inr: number; utr?: string | null
  /** ERP row id (invoice, receipt, bill, payment or advance) */
  id?: string | null
  /** the other number of the same document: the Zoho invoice number of an ERP invoice, our bill number of a vendor bill, Zoho's reference number */
  alt_ref?: string | null
  /** ERP: the Zoho payment the receipt was matched to. Zoho: the document's own Zoho id */
  zoho_id?: string | null
  zid?: string | null
  /** how a vendor bill was matched to the party (1540) */
  matched_by?: string | null
  /** what is still due on an invoice or a bill (invoice: in its own currency; bill: INR) */
  open_amount?: number | null
  /** what is left of an advance, INR */
  unapplied_inr?: number | null
  /** a journal line says its own side */
  side?: 'Dr' | 'Cr' | null
  /** a line of words under the reference (Zoho: bank charges, unused amount) */
  note?: string | null
}

const DEBIT_KINDS = new Set<LedgerKind>(['Sales invoice', 'Debit note', 'Payment made', 'TDS deducted', 'Advance paid'])
/** Debit (the party owes us more) or credit, by the kind of document; a journal line carries its own side. */
export const isDebit = (d: Pick<ErpLedgerDoc, 'kind' | 'side'>) => (d.kind === 'Journal' ? d.side === 'Dr' : DEBIT_KINDS.has(d.kind))
const fmt2 = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Each document becomes one ledger line, debit or credit by its kind. */
export function erpEntries(docs: ErpLedgerDoc[]): LedgerEntry[] {
  return docs.map((d) => {
    const a = Math.abs(Number(d.amount_inr) || 0)
    const debitSide = isDebit(d)
    const notes = [
      d.booking ? `Booking ${d.booking}` : '',
      d.currency && d.currency !== 'INR' && d.amount != null ? `${d.currency} ${fmt2(d.amount)}` : '',
      d.utr ? `UTR ${d.utr}` : '',
      d.matched_by && d.matched_by !== 'Agent linked to this party' ? `Matched by ${d.matched_by === 'GSTIN' ? 'GSTIN' : d.matched_by.toLowerCase()}` : '',
      (d.kind === 'Advance received' || d.kind === 'Advance paid') && d.unapplied_inr != null ? (Number(d.unapplied_inr) > 0.005 ? `Unapplied ₹${inr(Number(d.unapplied_inr))}` : 'Fully applied') : '',
      d.note ?? '',
    ]
    return { date: String(d.date).slice(0, 10), kind: d.kind, ref: d.ref || d.kind, note: notes.filter(Boolean).join(' · ') || null, debit: debitSide ? a : 0, credit: debitSide ? 0 : a, doc: d }
  })
}

/* ── ERP beside Zoho (19 Dec, change 4) ── */
export type CompareStatus = 'same' | 'amount' | 'erp-only' | 'zoho-only'
export interface CompareRow {
  date: string
  kind: LedgerKind
  /** ERP reference, or Zoho's when the line is only in Zoho */
  ref: string
  zohoRef: string | null
  /** signed INR: debit positive, credit negative; null when the side has no such line */
  erp: number | null
  zoho: number | null
  diff: number
  status: CompareStatus
  /** how the two lines were paired, or a note on the ERP side (TDS netted in) */
  how: string | null
}
export interface Comparison {
  rows: CompareRow[]
  erp: Ledger
  zoho: Ledger
  /** Zoho closing less ERP closing (Dr positive) */
  difference: number
  counts: Record<CompareStatus, number>
}

interface Item { d: ErpLedgerDoc; date: string; v: number; note: string | null; used: boolean }
const signed = (d: ErpLedgerDoc) => (isDebit(d) ? 1 : -1) * Math.abs(Number(d.amount_inr) || 0)
const key = (s?: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const days = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000)

/**
 * Pairs each ERP line with the same document in Zoho and says where they differ. Pairing, first match wins:
 *   1. the Zoho payment the ERP receipt was matched to (Zoho id);
 *   2. the reference: ERP number or its Zoho number / bill number against Zoho's number, or the same UTR, on the same side;
 *   3. same side, amount within ₹1 and dates within 10 days.
 * Zoho keeps a purchase bill net of its TDS, so the ERP's "TDS deducted" line is netted into its bill before pairing.
 * Lines dated on or before the party's opening-balance date are inside the opening balance and left out, as in the ledger.
 */
export function compareLedgers(erpDocs: ErpLedgerDoc[], zohoDocs: ErpLedgerDoc[], opening: LedgerOpening | null, from: string, to: string): Comparison {
  const mk = (d: ErpLedgerDoc, note: string | null = null): Item => ({ d, date: String(d.date).slice(0, 10), v: signed(d), note, used: false })
  // ERP: net each bill's TDS into the bill
  const tds = new Map<string, number>()
  for (const d of erpDocs) if (d.kind === 'TDS deducted' && d.id) tds.set(d.id, (tds.get(d.id) ?? 0) + Math.abs(Number(d.amount_inr) || 0))
  const erp: Item[] = []
  for (const d of erpDocs) {
    if (!d.date || !Number(d.amount_inr)) continue
    if (d.kind === 'TDS deducted' && d.id && erpDocs.some((b) => b.kind === 'Vendor bill' && b.id === d.id)) continue
    const it = mk(d)
    const t = d.kind === 'Vendor bill' && d.id ? tds.get(d.id) ?? 0 : 0
    if (t) { it.v = r2(it.v + t); it.note = `Net of TDS ₹${inr(t)}` }
    erp.push(it)
  }
  const zoho = zohoDocs.filter((d) => d.date && Number(d.amount_inr)).map((d) => mk(d))
  const pairable = (z: Item) => z.d.kind !== 'Bank charges'
  const pairs: [Item, Item, string][] = []
  const take = (e: Item, pick: (z: Item) => boolean, how: string, rank: (z: Item) => number) => {
    if (e.used) return
    const c = zoho.filter((z) => !z.used && pairable(z) && pick(z)).sort((a, b) => rank(a) - rank(b))[0]
    if (c) { e.used = true; c.used = true; pairs.push([e, c, how]) }
  }
  const same = (e: Item, z: Item) => Math.sign(e.v) === Math.sign(z.v)
  const near = (e: Item) => (z: Item) => Math.abs(Math.abs(z.v) - Math.abs(e.v)) + days(z.date, e.date)
  for (const e of erp) if (e.d.zoho_id) take(e, (z) => !!z.d.zid && z.d.zid === e.d.zoho_id, 'Zoho payment match', near(e))
  for (const e of erp) {
    const ek = [key(e.d.ref), key(e.d.alt_ref)].filter(Boolean)
    const eu = key(e.d.utr)
    take(e, (z) => same(e, z) && ((!!key(z.d.ref) && ek.includes(key(z.d.ref))) || (!!eu && eu === key(z.d.utr))), 'Same reference', near(e))
  }
  for (const e of erp) take(e, (z) => same(e, z) && Math.abs(Math.abs(z.v) - Math.abs(e.v)) <= 1 && days(z.date, e.date) <= 10, 'Same amount and date', (z) => days(z.date, e.date))

  const rows: CompareRow[] = []
  for (const [e, z, how] of pairs) {
    // Zoho credits a customer the full payment and books its bank charges apart; where the ERP holds the full amount, fold them in
    let zv = z.v; let extra = ''
    const bc = z.d.zid ? zoho.find((x) => !x.used && x.d.kind === 'Bank charges' && x.d.zid === z.d.zid) : undefined
    if (bc && Math.abs(e.v - (zv + bc.v)) <= 1 && Math.abs(e.v - zv) > 1) { bc.used = true; zv = r2(zv + bc.v); extra = `Zoho: incl. bank charges ₹${inr(bc.v)}` }
    const diff = r2(zv - e.v)
    rows.push({ date: e.date, kind: e.d.kind, ref: e.d.ref, zohoRef: z.d.ref, erp: r2(e.v), zoho: r2(zv), diff, status: Math.abs(diff) <= 1 ? 'same' : 'amount', how: [how, e.note, extra].filter(Boolean).join(' · ') })
  }
  for (const e of erp) if (!e.used) rows.push({ date: e.date, kind: e.d.kind, ref: e.d.ref, zohoRef: null, erp: r2(e.v), zoho: null, diff: r2(-e.v), status: 'erp-only', how: e.note })
  for (const z of zoho) if (!z.used) rows.push({ date: z.date, kind: z.d.kind, ref: z.d.ref, zohoRef: z.d.ref, erp: null, zoho: r2(z.v), diff: r2(z.v), status: 'zoho-only', how: z.d.note ?? null })
  const cut = opening?.date ?? null
  const shown = rows
    .filter((r) => (!cut || r.date > cut) && r.date >= from && r.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || a.ref.localeCompare(b.ref))
  const counts: Record<CompareStatus, number> = { same: 0, amount: 0, 'erp-only': 0, 'zoho-only': 0 }
  for (const r of shown) counts[r.status]++
  const e = buildLedger(erpEntries(erpDocs), opening, from, to)
  const z = buildLedger(erpEntries(zohoDocs), opening, from, to)
  return { rows: shown, erp: e, zoho: z, difference: r2(z.closing - e.closing), counts }
}

/** What Zoho itself says the party's balance is (Dr positive): receivable less unused credits, less payable plus unused vendor credits. */
export function zohoOwnBalance(c: { outstanding_receivable?: number | null; outstanding_payable?: number | null; unused_credits_receivable?: number | null; unused_credits_payable?: number | null }): number | null {
  if (c.outstanding_receivable == null && c.outstanding_payable == null) return null
  return r2(Number(c.outstanding_receivable ?? 0) - Number(c.unused_credits_receivable ?? 0) - Number(c.outstanding_payable ?? 0) + Number(c.unused_credits_payable ?? 0))
}
/** All Zoho documents listed, added up to today (Dr positive), to set beside Zoho's own balance. */
export const zohoListedTotal = (docs: ErpLedgerDoc[]) => r2(docs.reduce((s, d) => s + signed(d), 0))

/* ── What a customer owes and what credit is free, today (kr/012) ── */
export interface Standing { /** still to pay on issued invoices and debit notes */ owes: number; /** advances not used yet, plus money paid too much */ free: number; /** owes less free: positive = still to pay, negative = in credit */ net: number; advances: number }
const SALES = new Set<LedgerKind>(['Sales invoice', 'Debit note', 'Credit note', 'Receipt', 'Advance received'])
/**
 * The customer side only; purchase bills are not in it. Net is the ledger's own balance of these lines, so the figures and the ledger cannot disagree.
 * An advance counts once: its ledger line is the money coming in, "unapplied" is what is still free of it. Whatever the period on screen, this is today's standing.
 */
export function customerStanding(docs: ErpLedgerDoc[], opening: LedgerOpening | null): Standing {
  const cut = opening?.date ?? null
  const live = docs.filter((d) => SALES.has(d.kind) && (!cut || String(d.date).slice(0, 10) > cut))
  const net = r2(Number(opening?.amount || 0) + live.reduce((s, d) => s + signed(d), 0))
  const advances = r2(docs.reduce((s, d) => s + (d.kind === 'Advance received' ? Math.max(0, Number(d.unapplied_inr) || 0) : 0), 0))
  // paid more than the invoice: what is due on it is below zero, in the invoice's own currency
  const over = live.reduce((s, d) => s + ((d.kind === 'Sales invoice' || d.kind === 'Debit note') && Number(d.open_amount) < -0.005 ? -Number(d.open_amount) * (Number(d.amount) ? Number(d.amount_inr) / Number(d.amount) : 1) : 0), 0)
  let free = r2(advances + over), owes = r2(net + free)
  if (owes < 0) { free = r2(free - owes); owes = 0 } // a credit note with nothing left to set it against
  return { owes, free, net, advances }
}
/** The same three from Zoho Books, for a party linked there; null when Zoho gave no figure. */
export function zohoStanding(c: { outstanding_receivable?: number | null; unused_credits_receivable?: number | null } | null | undefined): Standing | null {
  if (c?.outstanding_receivable == null) return null
  const owes = r2(Number(c.outstanding_receivable)), free = r2(Number(c.unused_credits_receivable ?? 0))
  return { owes, free, net: r2(owes - free), advances: 0 }
}
