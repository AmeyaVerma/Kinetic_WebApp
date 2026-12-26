import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { Panel, VIZ } from '../../reports/ops/Charts'
import { monthShort } from '../../reports/ops/opsReportData'
import { amountIn } from '../shared'
import { bookingDocs, bookingProfitOne, bookingsByIds, sumSplit, type BillLite, type InvoiceLite, type Money } from './financeApi'
import { useFinanceFilters, useFinanceNav } from './financeFilters'
import { FeedView, FinTable, useProfitRule, MoneyText, RuleNote, fmtInr, splitLabel, useFeed } from './ui'
import { supabase } from '../../../lib/supabaseClient'
import { NV_PROFIT_RULE } from '../../../lib/profitWords'
import { useZohoBooksAccess } from '../../../lib/zohoBooks'
import { ZohoBooksCard } from '../../rks-booking/ZohoBooksCard'
import { docStatusLabel, matchLabel, type BooksDoc } from './zohoBooksText'

/** The bookings behind a total (opened from any total or chart in Finance). */
export function BookingsBehind() {
  const loc = useLocation()
  const go = useFinanceNav()
  const f = useFinanceFilters()
  const state = (loc.state ?? {}) as { ids?: string[]; title?: string }
  const ids = Array.isArray(state.ids) ? state.ids.filter((x) => typeof x === 'string') : []
  const rows = useFeed(() => bookingsByIds(ids), [ids.join(',')])
  if (!ids.length) {
    return <p className="rounded-card border border-dashed border-border bg-surface-head px-4 py-5 text-[13px] text-text-muted">Open a total on any Finance screen to see the bookings behind it. <Link className="text-accent hover:underline" to={{ pathname: '/finance', search: f.qs }}>Back to Finance</Link></p>
  }
  return (
    <FeedView feed={rows}>
      {(data) => <FinTable title={state.title || 'Bookings behind this total'} subtitle={[`${ids.length} bookings`]} rows={data} initialSort={{ col: 'created', desc: true }} onRow={(r) => go.booking(r.id)} href={(r) => go.href(r.id)}
        cols={[
          { key: 'ref', label: 'Booking', value: (r) => r.ref },
          { key: 'customer', label: 'Customer', value: (r) => r.customer },
          { key: 'dir', label: 'Type', value: (r) => r.direction },
          { key: 'mode', label: 'Mode', value: (r) => r.mode },
          { key: 'lane', label: 'Lane', value: (r) => r.lane },
          { key: 'agent', label: 'Agent', value: (r) => r.agent },
          { key: 'etd', label: 'ETD', value: (r) => r.etd },
          { key: 'status', label: 'Status', value: (r) => r.status },
          { key: 'created', label: 'Created', value: (r) => r.created },
        ]} />}
    </FeedView>
  )
}

function Figure({ label, m, color, profit }: { label: string; m: Money | null | undefined; color: string; profit?: boolean }) {
  const f = useFinanceFilters()
  return (
    <div className="rounded-card border border-border bg-surface px-3 py-2">
      <div className="flex items-center gap-1.5 text-[11px] text-text-muted"><span className="h-2 w-2 rounded-full" style={{ background: color }} />{label}</div>
      <div className="mt-0.5 font-mono text-[15px] font-semibold text-text"><MoneyText m={m} showIn={f.showIn} profit={profit} /></div>
    </div>
  )
}

/** One booking's money: estimated beside actual (from the engine), and its invoices and bills (on file). */
export function BookingMoney() {
  const { id = '' } = useParams()
  const docs = useFeed(() => bookingDocs(id), [id])
  const profit = useFeed(() => bookingProfitOne(id), [id])
  const { rule: rks, note } = useProfitRule()
  return (
    <div className="space-y-4" data-testid="finance-booking">
      <FeedView feed={docs}>
        {({ booking, invoices, bills }) => (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-4 py-3">
              <div className="text-[13px]">
                <b className="text-text">{booking?.ref ?? 'Booking'}</b>
                {booking && <p className="text-text-muted">{[booking.customer, booking.direction, booking.lane, booking.etd && `ETD ${booking.etd}`].filter(Boolean).join(' · ')}</p>}
              </div>
              {booking?.ref && <Link to={`/${booking.mode === 'NVOCC' ? 'nvocc' : 'freight'}/${encodeURIComponent(booking.ref)}?tab=invoicing`} className="ml-auto inline-flex items-center gap-1 rounded-btn border border-border px-3 py-1.5 text-[12px] text-accent hover:bg-surface-head">Open booking <ExternalLink size={12} /></Link>}
            </div>
            <Panel title="Profit: estimated against actual" note={rks ? (booking?.mode === 'NVOCC' ? `${NV_PROFIT_RULE} Without GST, proformas included.` : note.split(' NVOCC:')[0]) : 'Revenue counts only issued Tax Invoices, Debit and Credit Notes. Cost counts bills matched in Zoho and the Zoho bills that name this booking in their Order Number.'}>
              <FeedView feed={profit}>
                {(p) => (!p ? <p className="px-1 py-2 text-[12px] text-text-muted">The profit engine has no line for this booking yet.</p> : (
                  <div className="space-y-2">
                    <p className="text-[12px] text-text-muted">Profit month {monthShort(p.profitMonth)} · Customer {p.customer}{p.unmatchedBills ? ` · ${p.unmatchedBills} ${rks ? 'line invoice(s) whose amount is not known yet' : 'bill(s) not yet matched in Zoho, left out of cost'}` : ''}</p>
                    {p.actual?.gp.missing && <p className="text-[12.5px] text-danger">Missing: {p.actual.gp.missing}</p>}
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Figure label="Estimated revenue" m={p.estimated.revenue} color={VIZ[0]} />
                      <Figure label="Estimated cost (buy + incentive)" m={p.estimated.cost} color={VIZ[1]} />
                      <Figure label="Estimated GP" m={p.estimated.gp} color={VIZ[2]} profit />
                      <Figure label={rks ? 'Sales' : 'Actual revenue'} m={p.actual?.revenue} color={VIZ[0]} />
                      <Figure label={rks ? (booking?.mode === 'NVOCC' ? 'Costs' : 'Line invoices') : 'Actual cost'} m={p.actual?.cost} color={VIZ[1]} />
                      <Figure label={rks ? 'Profit' : 'Actual GP'} m={p.actual?.gp} color={VIZ[2]} profit />
                      <Figure label={rks ? 'Of the sales, on proforma' : 'Billed on proforma'} m={p.proformaBilled} color={VIZ[5]} />
                      <Figure label="Rebate" m={p.rebate} color={VIZ[6]} />
                      <Figure label="Exchange gain/loss" m={p.fxGainLoss} color={VIZ[3]} />
                    </div>
                  </div>
                ))}
              </FeedView>
            </Panel>
            <DocTables invoices={invoices} bills={bills} rks={rks} />
            {booking?.mode === 'NVOCC' ? <NvMoneyOfBooking id={id} /> : rks && <LineInvoicesOfBooking id={id} />}
            {/* card review (20 Dec): the Zoho sales and purchases card moved here from the booking page (Zoho only on Finance) */}
            {booking?.mode !== 'NVOCC' && <><ZohoBooksOnFinance id={id} />
            <ZohoBillsOfBooking id={id} /></>}
            <BankOfBooking id={id} />
          </div>
        )}
      </FeedView>
    </div>
  )
}

function DocTables({ invoices, bills, rks }: { invoices: InvoiceLite[]; bills: BillLite[]; rks: boolean }) {
  return (
    <div className="space-y-4">
      {!rks && <RuleNote>Proformas are listed but never count as revenue. Bills with no Zoho bill number are left out of cost until they are matched.</RuleNote>}
      <FinTable title="Invoices and notes" rows={invoices} initialSort={{ col: 'date', desc: true }} total={{ no: 'Total', amount: splitLabel(sumSplit(rks ? invoices : invoices.filter((i) => i.docKind !== 'Proforma'))) }}
        cols={[
          { key: 'no', label: 'Number', value: (r) => r.number },
          { key: 'kind', label: 'Kind', value: (r) => r.docKind },
          { key: 'party', label: 'Invoice party', value: (r) => r.party },
          { key: 'date', label: 'Date', value: (r) => r.invoiceDate ?? '' },
          { key: 'due', label: 'Due', value: (r) => r.dueDate ?? '' },
          { key: 'amount', label: 'Amount', num: true, value: (r) => r.amount, render: (r) => amountIn(r.currency, r.amount, 0) },
          { key: 'cur', label: 'Currency', value: (r) => r.currency },
          { key: 'status', label: 'Status', value: (r) => (r.paidAt ? 'Paid' : r.status) },
          { key: 'zoho', label: 'Zoho', value: (r) => r.zohoStatus },
        ]} />
      {!(rks && !bills.length) && <FinTable title="Vendor bills" rows={bills} initialSort={{ col: 'date', desc: true }} total={{ bill: 'Total', amount: splitLabel(sumSplit(bills)) }}
        cols={[
          { key: 'bill', label: 'Bill', value: (b) => b.billNo },
          { key: 'vendor', label: 'Vendor', value: (b) => b.vendor },
          { key: 'date', label: 'Bill date', value: (b) => b.billDate ?? '' },
          { key: 'status', label: 'Status', value: (b) => b.status },
          { key: 'amount', label: 'Amount', num: true, value: (b) => b.amount, render: (b) => amountIn(b.currency, b.amount, 0) },
          { key: 'cur', label: 'Currency', value: (b) => b.currency },
          { key: 'zoho', label: 'Matched in Zoho', value: (b) => (b.zohoBillNo ? `${b.zohoBillNo} (${b.zohoStatus || 'no status'})` : 'Not yet') },
        ]} />}
    </div>
  )
}

/** F57: the line invoices the profit counts, each once: read from the upload, or from its Zoho bill once that is in (SQL 3362). */
interface LineInv { id: string; no: string; vendor: string; day: string | null; net_inr: number; freight: boolean; known: boolean }
function LineInvoicesOfBooking({ id }: { id: string }) {
  const [rows, setRows] = useState<LineInv[] | null>(null)
  useEffect(() => { let live = true; void supabase.rpc('rks_booking_line_invoices', { p_booking: id }).then(({ data, error }) => { if (live) setRows(error ? null : ((data as LineInv[] | null) ?? [])) }); return () => { live = false } }, [id])
  if (!rows) return null
  return <FinTable title="Line invoices" subtitle={['Without GST. What the profit above counts as cost.']} rows={rows} initialSort={{ col: 'date', desc: true }} empty="No line invoice is uploaded for this booking yet."
    total={{ no: 'Total', inr: fmtInr(rows.reduce((a, r) => a + Number(r.net_inr), 0)) }}
    cols={[
      { key: 'no', label: 'Invoice', value: (r) => r.no }, { key: 'vendor', label: 'Line or vendor', value: (r) => r.vendor }, { key: 'kind', label: 'Type', value: (r) => (r.freight ? 'Freight' : 'Local') },
      { key: 'date', label: 'Date', value: (r) => r.day ?? '' }, { key: 'inr', label: 'Without GST', num: true, value: (r) => (r.known ? Number(r.net_inr) : ''), render: (r) => (r.known ? fmtInr(Number(r.net_inr)) : <span className="text-danger">Amount not known</span>) },
    ]} />
}

/** An NVOCC booking: every line its profit counts, from the one NVOCC sum (SQL 3640). Admins only; the database refuses anyone else. */
interface NvPart { inr: number; part: string; side: 'income' | 'cost'; label: string }
function NvMoneyOfBooking({ id }: { id: string }) {
  const [rows, setRows] = useState<NvPart[] | null>(null)
  useEffect(() => { let live = true; void supabase.rpc('kl_booking_profit', { p_booking: id }).then(({ data, error }) => { if (live) setRows(error ? null : ((data as { parts: NvPart[] }[] | null)?.[0]?.parts ?? [])) }); return () => { live = false } }, [id])
  if (!rows) return null
  return <FinTable title="What the profit is made of" subtitle={['Without GST, in rupees.']} rows={rows} initialSort={{ col: 'side', desc: true }} empty="No sales invoice and no cost on this booking yet."
    total={{ label: 'Sales less costs', inr: fmtInr(rows.reduce((a, r) => a + (r.side === 'income' ? 1 : -1) * Number(r.inr), 0)) }}
    cols={[{ key: 'label', label: 'What', value: (r) => r.label }, { key: 'side', label: 'Type', value: (r) => (r.side === 'income' ? 'Sales' : 'Cost') }, { key: 'inr', label: 'Amount', num: true, value: (r) => Number(r.inr), render: (r) => fmtInr(Number(r.inr)) }]} />
}

/**
 * 1960 (19 Dec, Ameya): the purchase bills entered straight in Zoho that name this booking (booking no., HBL or MBL in their Order
 * Number) or that someone linked to it. They are part of this booking's actual cost above. Admins and Sudarshan only (SQL 1950).
 */
/** Drawn only for an Admin or a listed Zoho viewer (the server refuses everyone else too). */
function ZohoBooksOnFinance({ id }: { id: string }) {
  const { show } = useZohoBooksAccess()
  return show && id ? <ZohoBooksCard ffId={id} /> : null
}

function ZohoBillsOfBooking({ id }: { id: string }) {
  const { show } = useZohoBooksAccess()
  const [rows, setRows] = useState<BooksDoc[] | null>(null)
  useEffect(() => {
    if (!show || !id) return
    void supabase.rpc('zoho_books_for_booking', { p_ff: id }).then(({ data, error }) => {
      setRows(error ? [] : ((data as { docs?: BooksDoc[] } | null)?.docs ?? []).filter((d) => d.kind === 'bill'))
    })
  }, [show, id])
  if (!show || !rows) return null
  const counted = rows.filter((r) => r.counts && r.match_on !== 'ERP')
  return (
    <FinTable title="Purchase bills from Zoho" subtitle={['Matched by the Order Number (booking no., HBL or MBL) or linked by hand. Before tax.']} rows={rows}
      initialSort={{ col: 'date', desc: true }} empty="No Zoho bill names this booking yet."
      total={{ no: 'Counted in cost', inr: fmtInr(counted.reduce((t, r) => t + r.inr, 0)) }}
      cols={[
        { key: 'no', label: 'Bill', value: (r) => r.number },
        { key: 'vendor', label: 'Vendor', value: (r) => r.party },
        { key: 'date', label: 'Bill date', value: (r) => r.date ?? '' },
        { key: 'order', label: 'Order Number', value: (r) => r.reference },
        { key: 'amount', label: 'Amount', num: true, value: (r) => r.sub_total ?? r.total, render: (r) => amountIn(r.currency, r.sub_total ?? r.total, 0) },
        { key: 'inr', label: 'In INR', num: true, value: (r) => r.inr, render: (r) => fmtInr(r.inr) },
        { key: 'status', label: 'Status', value: (r) => docStatusLabel(r.status) },
        { key: 'how', label: 'Matched', value: (r) => (r.counts ? matchLabel(r) : `${matchLabel(r)} (not counted)`) },
      ]} />
  )
}

/**
 * 2010 (19 Dec, Ameya): the bank lines matched to this booking or its invoices (money in and out), for people who can see bank lines.
 * They show what was paid; profit above does not change (it counts the invoices and bills).
 */
interface BankRow { id: string; kind: 'receipt' | 'booking' | 'bill'; direction: 'in' | 'out'; amount: number; doc_no: string | null; party: string | null; date: string; payee: string; reference: string; note: string | null; by: string | null }
function BankOfBooking({ id }: { id: string }) {
  const [rows, setRows] = useState<BankRow[] | null>(null)
  useEffect(() => {
    if (!id) return
    void supabase.rpc('bank_links_for_booking', { p_booking: id }).then(({ data, error }) => setRows(error || data == null ? null : (data as BankRow[])))
  }, [id])
  if (!rows) return null
  const net = rows.reduce((t, r) => t + (r.direction === 'in' ? 1 : -1) * Number(r.amount), 0)
  return (
    <FinTable title="Bank lines matched to this booking" subtitle={['From the live bank feed. Shows what was paid; profit does not change.']} rows={rows}
      initialSort={{ col: 'date', desc: true }} empty="No bank line is matched to this booking yet."
      total={{ date: 'Net in', amount: fmtInr(net) }}
      cols={[
        { key: 'date', label: 'Date', value: (r) => r.date },
        { key: 'dir', label: 'In / out', value: (r) => (r.direction === 'in' ? 'In' : 'Out') },
        { key: 'what', label: 'Matched to', value: (r) => (r.kind === 'receipt' ? `Payment on ${r.doc_no ?? ''}` : r.kind === 'bill' ? `Bill ${r.doc_no ?? ''}` : (r.note || 'Booking')) },
        { key: 'payee', label: 'Payee', value: (r) => r.payee || r.party || '' },
        { key: 'ref', label: 'Reference', value: (r) => r.reference },
        { key: 'amount', label: 'Amount', num: true, value: (r) => (r.direction === 'in' ? 1 : -1) * Number(r.amount), render: (r) => fmtInr((r.direction === 'in' ? 1 : -1) * Number(r.amount)) },
        { key: 'by', label: 'Matched by', value: (r) => r.by ?? '' },
      ]} />
  )
}
