/**
 * The RKS agent SOA (mockup 6): one agent, one month of booking dates. Every sum is worked out in the database (rks_soa_sheet, SQL 3350);
 * this file only names the figures and lays them out for the screen and the files. Pure, so the tests can load it.
 *
 * Two files that never mix:
 *   our copy     = summary sheet, detailed sheet, credits and the net, with sell, buy, margin, incentive and what the line charged. Admins only.
 *   agent's copy = booking, BL, route, containers, dates, freight terms, our debit, the agent's credits and the balance. It is built from a list
 *                  of allowed columns, so no buy, sell, payable, incentive, margin or rebate with somebody else can reach it.
 */
export type Terms = 'Collect' | 'Prepaid'
export interface SoaRow {
  id: string; ref: string; date: string | null; hbl: string | null; mbl: string | null; pol: string | null; pod: string | null
  containers: number; mix: string | null; by_size: Record<string, number> | null; shipper: string | null; consignee: string | null
  etd: string | null; eta: string | null; arrived: string | null; terms: Terms | null; has_rates: boolean; other_cur: number
  sell: number; buy: number; payable: number | null; rebate: number; rebate_dir: 'from' | 'to'; rebate_with: string | null; to_invoice: number
  incentive: number; line_paid: number | null; line_nos: string | null; margin: number | null; margin_actual: boolean
}
export interface SoaEntry { id: string; ref: string | null; what: string; amount: number; currency: string; asked_on: string | null; paper_path: string | null; paper_name: string | null; /** the debit note this line is (SQL 4043) */ note_id?: string | null }
export interface SoaTotals {
  bookings: number; containers: number; sell: number; buy: number; payable: number; incentive: number; line_paid: number; margin: number
  rebate: number; charges: number; credits: number; to_invoice: number; net: number; no_terms: number; no_rates: number; waiting_rebate: number; other_cur: number
  /** charges already on a debit note of their own (SQL 4043): in the net, not in to_invoice */ noted?: number
}
export interface RebateInvoice {
  /** the company it was raised for when that is not this one (SQL 3542); currency: Kinetic's notes only, else USD */ issuer?: import('./agentPapers').AgentPapers | null; currency?: string
  id: string; invoice_no: string; invoice_date: string; bill_to_name: string; bill_to_address: string | null; bill_to_country: string; lut_number: string
  amount: number; fx_rate: number; amount_inr: number; amount_in_words: string | null; created_by_name: string | null
  lines: { what: string; ref: string | null; bl?: string | null; mix?: string | null; amount: number }[]
  /** the shipments a debit note to an agent is for, with the containers of each (SQL 4046) */ bls?: NoteBl[] | null
}
export interface NoteBl { id: string; ref: string; /** the shipping line's booking no.: '' when not typed yet, null for our own line (NVOCC) */ line_no?: string | null; hbl: string | null; pol: string | null; pod: string | null; boxes: { no: string | null; size: string | null }[]; n: number; mix: string | null; /** as printed, only on a note that is made: booking no.-HBL no.-3x20 */ label?: string }
export interface SoaSheet {
  agent: { id: string; name: string; country: string | null; address: string | null }
  month: { id: string; status: 'Draft' | 'Reopened' | 'Finalised' | 'Completed'; opening: number | null; net: number | null; approved_by: string | null; approved_at: string | null
    sent_at: string | null; sent_by: string | null; sent_note: string | null; carried_into?: string | null; receipt_name: string | null; receipt_path: string | null; completed_at: string | null } | null
  sheet: { rows: SoaRow[]; left_out: { ref: string; why: string }[]; credits: SoaEntry[]; charges: SoaEntry[]; not_usd: SoaEntry[]; totals: SoaTotals }
  live_net: number; live_bookings: number; carry: { month: string; amount: number; status: string }[]; missing: string[]
  invoice: RebateInvoice | null; cancelled: { no: string; amount: number; reason: string; by: string | null; at: string }[]
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/** 1,200.00 */
export const amt = (n: number | null | undefined) => (n === null || n === undefined ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
/** 2026-12-05 -> 05/12/2026 */
export const dmy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '')

/** What the agent owes in the end: this month's net, the months before that are not settled, and the balance typed at the start. */
export function balance(s: Pick<SoaSheet, 'sheet' | 'carry' | 'month'>) {
  const carried = r2(s.carry.reduce((n, c) => n + Number(c.amount), 0))
  const opening = Number(s.month?.opening ?? 0)
  const total = r2(s.sheet.totals.net + carried + opening)
  return { net: s.sheet.totals.net, carried, opening, total, words: total > 0 ? 'Agent owes us' : total < 0 ? 'We owe the agent' : 'Nothing to settle' }
}

/** 25X20 + 2X40 */
export function mixOf(rows: Pick<SoaRow, 'by_size'>[]) {
  const t = new Map<string, number>()
  for (const r of rows) for (const [k, n] of Object.entries(r.by_size ?? {})) t.set(k, (t.get(k) ?? 0) + Number(n))
  return [...t.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${n}X${k}`).join(' + ')
}

/** Arrived destination: the date it arrived, else the ETA said as an ETA. */
export const arrivedText = (r: Pick<SoaRow, 'arrived' | 'eta'>) => (r.arrived ? dmy(r.arrived) : r.eta ? `ETA ${dmy(r.eta)}` : '')

/* ── the files: a workbook is a list of sheets, a sheet is a table with some lines above and below it; the PDF prints the same tables ── */
export interface FileCol { label: string; num?: boolean; w: number }
export interface FileSheet { name: string; cols: FileCol[]; rows: (string | number | null)[][]; total?: (string | number | null)[]; foot?: [string, number][]; /** the currency in the heading of this table when it is not the statement's own */ currency?: string }

const entryRows = (list: SoaEntry[]) => list.map((e) => [e.asked_on ? dmy(e.asked_on) : '', e.ref ?? '', e.what, e.amount])
const netLines = (s: SoaSheet): [string, number][] => {
  const b = balance(s), t = s.sheet.totals
  return [
    ['Rebates to invoice', t.rebate], ...(t.charges ? [['Other charges to the agent', t.charges] as [string, number]] : []), ['Less credits asked for', -t.credits], ['Net for the month', t.net],
    ...s.carry.map((c): [string, number] => [`Brought forward from ${dmy(c.month).slice(3)}`, Number(c.amount)]),
    ...(b.opening ? [['Previous balance', b.opening] as [string, number]] : []), [b.words, Math.abs(b.total)],
  ]
}

export function ourCopy(s: SoaSheet): FileSheet[] {
  const { rows, totals: t } = s.sheet
  return [
    { name: 'Summary', cols: [
      { label: 'Booking date', w: 11 }, { label: 'Booking no.', w: 17 }, { label: 'POL', w: 14 }, { label: 'POD', w: 14 }, { label: 'Containers', w: 12 }, { label: 'Shipper', w: 22 }, { label: 'Consignee', w: 22 },
      { label: 'ETD origin', w: 11 }, { label: 'Arrived destination', w: 15 }, { label: 'Agent', w: 15 }, { label: 'Freight', w: 10 }, { label: 'Sell', num: true, w: 12 }, { label: 'Buy', num: true, w: 12 }, { label: 'Margin actual', num: true, w: 12 }, { label: 'Rebate to invoice', num: true, w: 12 }],
      rows: rows.map((r) => [dmy(r.date), r.ref, r.pol, r.pod, r.mix, r.shipper, r.consignee, dmy(r.etd), arrivedText(r), s.agent.name, r.terms ?? 'Not set', r.sell, r.buy, r.margin, r.to_invoice]),
      total: [`${t.bookings} booking${t.bookings === 1 ? '' : 's'}`, '', '', '', mixOf(rows), '', '', '', '', '', '', t.sell, t.buy, t.margin, t.rebate], foot: netLines(s) },
    { name: 'Detailed', cols: [
      { label: 'Booking no.', w: 17 }, { label: 'Containers', w: 12 }, { label: 'Freight', w: 10 }, { label: 'Sell', num: true, w: 12 }, { label: 'Buy', num: true, w: 12 }, { label: 'Payable to line', num: true, w: 13 },
      { label: 'Rebate', num: true, w: 12 }, { label: 'Rebate with', w: 22 }, { label: 'Incentive', num: true, w: 12 }, { label: 'Actual paid to line', num: true, w: 13 }, { label: 'Line invoice no.', w: 22 }, { label: 'Margin', num: true, w: 12 }, { label: 'Margin from', w: 16 }],
      rows: rows.map((r) => [r.ref, r.mix, r.terms ?? 'Not set', r.sell, r.buy, r.payable, r.rebate_dir === 'to' ? -r.rebate : r.rebate, r.rebate ? `${r.rebate_dir === 'to' ? 'To' : 'From'} ${r.rebate_with ?? ''}` : '', r.incentive, r.line_paid, r.line_nos,
        r.margin, r.margin === null ? '' : r.margin_actual ? 'Line invoice' : 'Typed buy']),
      total: ['Total', mixOf(rows), '', t.sell, t.buy, t.payable, '', '', t.incentive, t.line_paid, '', t.margin, ''] },
    ...(s.sheet.credits.length || s.sheet.charges.length ? [{ name: 'Credits', cols: [{ label: 'Asked on', w: 12 }, { label: 'Booking no.', w: 17 }, { label: 'For', w: 44 }, { label: 'Credit', num: true, w: 13 }, { label: 'Charge', num: true, w: 13 }],
      rows: [...entryRows(s.sheet.credits).map((r) => [...r, null]), ...entryRows(s.sheet.charges).map((r) => [r[0], r[1], r[2], null, r[3]])], total: ['Total', '', '', t.credits, t.charges] } as FileSheet] : []),
  ]
}

export function agentCopy(s: SoaSheet): FileSheet[] {
  const { rows, credits, charges, totals: t } = s.sheet
  const body: (string | number | null)[][] = rows.map((r) => [dmy(r.date), r.ref, r.hbl || r.mbl, r.pol, r.pod, r.mix, r.shipper, r.consignee, dmy(r.etd), arrivedText(r), r.terms ?? '', r.to_invoice || null, null])
  const line = (e: SoaEntry, debit: boolean) => [e.asked_on ? dmy(e.asked_on) : '', e.ref ?? '', '', '', '', '', e.what, '', '', '', '', debit ? e.amount : null, debit ? null : e.amount]
  const b = balance(s)
  return [{ name: 'Statement of account', cols: [
    { label: 'Booking date', w: 11 }, { label: 'Booking no.', w: 17 }, { label: 'BL no.', w: 19 }, { label: 'POL', w: 14 }, { label: 'POD', w: 14 }, { label: 'Containers', w: 12 }, { label: 'Shipper', w: 22 }, { label: 'Consignee', w: 22 },
    { label: 'ETD origin', w: 11 }, { label: 'Arrived destination', w: 15 }, { label: 'Freight', w: 10 }, { label: 'Debit', num: true, w: 12 }, { label: 'Credit', num: true, w: 12 }],
    rows: [...body, ...charges.map((e) => line(e, true)), ...credits.map((e) => line(e, false))],
    total: [`${t.bookings} booking${t.bookings === 1 ? '' : 's'}`, '', '', '', '', mixOf(rows), '', '', '', '', '', r2(t.to_invoice + (t.noted ?? 0)), t.credits],
    foot: [...s.carry.map((c): [string, number] => [`Brought forward from ${dmy(c.month).slice(3)}`, Number(c.amount)]), ...(b.opening ? [['Previous balance', b.opening] as [string, number]] : []),
      [b.total > 0 ? 'Balance due to us (USD)' : b.total < 0 ? 'Balance due to you (USD)' : 'Balance (USD)', Math.abs(b.total)]] }]
}

/** The steps an RKS month moves through. */
export const soaStep = (m: SoaSheet['month']) => (!m ? 'Not started' : m.status === 'Completed' ? 'Settled' : m.status === 'Finalised' ? (m.sent_at ? 'Sent' : 'Approved') : 'Draft')
