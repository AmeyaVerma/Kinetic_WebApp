import { useBackState } from '../lib/backState'
import { HeroTitle } from '../components/ui/HeroTitle'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Clock, RefreshCw } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { StatKpi } from '../components/ui/StatKpi'
import { Loading } from '../components/ui/Loading'
import { CsvButton } from '../components/ui/CsvButton'
import { ReceiptsDialog, type ReceiptInvoice } from '../components/invoicing/ReceiptsDialog'
import { supabase } from '../lib/supabaseClient'
import { useIsAdmin } from '../components/finance/shared'
import { ageingByCustomer, ageingTotals, BUCKETS, overdueList, type AgeRow } from '../lib/receipts'
import { owedAmount } from '../lib/outstandingByCustomer'
import { fmtDate } from '../lib/dates'
import { useAccess } from '../lib/access'
import { useTicksOn } from '../lib/company'
import { BackLink } from '../components/ui/BackLink'

/**
 * Receivables ageing (E1.5): what customers owe on Tax Invoices, in buckets of days past the due date, one line per customer and currency,
 * plus the overdue list (oldest first). Amounts are the balance after receipts and TDS. Finance, Admin and Management read it; Finance and
 * Admin record receipts from the overdue list. Test invoices are left out unless an Admin asks for them.
 */
/** 179: the first bucket holds invoices 1 to 30 days late (an invoice due today is not late yet), so it is labelled 1-30. */
const bucketLabel = (b: string) => (b === 'Not due' ? 'Not yet due' : `${b === '0-30' ? '1-30' : b} days past due`)

interface Row extends AgeRow { total: number; settled: number; due_date: string | null; invoice_date: string; ff_shipment_id: string | null; booking_ref: string | null }

/** #101: on RKS this renders as the Receipts and ageing tab of Invoicing (embedded: no own back link or heading). */
export function AgeingPage({ embedded = false }: { embedded?: boolean } = {}) {
  // #103: "Show test invoices" is Admin only, and hidden while an Admin previews another role
  const isAdmin = useIsAdmin()
  const access = useAccess()
  const rksAge = useTicksOn() // KP6: ticks decide for Kinetic too
  const mayExport = rksAge ? access.can('acc.ageing.export.use') : true
  const mayReceipts = rksAge ? access.can('acc.receipts.view') : true
  const [rows, setRows] = useState<Row[] | null>(null)
  const [showTest, setShowTest] = useBackState('ageing-page.showTest', false)
  const [cur, setCur] = useState('')
  const [dlg, setDlg] = useState<ReceiptInvoice | null>(null)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    setErr('')
    const { data, error } = await supabase.rpc('receivables_ageing', { p_include_test: showTest })
    if (error) { setErr(error.message); setRows([]); return }
    setRows((data as Row[]) ?? [])
  }, [showTest])
  useEffect(() => { void load() }, [load])

  const currencies = useMemo(() => Array.from(new Set((rows ?? []).map((r) => r.currency))).sort(), [rows])
  const active = cur && currencies.includes(cur) ? cur : currencies[0] ?? ''
  const lines = useMemo(() => ageingByCustomer(rows ?? []), [rows])
  const totals = useMemo(() => ageingTotals(lines, active), [lines, active])
  const overdue = useMemo(() => overdueList((rows ?? []).filter((r) => r.currency === active)) as Row[], [rows, active])
  const shownLines = lines.filter((l) => l.currency === active)

  const csv = shownLines.map((l) => ({ Customer: l.party, Currency: l.currency, ...Object.fromEntries(BUCKETS.map((b) => [bucketLabel(b), l.buckets[b]])), Total: l.total }))

  return (
    <div className="space-y-5">
      <HeroTitle off={embedded}><div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {!embedded && <BackLink to="/accounts" className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-heading"><ArrowLeft size={12} /> Invoicing</BackLink>}
          {!embedded && <h1 className="text-2xl font-bold">Receipts and ageing</h1>}
          {/* 179: the note says how the age is worked out, in the same words as the columns */}
          <p className="mt-1 max-w-3xl text-sm text-muted">What customers still owe on issued Tax Invoices, after receipts and TDS, grouped by how many days each invoice is past its due date, counted to today's India date. The due date is the invoice date plus the customer's credit days; an invoice saved without one counts from its invoice date. Credit and debit notes change the invoice they belong to. Proformas, drafts, cancelled{showTest ? '' : ' and test'} invoices are left out, and each currency is shown on its own.</p>
        </div>
        <div className="flex items-center gap-2">
          {currencies.length > 1 && (
            <select aria-label="Currency" value={active} onChange={(e) => setCur(e.target.value)} className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading">
              {currencies.map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
          {isAdmin && <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="accent-acc" /> Show test invoices</label>}
          <Button variant="ghost" size="sm" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
        </div>
      </div></HeroTitle>
      {err && <p className="text-sm text-accent-coral">{err}</p>}
      {rows === null ? <Loading /> : rows.length === 0 ? (
        <Card className="p-8 text-center"><p className="text-sm text-heading">Nothing is owed on any Tax Invoice.</p><p className="mt-1 text-xs text-muted">When a Tax Invoice is raised and not fully paid, it appears here with its age.</p></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {BUCKETS.map((b) => <StatKpi key={b} icon={<Clock size={17} />} label={bucketLabel(b)} value={`${active} ${owedAmount(active, totals[b])}`} tint={b === '90+' ? '#FEE2E2' : b === 'Not due' ? '#ECFDF5' : '#FEF3C7'} color={b === '90+' ? '#B91C1C' : b === 'Not due' ? '#10B981' : '#B45309'} />)}
          </div>
          <Card className="overflow-x-auto p-0">
            <div className="flex items-center justify-between border-b border-line px-4 py-3"><p className="text-sm font-semibold">By customer</p>{mayExport && <CsvButton filename="receivables-ageing" rows={csv} />}</div>
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-2.5">Customer</th>{BUCKETS.map((b) => <th key={b} className="px-3 py-2.5 text-right">{b === 'Not due' ? 'Not yet due' : b === '0-30' ? '1-30' : b}</th>)}<th className="px-4 py-2.5 text-right">Total ({active})</th></tr></thead>
              <tbody>
                {shownLines.map((l) => (
                  <tr key={`${l.partyId}-${l.currency}`} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5 text-xs font-medium text-heading">{l.party} <span className="text-muted">({l.invoices})</span></td>
                    {BUCKETS.map((b) => <td key={b} className={`px-3 py-2.5 text-right font-mono text-xs ${b === '90+' && l.buckets[b] > 0 ? 'font-bold text-accent-coral' : ''}`}>{l.buckets[b] ? owedAmount(active, l.buckets[b]) : '—'}</td>)}
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-bold text-heading">{owedAmount(active, l.total)}</td>
                  </tr>
                ))}
                <tr className="bg-surface-2/50"><td className="px-4 py-2.5 text-xs font-bold">Total</td>{BUCKETS.map((b) => <td key={b} className="px-3 py-2.5 text-right font-mono text-xs font-bold">{owedAmount(active, totals[b])}</td>)}<td className="px-4 py-2.5 text-right font-mono text-xs font-bold">{owedAmount(active, totals.total)}</td></tr>
              </tbody>
            </table>
          </Card>
          <Card className="overflow-x-auto p-0">
            <div className="border-b border-line px-4 py-3"><p className="text-sm font-semibold">Overdue invoices ({overdue.length})</p><p className="text-xs text-muted">Past the due date (1 day or more) and not fully paid, most days first.</p></div>
            {overdue.length === 0 ? <p className="px-4 py-6 text-center text-xs text-muted">Nothing is overdue.</p> : (
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-2.5">Invoice</th><th className="px-3 py-2.5">Customer</th><th className="px-3 py-2.5">Booking</th><th className="px-3 py-2.5">Due</th><th className="px-3 py-2.5 text-right">Days overdue</th><th className="px-3 py-2.5 text-right">Total</th><th className="px-3 py-2.5 text-right">Balance</th><th /></tr></thead>
                <tbody>
                  {overdue.map((r) => (
                    <tr key={r.invoice_id} className="border-b border-line last:border-0">
                      <td className="px-4 py-2.5 font-mono text-xs">{r.ff_shipment_id ? <Link className="text-link hover:underline" to={`/freight/${r.ff_shipment_id}?tab=invoicing`}>{r.invoice_ref}</Link> : r.invoice_ref}</td>
                      <td className="px-3 py-2.5 text-xs">{r.party_name ?? '—'}</td>
                      <td className="px-3 py-2.5 font-mono text-xs">{r.booking_ref ?? '—'}</td>
                      <td className="px-3 py-2.5 text-xs">{r.due_date ? fmtDate(r.due_date) : '—'}</td>
                      <td className={`px-3 py-2.5 text-right font-mono text-xs ${r.days_past_due > 90 ? 'font-bold text-accent-coral' : r.days_past_due > 30 ? 'font-semibold text-wa' : ''}`}>{r.days_past_due}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs">{owedAmount(active, Number(r.total))}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs font-bold text-heading">{owedAmount(active, Number(r.balance))}</td>
                      <td className="px-3 py-2.5 text-right">{mayReceipts && <Button size="sm" variant="secondary" onClick={() => setDlg({ id: r.invoice_id, ref: r.invoice_ref, currency: r.currency, total: Number(r.total), party: r.party_name })}>Receipts</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
      {dlg && <ReceiptsDialog invoice={dlg} onClose={() => setDlg(null)} onChanged={() => void load()} />}
    </div>
  )
}
