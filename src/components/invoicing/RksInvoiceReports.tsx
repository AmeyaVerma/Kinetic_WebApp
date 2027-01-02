import { TDS_CUT, TDS_NONE } from './RksPaidSidebar'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { RowOpen } from '../ui/RowOpen'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useFfKind } from '../../lib/company'
import { useIsAdmin } from '../finance/shared'
import { isOwed, owedAmount } from '../../lib/outstandingByCustomer'
import { NOT_OWED_YET } from '../../lib/proformaState'
import { fmtDate } from '../../lib/dates'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { OwedNote } from '../ops/OwedNote'
import { NvoccLeftOut } from './NvoccLeftOut'
import { ReceiptsDialog, type ReceiptInvoice } from './ReceiptsDialog'
import { useUrlParam } from '../../lib/useUrlState'
import { useBackState } from '../../lib/backState'
import { loadBookings } from '../ops/data'

/**
 * RKS invoice and payment reports (SQL 1610 + 1611, Ameya 19 Dec 2026). Shown in Invoicing > Reports and in Finance > Invoice payments.
 *  - Invoice status: every saved draft and issued Tax Invoice, with booking, POL, POD, containers, received, balance and status
 *    (Paid / Part paid / Pending / Overdue / TDS declaration pending).
 *  - Outstanding payments: what each customer still owes; filters for customer, POL and POD; a Total row per currency under the table and in
 *    the Excel (Ameya 19 Dec 2026). Only what is still owed (no Billed / Received), with the number of containers. Clicking a customer opens
 *    their unpaid invoices under their row, oldest overdue first, with a customer total; the Excel lists every customer that way (Ameya 20 Dec 2026).
 *  - Payments received: every payment with UTR, payment advice, TDS, booking, POL and POD; filters for customer, POL, POD, dates, mode, TDS.
 *  - TDS declaration pending: payments where the customer cut TDS and their TDS declaration is not in, with how many customers and bookings.
 *  - Paid in full or after TDS: per customer, how many payments came in full and how many after TDS was deducted.
 *  - No payment received: drafts and Tax Invoices with payment, payment advice or UTR still pending, including Tax Invoices an Admin
 *    allowed without them.
 * All rows are read only (rks_invoice_report, rks_receipts_report, rks_pay_gaps). Paid opens the same Paid sidebar as on the booking.
 */
interface Row {
  invoice_id: string; invoice_ref: string | null; doc: string; invoice_date: string; due_date: string | null; party_id: string | null; party_name: string | null; currency: string
  total: number; cash: number; tds: number; balance: number; pay_status: string; days_past_due: number; last_paid_on: string | null; utrs: string | null
  ff_shipment_id: string | null; booking_ref: string | null; shipper: string | null; consignee: string | null; pol: string | null; pod: string | null; container_nos: string | null; hbl_no: string | null
}
interface Rec {
  receipt_id: string; received_on: string; invoice_id: string; invoice_ref: string | null; doc: string; party_id: string | null; party_name: string | null; currency: string
  amount: number; tds: number; tds_auto: boolean; mode: string | null; reference: string | null; has_advice: boolean; recorded_by: string | null
  ff_shipment_id: string | null; booking_ref: string | null; pol: string | null; pod: string | null; tds_letter_in: boolean | null
}
interface Gap {
  invoice_id: string; invoice_ref: string | null; doc: string; invoice_date: string; party_id: string | null; party_name: string | null; currency: string; total: number; balance: number
  tds: number; missing: string[]; override_at: string | null; override_by: string | null; override_reason: string | null; ff_shipment_id: string | null; booking_ref: string | null; last_paid_on: string | null
}
type View = 'status' | 'outstanding' | 'received' | 'tds' | 'mix' | 'nopay'
const VIEWS: { v: View; label: string }[] = [
  { v: 'status', label: 'Invoice status' }, { v: 'outstanding', label: 'Outstanding payments' }, { v: 'received', label: 'Payments received' },
  { v: 'tds', label: 'TDS declaration not received' }, { v: 'mix', label: 'Paid in full or after TDS' }, { v: 'nopay', label: 'No payment received' },
]
const STATUSES = ['All', 'Unpaid', 'Pending', 'Overdue', 'Part paid', 'Paid', 'Not sent for approval', 'Pending approval', 'Rejected'] as const
const TONE: Record<string, string> = { Paid: 'bg-emerald-100 text-emerald-800', Overdue: 'bg-red-100 text-red-800', 'TDS declaration pending': 'bg-red-100 text-red-800', 'Part paid': 'bg-amber-100 text-amber-800', Pending: 'bg-surface-head text-text-2', 'Not sent for approval': 'bg-surface-head text-text-2', 'Pending approval': 'bg-amber-100 text-amber-800', Rejected: 'bg-red-100 text-red-800' }
const PAY_ITEMS = ['Payment pending', 'Payment advice pending', 'UTR pending']
const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted whitespace-nowrap'
const td = 'px-3 py-2 align-top'
const lbl = 'flex flex-col gap-1 text-[11px] text-text-muted'
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const notYet = (m: string) => /does not exist|could not find|schema cache/i.test(m)
const ctrCount = (nos: string | null) => (nos ?? '').split(',').filter((x) => x.trim()).length
const sumByCur = (items: { currency: string; v: number }[]) => {
  const m = new Map<string, number>()
  for (const i of items) if (Math.abs(i.v) > 0.005) m.set(i.currency, (m.get(i.currency) ?? 0) + i.v)
  return [...m.entries()].map(([c, n]) => `${c} ${owedAmount(c, n)}`).join(', ')
}

/** The first three container numbers and "+7"; a press shows them all, another folds them. */
function FewBoxes({ nos }: { nos: string | null }) {
  const [all, setAll] = useState(false)
  const list = (nos ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  if (!list.length) return <>—</>
  return <>{(all ? list : list.slice(0, 3)).join(', ')}{list.length > 3 && <button type="button" className="ml-1 whitespace-nowrap font-sans font-semibold text-link hover:underline" aria-expanded={all} aria-label={all ? 'Show the first three containers' : `Show all ${list.length} containers`} title={all ? undefined : list.join(', ')} onClick={() => setAll(!all)}>{all ? 'Fewer' : `+${list.length - 3}`}</button>}</>
}

export function RksInvoiceReports() {
  const access = useAccess()
  const rksOnly = useFfKind() === 'rks'
  const isAdmin = useIsAdmin()
  const mayPay = access.can('acc.receipts.use')
  const mayExport = isAdmin || access.can('acc.export.use')
  const brandLogo = useCompanyBrand().logoUrl
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [recs, setRecs] = useState<Rec[] | null>(null)
  const [gaps, setGaps] = useState<Gap[] | null>(null)
  const [err, setErr] = useState('')
  const [err11, setErr11] = useState('')
  // Ameya (19 Dec): the report shown stays in the address (?iview=), so a reload keeps it
  const [view, setView] = useUrlParam<View>('iview', 'status', (v) => ['outstanding', 'received', 'tds', 'mix', 'nopay'].includes(v))
  const [party, setParty] = useBackState('rks-invoice-reports.party', '')
  const [pol, setPol] = useBackState('rks-invoice-reports.pol', '')
  const [pod, setPod] = useBackState('rks-invoice-reports.pod', '')
  const [status, setStatus] = useBackState<(typeof STATUSES)[number]>('inv-reports.status', 'Unpaid')
  const [doc, setDoc] = useState('All')
  const [cur, setCur] = useState('All')
  const [from, setFrom] = useBackState('rks-invoice-reports.from', () => { const v = new URLSearchParams(window.location.search).get('from') ?? ''; return /^\d{4}-\d\d-\d\d$/.test(v) ? v : '' })
  const [to, setTo] = useBackState('rks-invoice-reports.to', '')
  const [mode, setMode] = useBackState('inv-reports.mode', 'All')
  const [tdsF, setTdsF] = useState<'All' | 'cut' | 'full'>('All')
  const [onlyAllowed, setOnlyAllowed] = useBackState('rks-invoice-reports.onlyAllowed', false)
  const [q, setQ] = useBackState('inv-reports.q', '')
  const [payFor, setPayFor] = useState<ReceiptInvoice | null>(null)
  const [msg, setMsg] = useState('')
  const [openCust, setOpenCust] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      supabase.rpc('rks_invoice_report', { p_include_test: false }),
      supabase.rpc('rks_receipts_report', { p_include_test: false }),
      supabase.rpc('rks_pay_gaps', { p_include_test: false }),
    ])
    if (a.error) {
      setErr(notYet(a.error.message) ? 'These reports are not switched on yet: a database update is still to be run. Ask Siddharth or Ameya.' : a.error.message)
      setRows([])
    } else {
      setErr('')
      setRows(((a.data as Row[]) ?? []).map((r) => ({ ...r, total: Number(r.total), cash: Number(r.cash), tds: Number(r.tds), balance: Number(r.balance), days_past_due: Number(r.days_past_due), pay_status: r.pay_status === 'Waiting for approval' ? 'Pending approval' : r.pay_status })))
    }
    const e11 = b.error ?? c.error
    setErr11(e11 ? (notYet(e11.message) ? 'This report is not switched on yet: a database update is still to be run. Ask Siddharth or Ameya.' : e11.message) : '')
    setRecs(b.error ? [] : ((b.data as Rec[]) ?? []).map((r) => ({ ...r, amount: Number(r.amount), tds: Number(r.tds) })))
    setGaps(c.error ? [] : ((c.data as Gap[]) ?? []).map((r) => ({ ...r, total: Number(r.total), balance: Number(r.balance), tds: Number(r.tds), missing: r.missing ?? [] })))
  }, [])
  useEffect(() => { void load() }, [load])
  // Siddharth, 22 Dec: the shipping line of each booking, from the bookings list (read once; if it fails the Line column stays blank)
  const [lines, setLines] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    let on = true
    void loadBookings().then((b) => { if (on) setLines(new Map(b.map((x) => [x.id, x.line]))) }, () => undefined)
    return () => { on = false }
  }, [])
  const lineOf = (ff: string | null) => (ff ? lines.get(ff) || '' : '')

  // POL / POD of each booking, from the invoice report and the payments (the gaps list has only the booking)
  const lane = useMemo(() => {
    const m = new Map<string, { pol: string | null; pod: string | null }>()
    for (const r of rows ?? []) if (r.ff_shipment_id) m.set(r.ff_shipment_id, { pol: r.pol, pod: r.pod })
    for (const r of recs ?? []) if (r.ff_shipment_id && !m.has(r.ff_shipment_id)) m.set(r.ff_shipment_id, { pol: r.pol, pod: r.pod })
    return m
  }, [rows, recs])

  const customers = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of [...(rows ?? []), ...(recs ?? []), ...(gaps ?? [])]) if (r.party_id) m.set(r.party_id, r.party_name ?? '—')
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows, recs, gaps])
  const pols = useMemo(() => [...new Set([...lane.values()].map((l) => l.pol).filter(Boolean) as string[])].sort(), [lane])
  const pods = useMemo(() => [...new Set([...lane.values()].map((l) => l.pod).filter(Boolean) as string[])].sort(), [lane])
  const currencies = useMemo(() => [...new Set([...(rows ?? []), ...(recs ?? [])].map((r) => r.currency))].sort(), [rows, recs])
  const modes = useMemo(() => [...new Set((recs ?? []).map((r) => r.mode ?? '').filter(Boolean))].sort(), [recs])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (rows ?? []).filter((r) =>
      (!party || r.party_id === party) && (!pol || r.pol === pol) && (!pod || r.pod === pod)
      && (status === 'All' || (status === 'Unpaid' ? r.pay_status !== 'Paid' && !NOT_OWED_YET.includes(r.pay_status) : r.pay_status === status))
      && (doc === 'All' || r.doc === doc) && (cur === 'All' || r.currency === cur)
      && (!from || r.invoice_date >= from) && (!to || r.invoice_date <= to)
      && (!t || [r.invoice_ref, r.party_name, r.booking_ref, r.shipper, r.consignee, r.pol, r.pod, r.container_nos, r.hbl_no, r.utrs].some((v) => (v ?? '').toLowerCase().includes(t))))
  }, [rows, party, pol, pod, status, doc, cur, from, to, q])

  const outstanding = useMemo(() => {
    const m = new Map<string, { key: string; party_id: string | null; party: string; currency: string; docs: number; bookings: Set<string>; ctrs: Map<string, number>; due: number; overdue: number; oldest: number; last: string | null; invs: Row[] }>()
    for (const r of rows ?? []) {
      if ((cur !== 'All' && r.currency !== cur) || (party && r.party_id !== party) || (pol && r.pol !== pol) || (pod && r.pod !== pod)) continue
      const k = `${r.party_id ?? r.party_name}|${r.currency}`
      const o = m.get(k) ?? { key: k, party_id: r.party_id, party: r.party_name ?? '—', currency: r.currency, docs: 0, bookings: new Set<string>(), ctrs: new Map<string, number>(), due: 0, overdue: 0, oldest: 0, last: null, invs: [] }
      if (isOwed(r)) {
        o.docs += 1; o.due += r.balance; o.invs.push(r)
        if (r.ff_shipment_id) { o.bookings.add(r.ff_shipment_id); o.ctrs.set(r.ff_shipment_id, ctrCount(r.container_nos)) }
        if (r.days_past_due > 0) { o.overdue += r.balance; o.oldest = Math.max(o.oldest, r.days_past_due) }
      }
      if (r.last_paid_on && (!o.last || r.last_paid_on > o.last)) o.last = r.last_paid_on
      m.set(k, o)
    }
    // a customer's invoices: oldest overdue first, then oldest date first. Containers count each booking once.
    return [...m.values()].filter((o) => o.due > 0.005)
      .map((o) => ({ ...o, containers: [...o.ctrs.values()].reduce((a, b) => a + b, 0),
        invs: [...o.invs].sort((a, b) => b.days_past_due - a.days_past_due || a.invoice_date.localeCompare(b.invoice_date) || (a.invoice_ref ?? '').localeCompare(b.invoice_ref ?? '')) }))
      .sort((a, b) => b.overdue - a.overdue || b.due - a.due)
  }, [rows, cur, party, pol, pod])

  // Total outstanding: one row per currency (INR and USD are never added together), over the customers the filters show.
  const outTotals = useMemo(() => {
    const m = new Map<string, { currency: string; customers: Set<string>; docs: number; bookings: Set<string>; ctrs: Map<string, number>; due: number; overdue: number; oldest: number; last: string | null }>()
    for (const o of outstanding) {
      const t = m.get(o.currency) ?? { currency: o.currency, customers: new Set<string>(), docs: 0, bookings: new Set<string>(), ctrs: new Map<string, number>(), due: 0, overdue: 0, oldest: 0, last: null }
      t.customers.add(o.party_id ?? o.party); t.docs += o.docs
      for (const b of o.bookings) t.bookings.add(b)
      for (const [b, n] of o.ctrs) t.ctrs.set(b, n)
      t.due += o.due; t.overdue += o.overdue; t.oldest = Math.max(t.oldest, o.oldest)
      if (o.last && (!t.last || o.last > t.last)) t.last = o.last
      m.set(o.currency, t)
    }
    return [...m.values()].map((t) => ({ ...t, containers: [...t.ctrs.values()].reduce((a, b) => a + b, 0) })).sort((a, b) => a.currency.localeCompare(b.currency))
  }, [outstanding])
  const toggleCust = (k: string) => setOpenCust((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const totalLabel = (n: number) => `Total (${n} customer${n === 1 ? '' : 's'})`

  const received = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (recs ?? []).filter((r) =>
      (!party || r.party_id === party) && (!pol || r.pol === pol) && (!pod || r.pod === pod) && (cur === 'All' || r.currency === cur)
      && (!from || r.received_on >= from) && (!to || r.received_on <= to)
      && (mode === 'All' || r.mode === mode) && (tdsF === 'All' || (tdsF === 'cut' ? r.tds > 0.005 : r.tds <= 0.005))
      && (!t || [r.invoice_ref, r.party_name, r.booking_ref, r.reference, r.pol, r.pod].some((v) => (v ?? '').toLowerCase().includes(t))))
  }, [recs, party, pol, pod, cur, from, to, mode, tdsF, q])

  const gapLaneOk = useCallback((g: Gap) => {
    const l = g.ff_shipment_id ? lane.get(g.ff_shipment_id) : undefined
    return (!pol || l?.pol === pol) && (!pod || l?.pod === pod)
  }, [lane, pol, pod])

  const tdsRows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (gaps ?? []).filter((g) => g.missing.includes('TDS declaration pending') && (!party || g.party_id === party) && gapLaneOk(g)
      && (!t || [g.invoice_ref, g.party_name, g.booking_ref].some((v) => (v ?? '').toLowerCase().includes(t))))
      .sort((a, b) => (a.party_name ?? '').localeCompare(b.party_name ?? '') || (a.booking_ref ?? '').localeCompare(b.booking_ref ?? ''))
  }, [gaps, party, q, gapLaneOk])
  const tdsCustomers = new Set(tdsRows.map((g) => g.party_id ?? g.party_name)).size
  const tdsBookings = new Set(tdsRows.map((g) => g.ff_shipment_id).filter(Boolean)).size

  const mix = useMemo(() => {
    const m = new Map<string, { party_id: string | null; party: string; full: number; cut: number; tds: { currency: string; v: number }[]; last: string | null; lastHow: string }>()
    for (const r of recs ?? []) {
      if ((party && r.party_id !== party) || (pol && r.pol !== pol) || (pod && r.pod !== pod) || (from && r.received_on < from) || (to && r.received_on > to) || r.amount <= 0.005) continue
      const k = r.party_id ?? r.party_name ?? '—'
      const o = m.get(k) ?? { party_id: r.party_id, party: r.party_name ?? '—', full: 0, cut: 0, tds: [], last: null, lastHow: '' }
      if (r.tds > 0.005) { o.cut += 1; o.tds.push({ currency: r.currency, v: r.tds }) } else o.full += 1
      if (!o.last || r.received_on > o.last) { o.last = r.received_on; o.lastHow = r.tds > 0.005 ? 'after TDS deduction' : 'in full' }
      m.set(k, o)
    }
    return [...m.values()].sort((a, b) => b.cut - a.cut || a.party.localeCompare(b.party))
  }, [recs, party, pol, pod, from, to])

  const nopay = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (gaps ?? []).filter((g) => g.missing.some((x) => PAY_ITEMS.includes(x))
      && (!onlyAllowed || !!g.override_at) && (doc === 'All' || g.doc === doc) && (!party || g.party_id === party) && gapLaneOk(g)
      && (!from || g.invoice_date >= from) && (!to || g.invoice_date <= to)
      && (!t || [g.invoice_ref, g.party_name, g.booking_ref].some((v) => (v ?? '').toLowerCase().includes(t))))
  }, [gaps, onlyAllowed, doc, party, from, to, q, gapLaneOk])

  const pay = (id: string, ref: string | null, currency: string, total: number, partyName: string | null) =>
    mayPay ? <Button size="sm" onClick={() => setPayFor({ id, ref: ref ?? 'Proforma', currency, total, party: partyName })}>{rksOnly ? 'Record payment' : 'Paid'}</Button> : null

  const filterLine = () => [party && `Customer: ${customers.find((c) => c[0] === party)?.[1] ?? ''}`, pol && `POL: ${pol}`, pod && `POD: ${pod}`,
    view === 'status' && status !== 'All' && `Status: ${status}`, (view === 'status' || view === 'nopay') && doc !== 'All' && `Type: ${doc}`,
    (view === 'status' || view === 'outstanding' || view === 'received') && cur !== 'All' && `Currency: ${cur}`,
    view === 'received' && mode !== 'All' && `Mode: ${mode}`, view === 'received' && tdsF !== 'All' && (tdsF === 'cut' ? TDS_CUT : TDS_NONE),
    view !== 'outstanding' && view !== 'tds' && (from || to) && `Dates: ${from ? fmtDate(from) : '…'} to ${to ? fmtDate(to) : '…'}`, q && `Search: ${q}`].filter(Boolean).join(' · ')

  const laneOf = (ff: string | null) => (ff ? lane.get(ff) : undefined)
  const allowedBy = (g: Gap) => (g.override_at ? `${g.override_by ?? 'Admin'}: ${g.override_reason ?? ''}` : '')

  const sheet = (title: string, cols: string[], data: string[][], file: string, rowKinds?: ('row' | 'band' | 'total')[]) => {
    const today = todayIst()
    return downloadXlsx({
      title, ...sheetBrand(companyName, brandLogo), noGroups: true, heading: [title, `Date: ${fmtDate(today)}`], subtitle: [filterLine() || 'All'],
      cols: cols.map((label) => ({ label, group: '' })), rows: data, rowKinds,
    }, `${file}-${today}.xlsx`)
  }
  const excel = async () => {
    setMsg('')
    let m = ''
    if (view === 'status') {
      m = await sheet('Invoice status', ['Invoice no.', 'Type', 'Date', 'Due', 'Customer', 'Booking', 'Line', 'Shipper', 'Consignee', 'POL', 'POD', 'Containers', 'HBL', 'Currency', 'Total', 'Received', 'TDS', 'Balance', 'Status', 'Days overdue', 'Last paid', 'UTR'],
        shown.map((r) => [r.invoice_ref ?? '', r.doc, fmtDate(r.invoice_date), r.due_date ? fmtDate(r.due_date) : '', r.party_name ?? '', r.booking_ref ?? '', lineOf(r.ff_shipment_id), r.shipper ?? '', r.consignee ?? '', r.pol ?? '', r.pod ?? '', r.container_nos ?? '', r.hbl_no ?? '', r.currency,
          owedAmount(r.currency, r.total), owedAmount(r.currency, r.cash), owedAmount(r.currency, r.tds), owedAmount(r.currency, r.balance), r.pay_status, r.days_past_due ? String(r.days_past_due) : '', r.last_paid_on ? fmtDate(r.last_paid_on) : '', r.utrs ?? '']), 'invoice-status')
    } else if (view === 'outstanding') {
      // Ameya (20 Dec): each customer, their unpaid invoices under them, a customer total, then the total outstanding
      const data: string[][] = [], kinds: ('row' | 'band' | 'total')[] = []
      for (const o of outstanding) {
        data.push([`${o.party} · ${o.currency} · ${o.docs} unpaid invoice${o.docs === 1 ? '' : 's'} · last payment ${o.last ? fmtDate(o.last) : 'none'}`]); kinds.push('band')
        for (const r of o.invs) {
          data.push([r.invoice_ref ?? '', r.doc, fmtDate(r.invoice_date), r.due_date ? fmtDate(r.due_date) : '', r.booking_ref ?? '', lineOf(r.ff_shipment_id), r.shipper ?? '', r.pol ?? '', r.pod ?? '', String(ctrCount(r.container_nos) || ''), r.currency, owedAmount(r.currency, r.balance), r.days_past_due ? String(r.days_past_due) : '', r.pay_status])
          kinds.push('row')
        }
        data.push([`${o.party} total (${o.docs} invoice${o.docs === 1 ? '' : 's'})`, '', '', '', '', '', '', '', '', String(o.containers || ''), o.currency, owedAmount(o.currency, o.due), o.oldest ? String(o.oldest) : '', '']); kinds.push('total')
      }
      for (const t of outTotals) { data.push([`Total outstanding (${t.customers.size} customer${t.customers.size === 1 ? '' : 's'}, ${t.docs} invoice${t.docs === 1 ? '' : 's'})`, '', '', '', '', '', '', '', '', String(t.containers || ''), t.currency, owedAmount(t.currency, t.due), t.oldest ? String(t.oldest) : '', '']); kinds.push('total') }
      m = await sheet('Outstanding payments', ['Invoice', 'Type', 'Date', 'Due', 'Booking', 'Line', 'Shipper', 'POL', 'POD', 'Containers', 'Currency', 'Outstanding', 'Days overdue', 'Status'], data, 'outstanding-payments', kinds)
    } else if (view === 'received') {
      m = await sheet('Payments received', ['Date', 'Customer', 'Invoice', 'Type', 'Booking', 'POL', 'POD', 'Mode', 'UTR / reference', 'Currency', 'Amount', 'TDS', 'How paid', 'Payment advice', 'TDS declaration', 'Recorded by'],
        received.map((r) => [fmtDate(r.received_on), r.party_name ?? '', r.invoice_ref ?? '', r.doc, r.booking_ref ?? '', r.pol ?? '', r.pod ?? '', r.mode ?? '', r.reference ?? '', r.currency, owedAmount(r.currency, r.amount), owedAmount(r.currency, r.tds),
          r.tds > 0.005 ? TDS_CUT : TDS_NONE, r.has_advice ? 'Yes' : 'No', r.tds > 0.005 ? (r.tds_letter_in ? 'In' : 'Pending') : '', r.recorded_by ?? '']), 'payments-received')
    } else if (view === 'tds') {
      m = await sheet('TDS declaration not received', ['Customer', 'Booking', 'POL', 'POD', 'Invoice', 'Type', 'Currency', 'TDS cut', 'Last paid', 'Allowed by Admin'],
        tdsRows.map((g) => [g.party_name ?? '', g.booking_ref ?? '', laneOf(g.ff_shipment_id)?.pol ?? '', laneOf(g.ff_shipment_id)?.pod ?? '', g.invoice_ref ?? '', g.doc, g.currency, owedAmount(g.currency, g.tds), g.last_paid_on ? fmtDate(g.last_paid_on) : '', allowedBy(g)]), 'tds-declaration-pending')
    } else if (view === 'mix') {
      m = await sheet('Paid in full or after TDS', ['Customer', TDS_NONE, TDS_CUT, 'TDS cut', 'Last payment', 'Last paid'],
        mix.map((o) => [o.party, String(o.full), String(o.cut), sumByCur(o.tds), o.last ? fmtDate(o.last) : '', o.lastHow]), 'paid-with-without-tds')
    } else {
      m = await sheet('No payment received', ['Invoice', 'Type', 'Date', 'Customer', 'Booking', 'POL', 'POD', 'Currency', 'Total', 'Balance', 'Pending', 'Allowed by Admin'],
        nopay.map((g) => [g.invoice_ref ?? '', g.doc, fmtDate(g.invoice_date), g.party_name ?? '', g.booking_ref ?? '', laneOf(g.ff_shipment_id)?.pol ?? '', laneOf(g.ff_shipment_id)?.pod ?? '', g.currency, owedAmount(g.currency, g.total), owedAmount(g.currency, g.balance), g.missing.join(', '), allowedBy(g)]), 'no-payment-received')
    }
    if (m) setMsg(m)
  }

  if (rows === null || recs === null || gaps === null) return <Loading />
  const needs11 = view === 'received' || view === 'tds' || view === 'mix' || view === 'nopay'
  const blocked = needs11 ? err11 : err

  // kr/066: proformas with no approval are not owed; how many there are is said, so nobody thinks they are lost
  const heldN = (rows ?? []).filter((r) => r.balance > 0.005 && NOT_OWED_YET.includes(r.pay_status))
  const notCounted = heldN.length > 0 && (
    <p className="text-[12px] text-amber-800" data-testid="report-held">Not counted: {heldN.length} proforma{heldN.length === 1 ? '' : 's'} without approval, {sumByCur(heldN.map((r) => ({ currency: r.currency, v: r.balance })))}.{' '}
      {[...new Set(heldN.map((r) => r.pay_status))].map((s) => <button key={s} type="button" className="mr-3 font-semibold text-link hover:underline" onClick={() => { setStatus(s as (typeof STATUSES)[number]); setView('status') }}>{s} {heldN.filter((r) => r.pay_status === s).length}</button>)}</p>)

  const customerF = <label className={lbl}>Customer<Select value={party} onChange={(e) => setParty(e.target.value)}><option value="">All customers</option>{customers.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></label>
  const polF = <label className={lbl}>POL<Select value={pol} onChange={(e) => setPol(e.target.value)}><option value="">All</option>{pols.map((p) => <option key={p}>{p}</option>)}</Select></label>
  const podF = <label className={lbl}>POD<Select value={pod} onChange={(e) => setPod(e.target.value)}><option value="">All</option>{pods.map((p) => <option key={p}>{p}</option>)}</Select></label>
  const curF = <label className={lbl}>Currency<Select value={cur} onChange={(e) => setCur(e.target.value)}><option>All</option>{currencies.map((c) => <option key={c}>{c}</option>)}</Select></label>
  const datesF = <><label className={lbl}>From<TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className={lbl}>To<TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></>
  const searchF = (ph: string) => <label className={`${lbl} min-w-[12rem] flex-1`}>Search<TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={ph} /></label>
  const docF = <label className={lbl}>Type<Select value={doc} onChange={(e) => setDoc(e.target.value)}><option>All</option><option>Proforma</option><option>Tax Invoice</option></Select></label>
  const bookingCell = (ff: string | null, ref: string | null) => (ff || ref ? <Link className="text-link hover:underline" to={ff ? `/freight/${ff}` : `/nvocc/${ref}`}>{ref ?? 'Booking'}</Link> : '—')
  // Ameya (20 Dec): the invoice number opens that invoice (draft or Tax Invoice) on its booking, where View PDF is
  const invoiceCell = (r: Row) => (r.ff_shipment_id
    ? <Link className="text-link hover:underline" to={`/freight/${r.ff_shipment_id}?tab=invoicing&invoice=${r.invoice_id}`}>{r.invoice_ref ?? 'Proforma'}</Link>
    : (r.invoice_ref ?? '—'))

  return (
    <Card className="space-y-4 p-5" data-testid="rks-invoice-reports">
      {payFor && <ReceiptsDialog invoice={payFor} onClose={() => setPayFor(null)} onChanged={() => void load()} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-btn border border-border p-0.5 text-[13px]">
          {VIEWS.map(({ v, label }) => (
            <button key={v} data-testid={`rep-${v}`} className={`rounded px-3 py-1 font-medium ${view === v ? 'bg-primary text-white' : 'text-text-2 hover:bg-surface-head'}`} onClick={() => setView(v)}>{label}</button>
          ))}
        </div>
        {mayExport && !blocked && <Button size="sm" variant="secondary" onClick={() => void excel()}>Download Excel</Button>}
      </div>
      {!blocked && <NvoccLeftOut />}
      {blocked && <p className="rounded-btn border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{blocked}</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}

      {view === 'status' && !blocked && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">
            {customerF}{polF}{podF}
            <label className={lbl}>Status<Select value={status} onChange={(e) => setStatus(e.target.value as (typeof STATUSES)[number])}>{STATUSES.map((s) => <option key={s} value={s}>{s === 'Unpaid' ? 'Not paid (all)' : s}</option>)}</Select></label>
            {docF}{curF}{datesF}{searchF('Invoice, booking, container, UTR…')}
          </div>
          <p className="text-[12px] text-text-muted">{shown.length} invoice{shown.length === 1 ? '' : 's'}{shown.some(isOwed) ? ` · still due ${sumByCur(shown.filter(isOwed).map((r) => ({ currency: r.currency, v: r.balance })))}` : ''}</p>
          {status === 'Unpaid' && notCounted}
          <div className="overflow-x-auto">
            <table className="keep-end keep-end-2 w-full min-w-[1400px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                {['Invoice', 'Date', 'Due', 'Customer', 'Booking', 'Line', 'Shipper', 'Consignee', 'POL', 'POD', 'Containers'].map((h) => <th key={h} className={th}>{h}</th>)}
                {['Total', 'Received', 'Balance'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                <th className={th}>Last paid / UTR</th><th className={th}>Status</th><th className={th} />
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.invoice_id} className="border-b border-border last:border-0">
                    <td className={`${td} whitespace-nowrap font-mono`}>{invoiceCell(r)}<span className="block font-sans text-[10px] text-text-muted">{r.doc}</span></td>
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(r.invoice_date)}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.due_date ? fmtDate(r.due_date) : '—'}</td>
                    <td className={td}>{r.party_name ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{bookingCell(r.ff_shipment_id, r.booking_ref)}</td>
                    <td className={td}>{lineOf(r.ff_shipment_id) || '—'}</td>
                    <td className={td}>{r.shipper ?? '—'}</td>
                    <td className={td}>{r.consignee ?? '—'}</td>
                    <td className={td}>{r.pol ?? '—'}</td>
                    <td className={td}>{r.pod ?? '—'}</td>
                    <td className={`${td} max-w-[14rem] font-mono text-[11px]`}><FewBoxes nos={r.container_nos} /></td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{r.currency} {owedAmount(r.currency, r.total)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{owedAmount(r.currency, r.cash + r.tds)}{r.tds > 0.005 && <span className="block text-[10px] text-text-muted">TDS {owedAmount(r.currency, r.tds)}</span>}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono font-semibold`}>{owedAmount(r.currency, r.balance)}</td>
                    <td className={`${td} text-[11px]`}>{r.last_paid_on ? fmtDate(r.last_paid_on) : '—'}{r.utrs && <span className="block font-mono text-text-muted">{r.utrs}</span>}</td>
                    <td className={`${td} whitespace-nowrap`}><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${TONE[r.pay_status] ?? ''}`}>{r.pay_status}</span>{r.days_past_due > 0 && r.balance > 0.005 && <span className="block text-[10px] text-red-700">{r.days_past_due} day{r.days_past_due === 1 ? '' : 's'}</span>}</td>
                    <td className={`${td} whitespace-nowrap text-right`}>{r.balance > 0.005 && pay(r.invoice_id, r.invoice_ref, r.currency, r.total, r.party_name)}</td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={17} className="px-3 py-8 text-center text-text-muted">No invoices match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'outstanding' && !blocked && (
        <>
          <OwedNote here="This report lists what was billed here; the older ones are on Finance." leftOutSaid />
          <div className="flex flex-wrap items-end gap-2 text-[13px]">{customerF}{polF}{podF}{curF}</div>
          <p className="text-[12px] text-text-muted">What each customer still owes on approved proformas and Tax Invoices, after cash and TDS{outstanding.length ? `: ${sumByCur(outstanding.map((o) => ({ currency: o.currency, v: o.due })))} in all` : ''}. Click a customer to open their unpaid invoices here.</p>
          {notCounted}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                <th className={th}>Customer</th><th className={th}>Currency</th>
                {['Unpaid invoices', 'Bookings', 'Containers', 'Outstanding', 'Overdue', 'Oldest days overdue'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                <th className={th}>Last payment</th>
              </tr></thead>
              <tbody>
                {outstanding.map((o) => {
                  const open = openCust.has(o.key)
                  return (
                    <Fragment key={o.key}>
                      <tr data-testid="outstanding-customer" className={`cursor-pointer ${open ? 'bg-primary/5' : 'border-b border-border hover:bg-surface-head'}`} onClick={() => toggleCust(o.key)}>
                        <td className={`${td} font-medium text-link`}>
                          <span className="inline-flex items-center gap-1">{open ? <ChevronDown size={14} className="text-text-muted" /> : <ChevronRight size={14} className="text-text-muted" />}<RowOpen expanded={open}><span className={open ? 'font-semibold' : ''}>{o.party}</span></RowOpen></span>
                        </td>
                        <td className={td}>{o.currency}</td>
                        <td className={`${td} text-right font-mono`}>{o.docs}</td>
                        <td className={`${td} text-right font-mono`}>{o.bookings.size}</td>
                        <td className={`${td} text-right font-mono`}>{o.containers || '—'}</td>
                        <td className={`${td} text-right font-mono font-semibold`}>{owedAmount(o.currency, o.due)}</td>
                        <td className={`${td} text-right font-mono ${o.overdue > 0.005 ? 'text-red-700' : ''}`}>{owedAmount(o.currency, o.overdue)}</td>
                        <td className={`${td} text-right font-mono`}>{o.oldest || '—'}</td>
                        <td className={td}>{o.last ? fmtDate(o.last) : '—'}</td>
                      </tr>
                      {open && (
                        <tr data-testid="outstanding-invoices" className="border-b border-border bg-primary/5">
                          <td colSpan={9} className="px-3 pb-3 pl-7 pt-0">
                            <table className="w-full rounded-btn border border-border bg-surface text-[12px]">
                              <thead><tr className="border-b border-border">
                                {['Invoice', 'Date', 'Due', 'Booking', 'Line', 'Shipper', 'POL', 'POD'].map((h) => <th key={h} className={th}>{h}</th>)}
                                {['Containers', 'Outstanding'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                                <th className={th}>Status</th>
                              </tr></thead>
                              <tbody>
                                {o.invs.map((r) => {
                                  const n = ctrCount(r.container_nos)
                                  return (
                                    <tr key={r.invoice_id} className="border-b border-border">
                                      <td className={`${td} whitespace-nowrap font-mono`}>{invoiceCell(r)}<span className="block font-sans text-[10px] text-text-muted">{r.doc}</span></td>
                                      <td className={`${td} whitespace-nowrap`}>{fmtDate(r.invoice_date)}</td>
                                      <td className={`${td} whitespace-nowrap`}>{r.due_date ? fmtDate(r.due_date) : '—'}</td>
                                      <td className={`${td} whitespace-nowrap font-mono`}>{bookingCell(r.ff_shipment_id, r.booking_ref)}</td>
                                      <td className={td}>{lineOf(r.ff_shipment_id) || '—'}</td>
                                      <td className={td}>{r.shipper ?? '—'}</td>
                                      <td className={td}>{r.pol ?? '—'}</td>
                                      <td className={td}>{r.pod ?? '—'}</td>
                                      <td className={`${td} text-right font-mono`}>{n || '—'}</td>
                                      <td className={`${td} whitespace-nowrap text-right font-mono font-semibold`}>{owedAmount(r.currency, r.balance)}</td>
                                      <td className={`${td} whitespace-nowrap`}><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${TONE[r.pay_status] ?? ''}`}>{r.pay_status}</span>{r.days_past_due > 0 && <span className="block text-[10px] text-red-700">{r.days_past_due} day{r.days_past_due === 1 ? '' : 's'}</span>}</td>
                                    </tr>
                                  )
                                })}
                                <tr className="bg-surface-head font-semibold">
                                  <td className={td} colSpan={8}>{o.party} total ({o.docs} invoice{o.docs === 1 ? '' : 's'})</td>
                                  <td className={`${td} text-right font-mono`}>{o.containers || '—'}</td>
                                  <td className={`${td} whitespace-nowrap text-right font-mono font-bold`}>{o.currency} {owedAmount(o.currency, o.due)}</td>
                                  <td className={td} />
                                </tr>
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
                {outstanding.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-text-muted">Nothing outstanding.</td></tr>}
              </tbody>
              {outTotals.length > 0 && (
                <tfoot data-testid="outstanding-totals">
                  {outTotals.map((t, i) => (
                    <tr key={t.currency} className={`bg-surface-head font-semibold ${i === 0 ? 'border-t-2 border-border' : 'border-t border-border'}`}>
                      <td className={td}>{totalLabel(t.customers.size)}</td>
                      <td className={td}>{t.currency}</td>
                      <td className={`${td} text-right font-mono`}>{t.docs}</td>
                      <td className={`${td} text-right font-mono`}>{t.bookings.size}</td>
                      <td className={`${td} text-right font-mono`}>{t.containers || '—'}</td>
                      <td className={`${td} text-right font-mono font-bold`}>{owedAmount(t.currency, t.due)}</td>
                      <td className={`${td} text-right font-mono ${t.overdue > 0.005 ? 'text-red-700' : ''}`}>{owedAmount(t.currency, t.overdue)}</td>
                      <td className={`${td} text-right font-mono`}>{t.oldest || '—'}</td>
                      <td className={td}>{t.last ? fmtDate(t.last) : '—'}</td>
                    </tr>
                  ))}
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}

      {view === 'received' && !blocked && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">
            {customerF}{polF}{podF}{curF}
            <label className={lbl}>Mode<Select value={mode} onChange={(e) => setMode(e.target.value)}><option>All</option>{modes.map((m) => <option key={m}>{m}</option>)}</Select></label>
            <label className={lbl}>TDS<Select value={tdsF} onChange={(e) => setTdsF(e.target.value as 'All' | 'cut' | 'full')}><option value="All">All</option><option value="full">{TDS_NONE}</option><option value="cut">{TDS_CUT}</option></Select></label>
            {datesF}{searchF('Invoice, booking, UTR…')}
          </div>
          <p className="text-[12px] text-text-muted">{received.length} payment{received.length === 1 ? '' : 's'}{received.length ? ` · received ${sumByCur(received.map((r) => ({ currency: r.currency, v: r.amount })))}` : ''}{received.some((r) => r.tds > 0.005) ? ` · TDS cut ${sumByCur(received.map((r) => ({ currency: r.currency, v: r.tds })))}` : ''}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                {['Date', 'Customer', 'Invoice', 'Booking', 'POL', 'POD', 'Mode', 'UTR / reference'].map((h) => <th key={h} className={th}>{h}</th>)}
                {['Amount', 'TDS'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                <th className={th}>How paid</th><th className={th}>Advice</th><th className={th}>TDS declaration</th>
              </tr></thead>
              <tbody>
                {received.map((r) => (
                  <tr key={r.receipt_id} className="border-b border-border last:border-0">
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(r.received_on)}</td>
                    <td className={td}>{r.party_name ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{r.invoice_ref ?? '—'}<span className="block font-sans text-[10px] text-text-muted">{r.doc}</span></td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{bookingCell(r.ff_shipment_id, r.booking_ref)}</td>
                    <td className={td}>{r.pol ?? '—'}</td>
                    <td className={td}>{r.pod ?? '—'}</td>
                    <td className={td}>{r.mode ?? '—'}</td>
                    <td className={`${td} font-mono`}>{r.reference ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{r.currency} {owedAmount(r.currency, r.amount)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{r.tds > 0.005 ? owedAmount(r.currency, r.tds) : '—'}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.tds > 0.005 ? <span className="font-semibold text-red-700">After TDS</span> : <span className="font-semibold text-emerald-700">In full</span>}</td>
                    <td className={td}>{r.has_advice ? 'Yes' : <span className="text-red-700">No</span>}</td>
                    <td className={td}>{r.tds > 0.005 ? (r.tds_letter_in ? 'In' : <span className="text-red-700">Pending</span>) : '—'}</td>
                  </tr>
                ))}
                {received.length === 0 && <tr><td colSpan={13} className="px-3 py-8 text-center text-text-muted">No payments match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'tds' && !blocked && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">{customerF}{polF}{podF}{searchF('Invoice, booking, customer…')}</div>
          <div className="grid max-w-md grid-cols-2 gap-2">
            <div className="rounded-btn border border-line p-3"><p className="text-[11px] uppercase text-text-muted">Customers</p><p className="font-mono text-lg font-bold text-red-700" data-testid="tds-pending-customers">{tdsCustomers}</p></div>
            <div className="rounded-btn border border-line p-3"><p className="text-[11px] uppercase text-text-muted">Bookings</p><p className="font-mono text-lg font-bold text-red-700" data-testid="tds-pending-bookings">{tdsBookings}</p></div>
          </div>
          <p className="text-[12px] text-text-muted">Customers who paid after TDS deduction and whose TDS declaration is not in yet. It holds nothing back; press Paid to upload it.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                {['Customer', 'Booking', 'POL', 'POD', 'Invoice'].map((h) => <th key={h} className={th}>{h}</th>)}
                <th className={`${th} text-right`}>TDS cut</th><th className={th}>Last paid</th><th className={th}>Allowed by Admin</th><th className={th} />
              </tr></thead>
              <tbody>
                {tdsRows.map((g) => (
                  <tr key={g.invoice_id} className="border-b border-border last:border-0">
                    <td className={td}>{g.party_name ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{bookingCell(g.ff_shipment_id, g.booking_ref)}</td>
                    <td className={td}>{laneOf(g.ff_shipment_id)?.pol ?? '—'}</td>
                    <td className={td}>{laneOf(g.ff_shipment_id)?.pod ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{g.invoice_ref ?? '—'}<span className="block font-sans text-[10px] text-text-muted">{g.doc}</span></td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{g.currency} {owedAmount(g.currency, g.tds)}</td>
                    <td className={td}>{g.last_paid_on ? fmtDate(g.last_paid_on) : '—'}</td>
                    <td className={`${td} text-[11px]`}>{allowedBy(g) || '—'}</td>
                    <td className={`${td} text-right`}>{pay(g.invoice_id, g.invoice_ref, g.currency, g.total, g.party_name)}</td>
                  </tr>
                ))}
                {tdsRows.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-text-muted">Every TDS declaration is in.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'mix' && !blocked && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">{customerF}{polF}{podF}{datesF}</div>
          <p className="text-[12px] text-text-muted">Per customer: payments that came in full, and payments that came in after TDS was deducted.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                <th className={th}>Customer</th><th className={`${th} text-right`}>{TDS_NONE}</th><th className={`${th} text-right`}>{TDS_CUT}</th>
                <th className={`${th} text-right`}>TDS cut</th><th className={th}>Usually pays</th><th className={th}>Last payment</th>
              </tr></thead>
              <tbody>
                {mix.map((o) => (
                  <tr key={o.party_id ?? o.party} className="border-b border-border last:border-0">
                    <td className={td}>{o.party}</td>
                    <td className={`${td} text-right font-mono text-emerald-700`}>{o.full}</td>
                    <td className={`${td} text-right font-mono text-red-700`}>{o.cut}</td>
                    <td className={`${td} text-right font-mono`}>{sumByCur(o.tds) || '—'}</td>
                    <td className={td}>{o.cut === 0 ? 'In full' : o.full === 0 ? 'After TDS' : 'Both ways'}</td>
                    <td className={td}>{o.last ? `${fmtDate(o.last)}, ${o.lastHow}` : '—'}</td>
                  </tr>
                ))}
                {mix.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-text-muted">No payments yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'nopay' && !blocked && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">
            {customerF}{polF}{podF}{docF}{datesF}
            <label className="flex items-center gap-2 pb-2 text-[12px] text-text-2"><input type="checkbox" checked={onlyAllowed} onChange={(e) => setOnlyAllowed(e.target.checked)} />Only Tax Invoices an Admin allowed</label>
            {searchF('Invoice, booking, customer…')}
          </div>
          <p className="text-[12px] text-text-muted">{nopay.length} invoice{nopay.length === 1 ? '' : 's'} with payment, payment advice or UTR still pending{nopay.some((g) => g.balance > 0.005) ? ` · due ${sumByCur(nopay.map((g) => ({ currency: g.currency, v: g.balance })))}` : ''}.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                {['Invoice', 'Date', 'Customer', 'Booking', 'POL', 'POD'].map((h) => <th key={h} className={th}>{h}</th>)}
                {['Total', 'Balance'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                <th className={th}>Pending</th><th className={th}>Allowed by Admin</th><th className={th} />
              </tr></thead>
              <tbody>
                {nopay.map((g) => (
                  <tr key={g.invoice_id} className="border-b border-border last:border-0">
                    <td className={`${td} whitespace-nowrap font-mono`}>{g.invoice_ref ?? '—'}<span className="block font-sans text-[10px] text-text-muted">{g.doc}</span></td>
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(g.invoice_date)}</td>
                    <td className={td}>{g.party_name ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{bookingCell(g.ff_shipment_id, g.booking_ref)}</td>
                    <td className={td}>{laneOf(g.ff_shipment_id)?.pol ?? '—'}</td>
                    <td className={td}>{laneOf(g.ff_shipment_id)?.pod ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{g.currency} {owedAmount(g.currency, g.total)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono font-semibold`}>{owedAmount(g.currency, g.balance)}</td>
                    <td className={`${td} text-[11px] text-red-700`}>{g.missing.join(', ')}</td>
                    <td className={`${td} text-[11px]`}>{allowedBy(g) || '—'}</td>
                    <td className={`${td} text-right`}>{pay(g.invoice_id, g.invoice_ref, g.currency, g.total, g.party_name)}</td>
                  </tr>
                ))}
                {nopay.length === 0 && <tr><td colSpan={11} className="px-3 py-8 text-center text-text-muted">Nothing here.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  )
}
