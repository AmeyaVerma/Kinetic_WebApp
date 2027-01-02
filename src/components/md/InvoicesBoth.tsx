import type { ReactNode } from 'react'
import { buySide, compareTwo, saleSide, type PairRow } from '../../lib/invoicePair'
import { FigTable, type Col } from '../figures/FigTable'
import { AdminOnly, Card } from '../ops/ui'
import { fmtDay, inr } from '../ops/format'
import type { DocToOpen } from './DocPdf'
import { MdNote, MdWait } from './MdRow'
import type { BookingInvoices, BuyRow, SaleRow } from './useBookingInvoices'
import './booking.css'

/**
 * Every sales and purchase invoice of a booking in two columns (January change 8): tick any two and compare them, press one to open its PDF.
 */
const SALE: Record<string, string> = { freight: 'Freight', local: 'Local charges', additional_local: 'Additional local charges', detention: 'Detention', repair: 'Repair' }
const BUY: Record<string, string> = { freight: 'Freight', local: 'Local charges', slot: 'Slot', terminal: 'Terminal', haulage: 'Haulage', depot: 'Depot', repair: 'Repair', other: 'Other charges' }
const cash = (cur: string, n: number) => (cur === 'INR' ? inr(n) : `${cur} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`)
const saleWhat = (s: SaleRow) => (s.kind === 'Debit Note' || s.kind === 'Credit Note' ? s.kind : `${SALE[s.type ?? ''] ?? s.kind}${s.kind === 'Proforma' ? ', proforma' : ''}`)
const buyWhat = (b: BuyRow) => BUY[b.kind] ?? 'Line or vendor invoice'
const saleDoc = (s: SaleRow): DocToOpen => ({ kind: 'sale', id: s.id, title: `${s.kind} ${s.no}`, sub: s.party ?? undefined })
const buyDoc = (b: BuyRow): DocToOpen => ({ kind: 'buy', id: b.id, title: b.no || 'Line or vendor invoice', sub: b.vendor ?? undefined })

export function InvoicesBoth({ got, customer, head, state, ticked, onTick, onCompare, onOpen }: {
  got: BookingInvoices | null | undefined; customer: string | null; /** what the customer owes, in the corner */ head?: ReactNode; /** paid, or what is left on one of our invoices */ state?: (id: string) => ReactNode
  ticked: string[]; onTick: (id: string) => void; onCompare: () => void; onOpen: (d: DocToOpen) => void
}) {
  const row = (id: string, no: string, sub: string, amount: string | null, doc: DocToOpen, more?: ReactNode) => (
    <li key={id} className="mdb-inv">
      <label className="mdb-tick"><input type="checkbox" checked={ticked.includes(id)} onChange={() => onTick(id)} aria-label={`Compare ${no}`} /></label>
      <button type="button" className="mdb-open" onClick={() => onOpen(doc)} aria-label={`Open the PDF of ${no}`}><b className="break-all">{no}</b><span>{sub}</span></button>
      <span className="mdb-amt"><b className="tabular-nums">{amount ?? <span className="font-normal text-text-muted">Amount not read</span>}</b>{more}</span>
    </li>)
  const by = [...new Set((got?.buys ?? []).map((b) => b.vendor).filter(Boolean))]
  return (
    <Card title={<span className="inline-flex items-center gap-2">Invoices, side by side <AdminOnly /></span>} right={<button type="button" className="ops-btn ops-btn-primary" disabled={ticked.length !== 2} onClick={onCompare} data-testid="compare-two">{ticked.length === 2 ? 'Compare the 2 ticked' : 'Tick 2 to compare'}</button>}>
      {got === undefined ? <MdWait /> : got === null ? <MdNote>The invoices could not be read just now. Reload to try again.</MdNote> : <div data-testid="invoices-both">
        <div className="mdb-two">
          <div><p className="mdb-head">Sales invoices{customer ? ` · billed to ${customer}` : ''}{head && <span>{head}</span>}</p>
            {got.sales.length ? <ul>{got.sales.map((s) => row(s.id, s.no, [saleWhat(s), s.date && fmtDay(s.date)].filter(Boolean).join(' · '), s.total === null ? null : `${s.kind === 'Credit Note' ? '−' : ''}${cash(s.currency, s.total)}`, saleDoc(s), state?.(s.id)))}</ul> : <p className="mdb-none">Not invoiced yet.</p>}</div>
          <div><p className="mdb-head">Purchase invoices{by.length === 1 ? ` · billed by ${by[0]}` : ''}</p>
            {got.buys.length ? <ul>{got.buys.map((b) => row(b.id, b.no, [buyWhat(b), by.length === 1 ? null : b.vendor, b.date && fmtDay(b.date), b.copyOf ? `same as ${b.copyOf}` : null].filter(Boolean).join(' · '), b.total === null ? null : cash(b.totalIn, b.total), buyDoc(b)))}</ul> : <p className="mdb-none">Nothing uploaded yet.</p>}</div>
        </div>
        <p className="cf-foot" style={{ paddingTop: 10 }}>Tick any two and press Compare. Tap an invoice to open its PDF. Amounts are with GST.</p>
      </div>}
    </Card>
  )
}

/** Two invoices against one another, per container, before GST, in rupees. */
export function CompareTwo({ got, ids, boxes, of, onOpen }: { got: BookingInvoices | null | undefined; ids: string[]; boxes: number; /** booking and customer, for the files */ of: string; onOpen: (d: DocToOpen) => void }) {
  if (got === undefined) return <Card><MdWait /></Card>
  if (got === null) return <Card><MdNote>The invoices could not be read just now. Reload to try again.</MdNote></Card>
  const one = (id: string) => {
    const s = got.sales.find((x) => x.id === id), b = got.buys.find((x) => x.id === id)
    return s ? { sale: true, no: s.no, head: `${s.kind === 'Tax Invoice' ? 'Sales invoice' : s.kind} ${s.no}`, sub: [s.party && `To ${s.party}`, s.date && fmtDay(s.date), saleWhat(s).toLowerCase()].filter(Boolean).join(' · '), side: saleSide(s), doc: saleDoc(s) }
      : b ? { sale: false, no: b.no, head: `Purchase invoice ${b.no}`, sub: [b.vendor && `From ${b.vendor}`, b.date && fmtDay(b.date), buyWhat(b).toLowerCase()].filter(Boolean).join(' · '), side: buySide(b), doc: buyDoc(b) } : null
  }
  const two = ids.map(one)
  if (two.length !== 2 || !two[0] || !two[1]) return <Card><MdNote>One of these two invoices is no longer on this booking.</MdNote></Card>
  // the sale on the left, whichever was ticked first
  const [a, b] = !two[0].sale && two[1].sale ? [two[1], two[0]] : [two[0], two[1]], mixed = a.sale && !b.sale
  const heads = mixed ? ['Sales', 'Purchase'] : [a.no, b.no], last = mixed ? 'Margin' : 'Difference', n = Math.max(1, boxes)
  const unread = [a, b].filter((x) => !x.side)
  const pair = a.side && b.side ? compareTwo(a.side, b.side) : null
  const meet = !!pair?.rows.some((r) => r.a !== null && r.b !== null) // two invoices with no charge in common have no margin between them
  const each = (v: number | null) => (v === null ? null : Math.round((v / n) * 100) / 100), gap = (r: { a: number | null; b: number | null }) => (r.a === null || r.b === null ? null : each(r.a - r.b))
  const money = (v: number) => `${v < 0 ? '−' : ''}${inr(Math.abs(v))}`, tone = (v: number) => (mixed ? (v < 0 ? 'cf-down' : 'cf-up') : '')
  const cell = (v: number | null, other?: string) => (other ? <span className="text-text-muted">{v === null ? '' : `${money(v)} + `}{other}, all containers</span> : v === null ? <span className="oex-mut">—</span> : money(v))
  const cols: Col<PairRow>[] = [
    { head: boxes ? 'Charge, per container' : 'Charge', v: (r) => r.name, wrap: true },
    { head: heads[0], v: (r) => each(r.a), show: (r) => cell(each(r.a), r.aIn), num: true, sum: pair ? each(pair.a) : null, fmt: money },
    { head: heads[1], v: (r) => each(r.b), show: (r) => cell(each(r.b), r.bIn), num: true, sum: pair ? each(pair.b) : null, fmt: money },
    { head: last, v: gap, num: true, sum: pair && meet ? gap(pair) : null, fmt: money, tone },
  ]
  return <div className="grid gap-4" data-testid="compare-page">
    <div className="cf-row cf-2">{[a, b].map((x) => <Card key={x.doc.id}><div className="flex flex-1 flex-wrap items-center justify-between gap-3 px-5 py-4 max-md:px-4"><div className="min-w-0"><b className="block break-all text-[15px] text-text">{x.head}</b><span className="text-[13px] text-text-muted">{x.sub}</span></div>
      <button type="button" className="ops-btn" onClick={() => onOpen(x.doc)}>{x.sale ? 'Open sales PDF' : 'Open purchase PDF'}</button></div></Card>)}</div>
    {pair ? <FigTable title="Charge by charge" totalWord={boxes ? 'Total per container' : 'Total'} cols={cols} rows={pair.rows} id={(r) => r.name} max={40} period={[of, a.head, b.head, `In rupees, before GST${boxes ? `, per container (${boxes})` : ''}`]} empty="Nothing to compare." testId="compare-table"
      foot={<>{boxes > 1 && pair.a !== null && pair.b !== null && <b className="text-text">All {boxes} containers: {mixed ? 'sales' : a.no} {money(pair.a)}, {mixed ? 'purchase' : b.no} {money(pair.b)}{meet ? `, ${last.toLowerCase()} ${money(pair.a - pair.b)}` : ''}. </b>}In rupees, before GST. {meet ? `${last} is shown where both invoices have the charge, and for the total.` : `These two invoices have no charge in common, so no ${last.toLowerCase()} is shown.`}</>} />
      : <Card><MdNote>{unread.map((x) => x.no).join(' and ')} {unread.length === 1 ? 'is' : 'are'} uploaded, but the charges on it could not be read, so there is nothing to compare line by line. Open the two PDFs above.</MdNote></Card>}
  </div>
}
