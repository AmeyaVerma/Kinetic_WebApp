import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { CsvButton } from '../ui/CsvButton'
import { Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { overdueInvoices, todayIst } from '../../lib/kpi'
import { profitColor, profitTone } from '../../lib/profitTone'

/**
 * One layout for a report (spec B7): a filter card, four tiles, a chart, and a detail table with an Excel export.
 * The three RKS reports below use it: Overdue invoices, Open exceptions and Quotes.
 */
export function ReportLayout({ title, hint, filters, tiles, chart, columns, rows, exportName, empty, cellClass, profitChart }: {
  title: string
  hint: string
  filters: ReactNode
  /** tone: an extra class for the figure, e.g. profitTone(n) on a profit tile. */
  tiles: { label: string; value: string | number; tone?: string }[]
  chart: { label: string; value: number }[]
  columns: string[]
  rows: (string | number | ReactNode)[][]
  exportName: string
  empty: string
  /** An extra class for one table cell (row i, column j), e.g. profitTone on the profit columns. The Excel export is unchanged. */
  cellClass?: (i: number, j: number) => string
  /** The chart is profit: each bar green above 0, red at 0 or below. */
  profitChart?: boolean
}) {
  const max = Math.max(1, ...chart.map((c) => (profitChart ? Math.abs(c.value) : c.value)))
  const csv = rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, typeof r[i] === 'object' ? '' : r[i]])))
  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <div><p className="text-sm font-semibold text-heading">{title}</p><p className="text-xs text-muted">{hint}</p></div>
        <div className="flex flex-wrap items-end gap-3">{filters}</div>
      </Card>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tiles.map((t) => <Card key={t.label} className="p-4"><p className="text-xs uppercase tracking-wide text-muted">{t.label}</p><p className={`mt-2 text-2xl font-bold ${t.tone || 'text-heading'}`}>{t.value}</p></Card>)}
      </div>
      <Card className="p-4">
        {chart.length === 0 ? <p className="py-6 text-center text-sm text-muted">{empty}</p> : (
          <ul className="space-y-2">
            {chart.map((c, ci) => (
              <li key={c.label}>
                <div className="flex justify-between text-xs"><span className="truncate pr-2 text-heading">{c.label}</span><span className={`font-semibold ${profitChart ? profitTone(c.value) : 'text-body'}`}>{c.value.toLocaleString()}</span></div>
                <div className="mt-0.5 h-2 bg-surface-2"><div className={`h-2 ${ci < 15 ? 'm-scale-x' : ''}`} style={{ width: `${(Math.max(0, profitChart ? Math.abs(c.value) : c.value) / max) * 100}%`, background: profitChart ? profitColor(c.value) : '#047857' }} /></div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <p className="text-xs font-semibold text-heading">{rows.length} row{rows.length === 1 ? '' : 's'}</p>
          <CsvButton filename={exportName} rows={csv} label="Download Excel" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">{columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => <tr key={i} className="border-b border-line last:border-0">{r.map((v, j) => <td key={j} className={`px-3 py-2 text-xs ${cellClass?.(i, j) || 'text-body'}`}>{v}</td>)}</tr>)}
              {rows.length === 0 && <tr><td colSpan={columns.length} className="px-3 py-8 text-center text-sm text-muted">{empty}</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

const daysBetween = (a: string, b: string) => Math.round((new Date(b + 'T00:00:00Z').getTime() - new Date(a + 'T00:00:00Z').getTime()) / 86_400_000)

/** Tax Invoices past their due date and not paid, by customer, in each invoice's own currency. */
export function OverdueInvoicesReport() {
  const [rows, setRows] = useState<{ id: string; created_at: string; total_inr: number | null; invoice_no: string | null; erp_ref: string | null; zoho_invoice_number: string | null; party_name: string | null; due_date: string; currency: string; grand_total: number | null }[]>([])
  const [customer, setCustomer] = useBackState('rks-reports.customer', '')
  const today = todayIst()
  const load = useCallback(async () => {
    const { data } = await supabase.from('invoices').select('id, created_at, total_inr, invoice_no, erp_ref, zoho_invoice_number, party_name, due_date, currency, grand_total')
      .eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).eq('is_test', false).not('status', 'in', '("Cancelled","Void","Paid")').lt('due_date', today).order('due_date').limit(2000)
    setRows(overdueInvoices(((data as never) ?? []) as { id: string; created_at: string; total_inr: number | null; invoice_no: string | null; erp_ref: string | null; zoho_invoice_number: string | null; party_name: string | null; due_date: string; currency: string; grand_total: number | null }[], today))   // one definition of overdue (src/lib/kpi.ts), same as Home
  }, [today])
  useEffect(() => { void load() }, [load])
  const shown = useMemo(() => rows.filter((r) => !customer || (r.party_name ?? '').toLowerCase().includes(customer.toLowerCase())), [rows, customer])
  const byCur = new Map<string, number>()
  for (const r of shown) byCur.set(r.currency, (byCur.get(r.currency) ?? 0) + Number(r.grand_total ?? 0))
  const byCustomer = new Map<string, number>()
  for (const r of shown) byCustomer.set(r.party_name ?? 'Unknown', (byCustomer.get(r.party_name ?? 'Unknown') ?? 0) + 1)
  const oldest = shown[0] ? daysBetween(shown[0].due_date, today) : 0
  return (
    <ReportLayout
      title="Overdue invoices" hint="Tax Invoices past their due date and not yet paid. Amounts stay in each invoice's own currency."
      filters={<label className="text-[11px] text-muted">Customer<TextInput className="mt-1 w-56" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Part of the name" /></label>}
      tiles={[
        { label: 'Overdue invoices', value: shown.length },
        { label: 'Customers', value: byCustomer.size },
        { label: 'Oldest (days late)', value: oldest },
        { label: 'Amount', value: [...byCur.entries()].map(([c, v]) => `${c} ${money(v)}`).join(' · ') || 'None' },
      ]}
      chart={[...byCustomer.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value]) => ({ label, value }))}
      columns={['Invoice', 'Customer', 'Due', 'Days late', 'Amount']}
      rows={shown.map((r) => [(r.erp_ref ?? r.invoice_no ?? r.zoho_invoice_number ?? '—'), r.party_name ?? '—', fmtDate(r.due_date), daysBetween(r.due_date, today), `${r.currency} ${money(Number(r.grand_total ?? 0))}`])}
      exportName="overdue-invoices" empty="No overdue invoices. Every Tax Invoice is paid or not yet due."
    />
  )
}

/** Bookings with an exception that has not been closed. */
export function OpenExceptionsReport() {
  const [rows, setRows] = useState<{ kind: string; reason: string; happened_on: string; new_date: string | null; ff_shipments: { ref: string; customer_name: string } | null }[]>([])
  const [kind, setKind] = useBackState('rks-reports.kind', '')
  const load = useCallback(async () => {
    const { data } = await supabase.from('ff_exceptions').select('kind, reason, happened_on, new_date, ff_shipments!inner(ref, customer_name)').is('closed_at', null).order('happened_on', { ascending: false }).limit(2000)
    setRows((data as never) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  const shown = rows.filter((r) => !kind || r.kind === kind)
  const count = (k: string) => shown.filter((r) => r.kind === k).length
  const byKind = new Map<string, number>()
  for (const r of shown) byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + 1)
  return (
    <ReportLayout
      title="Open exceptions" hint="Rolled, Vessel delayed, Missed cut-off, Customs hold, Damage and Shortage that have not been closed with a note."
      filters={<label className="text-[11px] text-muted">Type<Select className="mt-1 w-48" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All types</option>{['Rolled', 'Vessel delayed', 'Missed cut-off', 'Customs hold', 'Damage', 'Shortage'].map((k) => <option key={k}>{k}</option>)}</Select></label>}
      tiles={[{ label: 'Open exceptions', value: shown.length }, { label: 'Rolled or delayed', value: count('Rolled') + count('Vessel delayed') }, { label: 'Customs hold', value: count('Customs hold') }, { label: 'Damage or shortage', value: count('Damage') + count('Shortage') }]}
      chart={[...byKind.entries()].map(([label, value]) => ({ label, value }))}
      columns={['Booking', 'Customer', 'Type', 'Happened', 'New date', 'Reason']}
      rows={shown.map((r) => [r.ff_shipments?.ref ?? '—', r.ff_shipments?.customer_name ?? '—', r.kind, fmtDate(r.happened_on), r.new_date ? fmtDate(r.new_date) : '—', r.reason])}
      exportName="open-exceptions" empty="No open exceptions."
    />
  )
}

/** Quotes by outcome: sent, accepted, expired, lost. */
export function QuotesReport() {
  const [rows, setRows] = useState<{ quote_no: string | null; customer_name: string | null; status: string; valid_until: string | null; origin: string | null; destination: string | null }[]>([])
  const [status, setStatus] = useBackState('rks-reports.status', '')
  const today = todayIst()
  const load = useCallback(async () => {
    const { data } = await supabase.from('quotations').select('quote_no, customer_name, status, valid_until, origin, destination').order('created_at', { ascending: false }).limit(2000)
    setRows((data as never) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  // a quote still "Sent" after its valid-until date is shown as Expired
  const outcome = (r: { status: string; valid_until: string | null }) => (/sent/i.test(r.status) && r.valid_until && r.valid_until < today ? 'Expired' : r.status)
  const shown = rows.filter((r) => !status || outcome(r) === status)
  const n = (s: string) => rows.filter((r) => outcome(r) === s).length
  const outcomes = [...new Set(rows.map(outcome))]
  return (
    <ReportLayout
      title="Quotes" hint="Every quote by what became of it. A quote still waiting after its valid-until date counts as Expired."
      filters={<label className="text-[11px] text-muted">Outcome<Select className="mt-1 w-48" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{outcomes.map((k) => <option key={k}>{k}</option>)}</Select></label>}
      tiles={[{ label: 'Quotes', value: rows.length }, { label: 'Sent', value: n('Sent') }, { label: 'Accepted', value: n('Accepted') }, { label: 'Expired or lost', value: n('Expired') + n('Lost') + n('Rejected') }]}
      chart={outcomes.map((label) => ({ label, value: n(label) }))}
      columns={['Quote', 'Customer', 'Lane', 'Valid until', 'Outcome']}
      rows={shown.map((r) => [r.quote_no ?? '—', r.customer_name ?? '—', `${r.origin ?? ''} → ${r.destination ?? ''}`, r.valid_until ? fmtDate(r.valid_until) : '—', outcome(r)])}
      exportName="quotes" empty="No quotes yet."
    />
  )
}

