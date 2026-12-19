import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useIsAdmin } from '../finance/shared'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { ReceiptsDialog, type ReceiptInvoice } from './ReceiptsDialog'

/**
 * RKS Reports tab of Invoicing (SQL 1610, Ameya 19 Dec 2026).
 *  - Invoice status: every saved draft (Proforma) and issued Tax Invoice with the booking's shipper, consignee, POL, POD and container
 *    numbers, what was received (cash, TDS), the balance and Paid / Part paid / Pending / Overdue. Filters: customer, status, type,
 *    currency, dates, search. Excel download for those who may export.
 *  - Outstanding by customer: per customer and currency, what is still due, how much of it is overdue and the oldest days overdue.
 *    Clicking a customer opens their unpaid invoices.
 * The rows come from rks_invoice_report (read only). Mark paid opens the same payment screen as on the booking.
 */
interface Row {
  invoice_id: string; invoice_ref: string | null; doc: string; invoice_date: string; due_date: string | null; party_id: string | null; party_name: string | null; currency: string
  total: number; cash: number; tds: number; balance: number; pay_status: string; days_past_due: number; last_paid_on: string | null; utrs: string | null
  ff_shipment_id: string | null; booking_ref: string | null; shipper: string | null; consignee: string | null; pol: string | null; pod: string | null; container_nos: string | null; hbl_no: string | null
}
const STATUSES = ['All', 'Unpaid', 'Pending', 'Overdue', 'Part paid', 'Paid'] as const
const TONE: Record<string, string> = { Paid: 'bg-emerald-100 text-emerald-800', Overdue: 'bg-red-100 text-red-800', 'Part paid': 'bg-amber-100 text-amber-800', Pending: 'bg-surface-head text-text-2' }
const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-text-muted whitespace-nowrap'
const td = 'px-3 py-2 align-top'
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

export function RksInvoiceReports() {
  const access = useAccess()
  const isAdmin = useIsAdmin()
  const mayPay = access.can('acc.receipts.use')
  const mayExport = isAdmin || access.can('acc.export.use')
  const brandLogo = useCompanyBrand().logoUrl
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState<'status' | 'outstanding'>('status')
  const [party, setParty] = useState('')
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('Unpaid')
  const [doc, setDoc] = useState('All')
  const [cur, setCur] = useState('All')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const [payFor, setPayFor] = useState<ReceiptInvoice | null>(null)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_invoice_report', { p_include_test: false })
    if (error) {
      setErr(/rks_invoice_report|does not exist|could not find/i.test(error.message) ? 'These reports start working once SQL 1610 is run on the live database.' : error.message)
      setRows([]); return
    }
    setErr('')
    setRows(((data as Row[]) ?? []).map((r) => ({ ...r, total: Number(r.total), cash: Number(r.cash), tds: Number(r.tds), balance: Number(r.balance), days_past_due: Number(r.days_past_due) })))
  }, [])
  useEffect(() => { void load() }, [load])

  const customers = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of rows ?? []) if (r.party_id) m.set(r.party_id, r.party_name ?? '—')
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows])
  const currencies = useMemo(() => [...new Set((rows ?? []).map((r) => r.currency))].sort(), [rows])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (rows ?? []).filter((r) =>
      (!party || r.party_id === party)
      && (status === 'All' || (status === 'Unpaid' ? r.pay_status !== 'Paid' : r.pay_status === status))
      && (doc === 'All' || r.doc === doc)
      && (cur === 'All' || r.currency === cur)
      && (!from || r.invoice_date >= from) && (!to || r.invoice_date <= to)
      && (!t || [r.invoice_ref, r.party_name, r.booking_ref, r.shipper, r.consignee, r.pol, r.pod, r.container_nos, r.hbl_no, r.utrs].some((v) => (v ?? '').toLowerCase().includes(t))))
  }, [rows, party, status, doc, cur, from, to, q])

  const dueByCur = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of shown) if (r.balance > 0.005) m.set(r.currency, (m.get(r.currency) ?? 0) + r.balance)
    return [...m.entries()]
  }, [shown])

  const outstanding = useMemo(() => {
    const m = new Map<string, { party_id: string | null; party: string; currency: string; docs: number; billed: number; cash: number; tds: number; due: number; overdue: number; oldest: number; last: string | null }>()
    for (const r of rows ?? []) {
      if (cur !== 'All' && r.currency !== cur) continue
      const k = `${r.party_id ?? r.party_name}|${r.currency}`
      const o = m.get(k) ?? { party_id: r.party_id, party: r.party_name ?? '—', currency: r.currency, docs: 0, billed: 0, cash: 0, tds: 0, due: 0, overdue: 0, oldest: 0, last: null }
      o.billed += r.total; o.cash += r.cash; o.tds += r.tds
      if (r.balance > 0.005) {
        o.docs += 1; o.due += r.balance
        if (r.days_past_due > 0) { o.overdue += r.balance; o.oldest = Math.max(o.oldest, r.days_past_due) }
      }
      if (r.last_paid_on && (!o.last || r.last_paid_on > o.last)) o.last = r.last_paid_on
      m.set(k, o)
    }
    return [...m.values()].filter((o) => o.due > 0.005).sort((a, b) => b.overdue - a.overdue || b.due - a.due)
  }, [rows, cur])

  const filterLine = () => [party && `Customer: ${customers.find((c) => c[0] === party)?.[1] ?? ''}`, status !== 'All' && `Status: ${status}`, doc !== 'All' && `Type: ${doc}`, cur !== 'All' && `Currency: ${cur}`,
    (from || to) && `Dates: ${from ? fmtDate(from) : '…'} to ${to ? fmtDate(to) : '…'}`, q && `Search: ${q}`].filter(Boolean).join(' · ')

  const excel = async () => {
    setMsg('')
    const today = todayIst()
    const m = view === 'status'
      ? await downloadXlsx({
        title: 'Invoice status', ...sheetBrand(companyName, brandLogo), noGroups: true,
        heading: ['Invoice status', `Date: ${fmtDate(today)}`], subtitle: [filterLine() || 'All invoices'],
        cols: ['Invoice no.', 'Type', 'Date', 'Due', 'Customer', 'Booking', 'Shipper', 'Consignee', 'POL', 'POD', 'Containers', 'HBL', 'Currency', 'Total', 'Received', 'TDS', 'Balance', 'Status', 'Days overdue', 'Last paid', 'UTR'].map((label) => ({ label, group: '' })),
        rows: shown.map((r) => [r.invoice_ref ?? '', r.doc, fmtDate(r.invoice_date), r.due_date ? fmtDate(r.due_date) : '', r.party_name ?? '', r.booking_ref ?? '', r.shipper ?? '', r.consignee ?? '', r.pol ?? '', r.pod ?? '', r.container_nos ?? '', r.hbl_no ?? '', r.currency,
          money(r.total), money(r.cash), money(r.tds), money(r.balance), r.pay_status, r.days_past_due ? String(r.days_past_due) : '', r.last_paid_on ? fmtDate(r.last_paid_on) : '', r.utrs ?? '']),
      }, `invoice-status-${today}.xlsx`)
      : await downloadXlsx({
        title: 'Outstanding by customer', ...sheetBrand(companyName, brandLogo), noGroups: true,
        heading: ['Outstanding by customer', `Date: ${fmtDate(today)}`], subtitle: [cur !== 'All' ? `Currency: ${cur}` : 'All currencies'],
        cols: ['Customer', 'Currency', 'Unpaid invoices', 'Billed', 'Received', 'TDS', 'Outstanding', 'Overdue', 'Oldest days overdue', 'Last payment'].map((label) => ({ label, group: '' })),
        rows: outstanding.map((o) => [o.party, o.currency, String(o.docs), money(o.billed), money(o.cash), money(o.tds), money(o.due), money(o.overdue), o.oldest ? String(o.oldest) : '', o.last ? fmtDate(o.last) : '']),
      }, `outstanding-by-customer-${today}.xlsx`)
    if (m) setMsg(m)
  }

  if (rows === null) return <Loading />
  return (
    <Card className="space-y-4 p-5" data-testid="rks-invoice-reports">
      {payFor && <ReceiptsDialog invoice={payFor} onClose={() => setPayFor(null)} onChanged={() => void load()} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-btn border border-border p-0.5 text-[13px]">
          {(['status', 'outstanding'] as const).map((v) => (
            <button key={v} className={`rounded px-3 py-1 font-medium ${view === v ? 'bg-primary text-white' : 'text-text-2 hover:bg-surface-head'}`} onClick={() => setView(v)}>{v === 'status' ? 'Invoice status' : 'Outstanding by customer'}</button>
          ))}
        </div>
        {mayExport && !err && <Button size="sm" variant="secondary" onClick={() => void excel()}>Download Excel</Button>}
      </div>
      {err && <p className="rounded-btn border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{err}</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}

      {view === 'status' && !err && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">Customer<Select value={party} onChange={(e) => setParty(e.target.value)}><option value="">All customers</option>{customers.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></label>
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">Status<Select value={status} onChange={(e) => setStatus(e.target.value as (typeof STATUSES)[number])}>{STATUSES.map((s) => <option key={s} value={s}>{s === 'Unpaid' ? 'Not paid (all)' : s}</option>)}</Select></label>
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">Type<Select value={doc} onChange={(e) => setDoc(e.target.value)}><option>All</option><option>Draft</option><option>Tax Invoice</option></Select></label>
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">Currency<Select value={cur} onChange={(e) => setCur(e.target.value)}><option>All</option>{currencies.map((c) => <option key={c}>{c}</option>)}</Select></label>
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">From<TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">To<TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-[11px] text-text-muted">Search<TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Invoice, booking, container, UTR…" /></label>
          </div>
          <p className="text-[12px] text-text-muted">
            {shown.length} invoice{shown.length === 1 ? '' : 's'}{dueByCur.length ? ` · still due ${dueByCur.map(([c, n]) => `${c} ${money(n)}`).join(', ')}` : ''}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1400px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                {['Invoice', 'Date', 'Due', 'Customer', 'Booking', 'Shipper', 'Consignee', 'POL', 'POD', 'Containers'].map((h) => <th key={h} className={th}>{h}</th>)}
                {['Total', 'Received', 'Balance'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                <th className={th}>Status</th><th className={th}>Last paid / UTR</th><th className={th} />
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.invoice_id} className="border-b border-border last:border-0">
                    <td className={`${td} whitespace-nowrap font-mono`}>{r.invoice_ref ?? '—'}<span className="block font-sans text-[10px] text-text-muted">{r.doc}</span></td>
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(r.invoice_date)}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.due_date ? fmtDate(r.due_date) : '—'}</td>
                    <td className={td}>{r.party_name ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap font-mono`}>{r.ff_shipment_id ? <Link className="text-link hover:underline" to={`/freight/${r.ff_shipment_id}`}>{r.booking_ref ?? 'Booking'}</Link> : '—'}</td>
                    <td className={td}>{r.shipper ?? '—'}</td>
                    <td className={td}>{r.consignee ?? '—'}</td>
                    <td className={td}>{r.pol ?? '—'}</td>
                    <td className={td}>{r.pod ?? '—'}</td>
                    <td className={`${td} max-w-[14rem] font-mono text-[11px]`}>{r.container_nos ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{r.currency} {money(r.total)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{money(r.cash + r.tds)}{r.tds > 0.005 && <span className="block text-[10px] text-text-muted">TDS {money(r.tds)}</span>}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono font-semibold`}>{money(r.balance)}</td>
                    <td className={`${td} whitespace-nowrap`}><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${TONE[r.pay_status] ?? ''}`}>{r.pay_status}</span>{r.days_past_due > 0 && r.balance > 0.005 && <span className="block text-[10px] text-red-700">{r.days_past_due} days</span>}</td>
                    <td className={`${td} text-[11px]`}>{r.last_paid_on ? fmtDate(r.last_paid_on) : '—'}{r.utrs && <span className="block font-mono text-text-muted">{r.utrs}</span>}</td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      {mayPay && r.balance > 0.005 && <Button size="sm" onClick={() => setPayFor({ id: r.invoice_id, ref: r.invoice_ref ?? 'Draft', currency: r.currency, total: r.total, party: r.party_name })}>Mark paid</Button>}
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={16} className="px-3 py-8 text-center text-text-muted">No invoices match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'outstanding' && !err && (
        <>
          <div className="flex flex-wrap items-end gap-2 text-[13px]">
            <label className="flex flex-col gap-1 text-[11px] text-text-muted">Currency<Select value={cur} onChange={(e) => setCur(e.target.value)}><option>All</option>{currencies.map((c) => <option key={c}>{c}</option>)}</Select></label>
            <p className="pb-1.5 text-[12px] text-text-muted">What each customer still owes on drafts and Tax Invoices, after cash and TDS. Click a customer to see their unpaid invoices.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-[12px]">
              <thead><tr className="border-b-2 border-border">
                <th className={th}>Customer</th><th className={th}>Currency</th>
                {['Unpaid invoices', 'Billed', 'Received', 'Outstanding', 'Overdue', 'Oldest days overdue'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
                <th className={th}>Last payment</th>
              </tr></thead>
              <tbody>
                {outstanding.map((o) => (
                  <tr key={`${o.party_id}|${o.currency}`} className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-head" onClick={() => { setParty(o.party_id ?? ''); setCur(o.currency); setStatus('Unpaid'); setDoc('All'); setQ(''); setFrom(''); setTo(''); setView('status') }}>
                    <td className={`${td} font-medium text-link`}>{o.party}</td>
                    <td className={td}>{o.currency}</td>
                    <td className={`${td} text-right font-mono`}>{o.docs}</td>
                    <td className={`${td} text-right font-mono`}>{money(o.billed)}</td>
                    <td className={`${td} text-right font-mono`}>{money(o.cash + o.tds)}</td>
                    <td className={`${td} text-right font-mono font-semibold`}>{money(o.due)}</td>
                    <td className={`${td} text-right font-mono ${o.overdue > 0.005 ? 'text-red-700' : ''}`}>{money(o.overdue)}</td>
                    <td className={`${td} text-right font-mono`}>{o.oldest || '—'}</td>
                    <td className={td}>{o.last ? fmtDate(o.last) : '—'}</td>
                  </tr>
                ))}
                {outstanding.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-text-muted">Nothing outstanding.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  )
}
