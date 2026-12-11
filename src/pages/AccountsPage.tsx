import { Pager, usePaging } from '../components/list/Pager'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Wallet, FileText, Receipt, Landmark, Plug, RefreshCw, Search } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { StatKpi } from '../components/ui/StatKpi'
import { CsvButton } from '../components/ui/CsvButton'
import { Badge } from '../components/ui/Badge'
import { Pill, type PillTone } from '../components/ui/Pill'
import { FilterChips } from '../components/ui/FilterChips'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useDataStore } from '../store/useDataStore'
import { INVOICE_TONE as STATUS_TONE } from '../lib/statusTone'
import { fmtDate } from '../lib/dates'
import { money } from '../lib/invoiceCalc'
import { useFfKind } from '../lib/company'
import { useAccess } from '../lib/access'
import * as kpi from '../lib/kpi'
import { Loading } from '../components/ui/Loading'
import { ReceiptsDialog, type ReceiptInvoice } from '../components/invoicing/ReceiptsDialog'
import { ZohoBankMatching } from '../components/invoicing/ZohoBankMatching'
import { FxRatesPage } from '../components/finance/FxRatesPage'
import { ZohoSyncPage } from '../components/finance/ZohoSyncPage'
import { InvoiceCounts } from '../components/finance/InvoiceCounts'
import { Tabs } from '../components/ui/Tabs'
import { useSearchParams } from 'react-router-dom'

/**
 * Accounts (called Invoicing at RKS).
 *
 * One list of every invoice raised from a booking or shipment: Proformas, Tax Invoices, Credit and Debit Notes and
 * purchase invoices, with filters. The books themselves are Zoho's (the ERP raises, Zoho keeps), so there are no
 * receipts, ledger or GST screens here; the only Zoho thing shown is each invoice's status in Zoho, read-only.
 * The number opens the booking or shipment the invoice belongs to.
 */

type InvoiceRow = {
  id: string
  invoice_no: string | null
  erp_ref: string | null
  type: 'AR' | 'AP'
  doc_kind: string
  status: string
  invoice_date: string
  party_name: string | null
  currency: string
  grand_total: number | null
  total_inr: number
  tax_treatment: string
  zoho_invoice_id: string | null
  zoho_status: string | null
  booking_id: string | null
  ff_shipment_id: string | null
  is_test: boolean
  due_date?: string | null
  locked_at?: string | null
}

/** Sum of grand totals in each invoice's own currency. Two currencies are never added together. */
const byCurrency = (rows: { currency: string; grand_total: number | null }[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const r of rows) out[r.currency] = Math.round(((out[r.currency] ?? 0) + Number(r.grand_total ?? 0)) * 100) / 100
  return out
}

function RecycleList({ onRestored }: { onRestored: () => void }) {
  const [rows, setRows] = useState<{ id: string; number: string; doc_kind: string; party_name: string | null; currency: string; grand_total: number | null; deleted_at: string; delete_reason: string | null }[] | null>(null)
  const [msg, setMsg] = useState('')
  const reload = useCallback(async () => { const { data } = await supabase.rpc('list_deleted_invoices'); setRows((data as never) ?? []) }, [])
  useEffect(() => { void reload() }, [reload])
  const restore = async (id: string) => {
    const { error } = await supabase.rpc('restore_invoice', { p_id: id })
    setMsg(error ? error.message : 'Restored.')
    await reload()
    if (!error) onRestored()
  }
  return (
    <div className="border-b border-line bg-surface-2/40 px-4 py-3">
      <p className="text-xs font-semibold text-heading">Deleted invoices stay here for 30 days, then they are gone for good.</p>
      {rows === null ? <p className="mt-2 text-xs text-muted">Loading...</p> : rows.length === 0 ? <p className="mt-2 text-xs text-muted">Nothing has been deleted in the last 30 days.</p> : (
        <ul className="mt-2 space-y-1.5 text-xs">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3">
              <span className="font-mono font-semibold text-heading">{r.number}</span><span>{r.doc_kind}</span><span>{r.party_name ?? '—'}</span>
              <span>{r.currency} {money(Number(r.grand_total ?? 0))}</span><span className="text-muted">deleted {fmtDate(r.deleted_at)}: {r.delete_reason}</span>
              <Button size="sm" variant="secondary" onClick={() => void restore(r.id)}>Restore</Button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="mt-1 text-xs text-muted">{msg}</p>}
    </div>
  )
}


const TREATMENT_LABEL: Record<string, string> = {
  IGST: 'IGST',
  CGST_SGST: 'CGST + SGST',
  ZERO_RATED_LUT: 'Zero-rated (LUT)',
  EXEMPT: 'Exempt',
  NON_GST: 'Non-GST',
}

const KIND_FILTERS = ['All', 'Proforma', 'Tax Invoice', 'Credit Note', 'Debit Note', 'Purchase'] as const
const ZOHO_FILTERS = ['All', 'Not in Zoho', 'Draft', 'Sent', 'Paid'] as const

const kindOf = (r: InvoiceRow) => (r.type === 'AP' ? 'Purchase' : r.doc_kind)
const zohoWord = (r: InvoiceRow) => (!r.zoho_invoice_id ? 'Not in Zoho' : r.zoho_status || 'Draft')

const TYPE_CHIPS = ['All', 'Sales', 'Purchase', 'Debit Note', 'Credit Note'] as const
const typeOf = (r: InvoiceRow): 'Sales' | 'Purchase' | 'Debit Note' | 'Credit Note' =>
  r.type === 'AP' ? 'Purchase' : r.doc_kind === 'Debit Note' ? 'Debit Note' : r.doc_kind === 'Credit Note' ? 'Credit Note' : 'Sales'
const TYPE_TONE: Record<string, PillTone> = { Sales: 'ok', Purchase: 'in', 'Debit Note': 'wa', 'Credit Note': 'er' }

const selectCls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'

export function AccountsPage() {
  const [rows, setRows] = useState<InvoiceRow[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [typeChip, setTypeChip] = useState<(typeof TYPE_CHIPS)[number]>('All')
  const [kind, setKind] = useState<(typeof KIND_FILTERS)[number]>('All')
  const [status, setStatus] = useState('All')
  const [zoho, setZoho] = useState<(typeof ZOHO_FILTERS)[number]>('All')
  const [showTest, setShowTest] = useState(false)
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAs ?? user?.role) === 'admin'
  const access = useAccess()
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const company = companies.find((c) => c.id === activeCompanyId)
  const companyKind = useFfKind()
  const [recycle, setRecycle] = useState(false)
  // Redesign screen 17 (RKS): Invoices, Exchange rates, Zoho sync, Deleted.
  const [sp, setSp] = useSearchParams()
  const hubTab = companyKind === 'rks' ? (sp.get('tab') ?? 'invoices') : 'invoices'
  const setHubTab = (t: string) => setSp(t === 'invoices' ? {} : { tab: t }, { replace: true })
  const [deletedCount, setDeletedCount] = useState<number | null>(null) // G6: shown on the button
  useEffect(() => { if (companyKind === 'rks') void Promise.resolve(supabase.rpc('list_deleted_invoices')).then(({ data }) => setDeletedCount(Array.isArray(data) ? data.length : null)) }, [companyKind, recycle])
  // RKS: what is still owed on each Tax Invoice after receipts and TDS (E1.5)
  const [bal, setBal] = useState<Map<string, number>>(new Map())
  const [receiptFor, setReceiptFor] = useState<ReceiptInvoice | null>(null)
  const numberShown = (r: InvoiceRow) => (r.erp_ref ?? r.invoice_no ?? '')
  const bookings = useDataStore((s) => s.bookings)
  const ffShipments = useDataStore((s) => s.ffShipments)
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)

  const load = useCallback(async () => {
    setLoading(true)
    let query = supabase
      .from('invoices')
      .select(
        'id, invoice_no, erp_ref, type, doc_kind, status, invoice_date, party_name, currency, grand_total, total_inr, tax_treatment, zoho_invoice_id, zoho_status, booking_id, ff_shipment_id, is_test, due_date, locked_at',
      )
      .order('invoice_date', { ascending: false })
      .limit(500)
    if (activeCompanyId) query = query.eq('tenant_id', activeCompanyId)
    const { data } = await query
    const list = (data as InvoiceRow[]) ?? []
    setRows(list)
    if (companyKind === 'rks') {
      // BUG-2: issued Debit Notes take receipts too
      const ids = list.filter((r) => r.type === 'AR' && (r.doc_kind === 'Tax Invoice' || (r.doc_kind === 'Debit Note' && !['Draft', 'Cancelled', 'Void'].includes(String(r.status ?? ''))))).map((r) => r.id)
      if (ids.length) {
        const { data: b } = await supabase.rpc('invoice_balances', { p_ids: ids })
        setBal(new Map(((b as { invoice_id: string; balance: number }[]) ?? []).map((x) => [x.invoice_id, Number(x.balance)])))
      } else setBal(new Map())
    }
    setLoading(false)
  }, [activeCompanyId, companyKind])

  useEffect(() => {
    void load()
    void fetchBookings()
    void fetchFfShipments()
  }, [load, fetchBookings, fetchFfShipments])

  // The booking or shipment an invoice was raised from, and the link that opens it on its Invoicing tab.
  const sourceOf = useCallback(
    (r: InvoiceRow): { ref: string; path: string } | null => {
      if (r.booking_id) {
        const b = bookings.find((x) => x.dbId === r.booking_id)
        if (b) return { ref: b.bookingRef, path: `/nvocc/${b.id}` }
      }
      if (r.ff_shipment_id) {
        const f = ffShipments.find((x) => x.dbId === r.ff_shipment_id || x.id === r.ff_shipment_id)
        if (f) return { ref: f.ref, path: `/freight/${f.id}?tab=invoicing` }
      }
      return null
    },
    [bookings, ffShipments],
  )

  // Test rows are hidden unless an Admin asks to see them; nothing below (list, cards, export) counts them otherwise.
  const live = useMemo(() => rows.filter((r) => showTest || !r.is_test), [rows, showTest])
  const hiddenTest = rows.length - rows.filter((r) => !r.is_test).length
  const statuses = useMemo(() => ['All', ...Array.from(new Set(live.map((r) => r.status))).sort()], [live])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return live.filter((r) => {
      if (typeChip !== 'All' && typeOf(r) !== typeChip) return false
      if (kind !== 'All' && kindOf(r) !== kind) return false
      if (status !== 'All' && r.status !== status) return false
      if (zoho !== 'All' && zohoWord(r) !== zoho) return false
      if (!needle) return true
      const src = sourceOf(r)
      return [r.invoice_no, r.erp_ref, r.party_name, src?.ref].some((v) => (v ?? '').toLowerCase().includes(needle))
    })
  }, [live, q, typeChip, kind, status, zoho, sourceOf])

  const paging = usePaging(shown, 'invoicing')
  // P3: Kind and Tax sit behind the Columns picker so the list fits one screen
  const COLS = [{ key: 'booking', label: 'Booking / shipment' }, { key: 'date', label: 'Date' }, { key: 'party', label: 'Party' }, { key: 'kind', label: 'Kind' }, { key: 'tax', label: 'Tax' }, { key: 'total', label: 'Total' }, { key: 'status', label: 'Status' }, ...(companyKind === 'rks' ? [{ key: 'balance', label: 'Balance' }] : []), { key: 'zoho', label: 'Zoho' }]
  const [visible, setVisible] = useSavedColumns('invoicing', COLS.map((c) => c.key), COLS.map((c) => c.key).filter((k) => k !== 'kind' && k !== 'tax'))
  const show = (k: string) => visible.includes(k)
  const sales = useMemo(() => live.filter((r) => r.type === 'AR'), [live])
  const kpis = useMemo(
    () => ({
      invoices: sales.length,
      billed: kpi.sumInr(sales.filter((r) => r.status !== 'Cancelled' && r.status !== 'Void')),
      outstanding: kpi.sumInr(kpi.openSalesInvoices(sales)),
      unsynced: kpi.notInZoho(live).length,
      // RKS (D4.1): totals per currency, Tax Invoices only; a proforma is not billed yet
      billedBy: byCurrency(sales.filter((r) => r.doc_kind === 'Tax Invoice' && r.status !== 'Cancelled' && r.status !== 'Void')),
      outstandingBy: byCurrency(kpi.openSalesInvoices(sales).filter((r) => r.doc_kind === 'Tax Invoice').map((r) => ({ currency: r.currency, grand_total: bal.has(r.id) ? bal.get(r.id) as number : r.grand_total }))),
    }),
    [sales, live, bal],
  )

  const csv = shown.map((r) => ({
    Number: numberShown(r),
    Booking: sourceOf(r)?.ref ?? '',
    Date: fmtDate(r.invoice_date),
    Party: r.party_name ?? '',
    Kind: kindOf(r),
    Tax: TREATMENT_LABEL[r.tax_treatment] ?? r.tax_treatment,
    Currency: r.currency,
    Total: r.grand_total ?? '',
    'Total (INR)': r.total_inr,
    Status: r.status,
    Zoho: zohoWord(r),
  }))

  const title = companyKind === 'rks' ? 'Invoicing' : 'Accounts'
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Wallet size={20} className="text-primary" />
            <h1 className="text-2xl font-bold">{title}</h1>
          </div>
          <p className="mt-1 text-sm text-muted">
            Every invoice raised from a booking or shipment{company ? ` for ${company.name}` : ''}. Books are separate per
            company. The accounts themselves are kept in Zoho; the ERP only raises the documents and reads their status.
          </p>
        </div>
        {companyKind === 'rks' && access.can('acc.ageing.view') && <Link to="/accounts/ageing" className="rounded-btn border border-line px-3 py-1.5 text-xs font-medium text-heading hover:bg-surface-2">Receipts and ageing →</Link>}
        {companyKind === 'rks' && access.can('acc.payables.view') && <Link to="/payables" className="rounded-btn border border-line px-3 py-1.5 text-xs font-medium text-heading hover:bg-surface-2">Payables →</Link>}
        <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> {loading ? 'Loading…' : 'Refresh'}
        </Button>
      </div>

      {companyKind === 'rks' && (
        <>
          <InvoiceCounts invoices={live} ffShipments={ffShipments} />
          <Tabs
            tabs={[
              { key: 'invoices', label: 'Invoices' },
              { key: 'fx', label: 'Exchange rates' },
              ...(isAdmin || access.can('acc.zoho.use') ? [{ key: 'zoho', label: 'Zoho sync' }] : []),
              ...(isAdmin || access.can('acc.invoice.restore.use') ? [{ key: 'deleted', label: `Deleted${deletedCount ? ` ${deletedCount}` : ''}` }] : []),
            ]}
            active={hubTab}
            onChange={setHubTab}
          />
          {hubTab === 'fx' && <FxRatesPage />}
          {hubTab === 'zoho' && <ZohoSyncPage />}
          {hubTab === 'deleted' && <Card className="overflow-hidden"><RecycleList onRestored={() => void load()} /></Card>}
        </>
      )}
      {companyKind !== 'rks' && (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatKpi label="Sales invoices" value={kpis.invoices} icon={<FileText size={17} />} tint="#ECFDF5" color="#10B981" />
        {(
          <>
            <StatKpi label="Billed (INR)" value={money(kpis.billed)} icon={<Landmark size={17} />} tint="#EEF2FF" color="#6366F1" />
            <StatKpi label="Outstanding (INR)" value={money(kpis.outstanding)} icon={<Receipt size={17} />} tint="#FEF3C7" color="#B45309" />
          </>
        )}
        <StatKpi label="Not yet in Zoho" value={kpis.unsynced} icon={<Plug size={17} />} tint="#F5F3FF" color="#8B5CF6" />
      </div>
      )}

      {hubTab === 'invoices' && <>
      <FilterChips options={TYPE_CHIPS} value={typeChip} onChange={setTypeChip} />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <label className="relative min-w-[14rem] flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search number, party or booking"
              className="w-full rounded-input border border-line bg-surface py-1.5 pl-8 pr-3 text-xs text-heading focus:border-primary focus:outline-none"
            />
          </label>
          <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={selectCls}>
            {KIND_FILTERS.map((k) => <option key={k} value={k}>{k === 'All' ? 'All kinds' : k}</option>)}
          </select>
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
            {statuses.map((s) => <option key={s} value={s}>{s === 'All' ? 'All statuses' : s}</option>)}
          </select>
          <select aria-label="Zoho status" value={zoho} onChange={(e) => setZoho(e.target.value as typeof zoho)} className={selectCls}>
            {ZOHO_FILTERS.map((z) => <option key={z} value={z}>{z === 'All' ? 'Any Zoho status' : `Zoho: ${z}`}</option>)}
          </select>
          {isAdmin && hiddenTest + (showTest ? rows.filter((r) => r.is_test).length : 0) > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="accent-acc" />
              Show test records
            </label>
          )}
          <ColumnChooser columns={COLS} visible={visible} onChange={setVisible} />
          {(companyKind !== 'rks' || access.can('acc.export.use')) && <CsvButton filename="invoices" rows={csv} />}
          {companyKind === 'rks' && access.can('acc.invoice.restore.use') && <Button variant="ghost" size="sm" onClick={() => setRecycle((v) => !v)}>{recycle ? 'Hide deleted' : `Deleted invoices (30 days)${deletedCount !== null ? `: ${deletedCount}` : ''}`}</Button>}
        </div>
        {recycle && <RecycleList onRestored={() => void load()} />}

        {loading ? (
          <Loading />
        ) : shown.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm text-heading">{live.length === 0 ? 'No invoices yet.' : 'No invoice matches these filters.'}</p>
            {live.length === 0 && (
              <p className="mx-auto mt-1 max-w-lg text-xs text-muted">
                An invoice is raised from a booking or shipment, on its Invoicing tab, so it carries the booking, the party and the charge lines with it.
              </p>
            )}
          </div>
        ) : (
          <>
          <ul className="divide-y divide-line md:hidden">
            {paging.pageRows.map((r) => { const src = sourceOf(r); return (
              <li key={r.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[13px] font-semibold text-ink">{numberShown(r) || '—'}</span>
                  <Pill tone={TYPE_TONE[typeOf(r)]}>{typeOf(r)}</Pill>
                </div>
                <p className="mt-1 truncate text-sm text-ink">{r.party_name ?? '—'}</p>
                <div className="mt-1 flex items-center justify-between text-xs text-mut">
                  <span>{fmtDate(r.invoice_date)}{src ? <> · <Link to={src.path} className="text-acc">{src.ref}</Link></> : null}</span>
                  <span className="font-mono tabular-nums text-ink">{r.currency} {money(Number(r.grand_total ?? r.total_inr))}</span>
                </div>
                <div className="mt-1.5"><Badge tone={STATUS_TONE[r.status] ?? 'neutral'} label={r.status} /></div>
              </li>) })}
          </ul>
          <div className="sd-fit-list max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Number</th>
                  {show('booking') && <th className="px-3 py-3 font-medium">Booking / shipment</th>}
                  {show('date') && <th className="px-3 py-3 font-medium">Date</th>}
                  {show('party') && <th className="px-3 py-3 font-medium">Party</th>}
                  {show('kind') && <th className="px-3 py-3 font-medium">Kind</th>}
                  {show('tax') && <th className="px-3 py-3 font-medium">Tax</th>}
                  {show('total') && <th className="px-3 py-3 text-right font-medium">Total</th>}
                  {show('status') && <th className="px-3 py-3 font-medium">Status</th>}
                  {companyKind === 'rks' && show('balance') && <th className="px-3 py-3 text-right font-medium">Balance</th>}
                  {show('zoho') && <th className="px-5 py-3 font-medium">Zoho</th>}
                </tr>
              </thead>
              <tbody>
                {paging.pageRows.map((r) => {
                  const src = sourceOf(r)
                  const num = numberShown(r) || '—'
                  return (
                    <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                      <td className="px-5 py-3 font-mono text-xs font-medium">
                        {src ? <Link to={src.path} className="text-link hover:underline">{num}</Link> : <span className="text-heading">{num}</span>}
                        <Pill tone={TYPE_TONE[typeOf(r)]} className="ml-2 align-middle">{typeOf(r)}</Pill>
                        {r.is_test && <span className="ml-2 rounded-badge bg-surface-2 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-muted">test</span>}
                      </td>
                      {show('booking') && <td className="px-3 py-3 font-mono text-xs">
                        {src ? <Link to={src.path} className="text-link hover:underline">{src.ref}</Link> : <span className="text-muted">—</span>}
                      </td>}
                      {show('date') && <td className="px-3 py-3 text-xs text-body">{fmtDate(r.invoice_date)}</td>}
                      {show('party') && <td className="px-3 py-3 text-xs text-body">{r.party_name ?? '—'}</td>}
                      {show('kind') && <td className="px-3 py-3 text-xs text-body">{kindOf(r)}</td>}
                      {show('tax') && <td className="px-3 py-3 text-xs text-body">{TREATMENT_LABEL[r.tax_treatment] ?? r.tax_treatment}</td>}
                      {show('total') && <td className="px-3 py-3 text-right font-mono text-xs text-heading">
                        {r.currency} {money(Number(r.grand_total ?? r.total_inr))}
                      </td>}
                      {show('status') && <td className="px-3 py-3"><Badge tone={STATUS_TONE[r.status] ?? 'neutral'} label={r.status} /></td>}
                      {companyKind === 'rks' && show('balance') && (
                        <td className="px-3 py-3 text-right text-xs">
                          {bal.has(r.id) ? (
                            <button className="font-mono text-link hover:underline" title="Receipts on this invoice" onClick={() => setReceiptFor({ id: r.id, ref: numberShown(r) || r.id, currency: r.currency, total: Number(r.grand_total ?? r.total_inr), party: r.party_name })}>{r.currency} {money(bal.get(r.id) as number)}</button>
                          ) : <span className="text-muted">—</span>}
                        </td>
                      )}
                      {show('zoho') && <td className="px-5 py-3 text-xs">
                        {r.zoho_invoice_id ? <Badge tone={STATUS_TONE[r.zoho_status ?? ''] ?? 'info'} label={zohoWord(r)} /> : <span className="text-muted">Not in Zoho</span>}
                      </td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pager p={paging} />
          </>
        )}
      </Card>
      {companyKind === 'rks' && access.can('acc.zoho.use') && <ZohoBankMatching />}
      </>}
      {receiptFor && <ReceiptsDialog invoice={receiptFor} onClose={() => setReceiptFor(null)} onChanged={() => void load()} />}
    </div>
  )
}
