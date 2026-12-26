import { RowOpen } from '../ui/RowOpen'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Download, Monitor } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Tabs } from '../ui/Tabs'
import { Loading } from '../ui/Loading'
import { ColumnChooser } from '../list/ColumnChooser'
import { useSavedColumns } from '../list/useSavedColumns'
import {
  EXPORT_COLS, IMPORT_COLS, BOTH_COLS, cellText, loadDsr, loadDsrBoth, prepareExport, prepareImport, tally, visibleCols,
  type DsrCol, type DsrRow,
} from '../../lib/dsrData'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { DsrArrivalSheets } from './DsrArrivalSheets'
import { ScreenView } from './ScreenView'
import { useAccess } from '../../lib/access'
import { useBackState } from '../../lib/backState'

const sel = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
const str = (v: unknown) => (v == null ? '' : String(v))
const uniq = (rows: DsrRow[], key: string) => Array.from(new Set(rows.map((r) => str(r[key])).filter(Boolean))).sort()

/**
 * The DSR: bookings shown as a report. Read-only; clicking a row opens the booking. Which columns exist is decided by the server (Finance and Damage
 * charges are not sent to anyone but Admin and Finance), so the grid, the Columns list and both downloads can only ever hold what the server returned.
 */
export function DsrPage() {
  const access = useAccess()
  type Tab = 'import' | 'export' | 'both' | 'sheets'
  const all = [{ key: 'import', label: 'Import DSR', need: ['dsr.import.view'] }, { key: 'export', label: 'Export DSR', need: ['dsr.export.view'] }, { key: 'both', label: 'Import + Export', need: ['dsr.import.view', 'dsr.export.view'] }, { key: 'sheets', label: 'Customer sheet', need: ['dsr.sheets.view'] }]
  const shown = all.filter((t) => t.need.every((k) => access.can(k)))
  const [picked, setTab] = useBackState<Tab>('dsr.tab', 'import')
  const tab = shown.some((t) => t.key === picked) ? picked : ((shown[0]?.key ?? 'import') as Tab)
  return (
    <div className="space-y-4">
      <Tabs
        tabs={shown.map((t) => ({ key: t.key, label: t.label }))}
        active={tab}
        onChange={(k) => setTab(k as Tab)}
      />
      {shown.length === 0 && access.loaded && <p className="text-sm text-muted">You do not have access to the DSR. Ask an Admin to tick it.</p>}
      {tab === 'import' && shown.some((t) => t.key === 'import') && <DsrGrid kind="import" />}
      {tab === 'export' && shown.some((t) => t.key === 'export') && <DsrGrid kind="export" />}
      {tab === 'both' && shown.some((t) => t.key === 'both') && <DsrGrid kind="both" />}
      {tab === 'sheets' && shown.some((t) => t.key === 'sheets') && <DsrArrivalSheets />}
    </div>
  )
}

function DsrGrid({ kind }: { kind: 'import' | 'export' | 'both' }) {
  const access = useAccess()
  const navigate = useNavigate()
  const [raw, setRaw] = useState<DsrRow[] | null>(null)
  const [err, setErr] = useState('')
  // Customer and POL live in the page address, so they stay when you switch between Import, Export and Both (and the Arrival sheets tab uses the same two).
  const [params, setParams] = useSearchParams()
  const customer = params.get('customer') ?? ''
  const polPick = params.get('pol') ?? ''
  const sortBy = params.get('dsort') ?? ''
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  const setCustomer = (v: string) => setParam('customer', v)
  const [sector, setSector] = useBackState(`dsr.${kind}.sector`, '')
  const [line, setLine] = useBackState(`dsr.${kind}.line`, '')
  const [agent, setAgent] = useBackState(`dsr.${kind}.agent`, '')
  const [pod, setPod] = useBackState(`dsr.${kind}.pod`, '')
  const [stage, setStage] = useBackState(`dsr.${kind}.stage`, '')
  const [q, setQ] = useBackState(`dsr.${kind}.q`, '')
  const [msg, setMsg] = useState('')
  const [screen, setScreen] = useBackState(`dsr.${kind}.screen`, false)

  useEffect(() => {
    let live = true
    setRaw(null); setErr('')
    void (kind === 'both' ? loadDsrBoth() : loadDsr(kind)).then((r) => { if (live) setRaw(r) }).catch((e: Error) => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [kind])

  const baseCols = kind === 'import' ? IMPORT_COLS : kind === 'export' ? EXPORT_COLS : BOTH_COLS
  const cols = useMemo(() => visibleCols(baseCols, raw ?? []), [baseCols, raw])
  const allKeys = useMemo(() => cols.map((c) => c.key), [cols])
  const [chosen, setChosen] = useSavedColumns(kind === 'import' ? 'rks-dsr-import-v2' : `rks-dsr-${kind}`, allKeys, allKeys) // import-v2: HBL and MBL became two columns, so the old saved choice is dropped
  const shownCols: DsrCol[] = cols.filter((c) => chosen.includes(c.key))

  const bookings = useMemo(() => (raw ? (kind === 'import' ? prepareImport(raw) : raw) : []), [raw, kind])
  const polOf = (r: DsrRow) => str(r.pol)
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return bookings.filter((r) =>
      (!customer || r.customer === customer) && (!polPick || polOf(r) === polPick) && (!sector || r.sector === sector) && (!line || r.line === line) && (!agent || r.agent === agent)
      && (!pod || r.pod === pod) && (!stage || r.stage === stage)
      && (!needle || Object.values(r).some((v) => typeof v === 'string' && v.toLowerCase().includes(needle))
        || (Array.isArray(r.container_nos) && (r.container_nos as string[]).some((c) => c.toLowerCase().includes(needle)))))
  }, [bookings, customer, polPick, sector, line, agent, pod, stage, q])
  // Sort by booking number (the ERP booking ref, numbers compared as numbers), or by customer or POL.
  const sorted = useMemo(() => {
    if (!sortBy) return filtered
    const nat = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    const out = [...filtered]
    if (sortBy === 'ref_asc') out.sort((a, b) => nat(a.ref, b.ref))
    else if (sortBy === 'ref_desc') out.sort((a, b) => nat(b.ref, a.ref))
    else if (sortBy === 'customer') out.sort((a, b) => nat(str(a.customer), str(b.customer)) || nat(a.ref, b.ref))
    else if (sortBy === 'pol') out.sort((a, b) => nat(polOf(a), polOf(b)) || nat(a.ref, b.ref))
    return out
  }, [filtered, sortBy])
  const rows = useMemo(() => (kind === 'export' ? prepareExport(sorted) : sorted), [sorted, kind])
  const visibleContainers = filtered.reduce((n, r) => n + (Number(r.containers) || 0), 0)

  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const brandLogo = useCompanyBrand().logoUrl
  const spec = (): SheetSpec => ({
    title: kind === 'import' ? 'Import DSR' : kind === 'export' ? 'Export DSR' : 'Import + Export DSR',
    ...sheetBrand(companyName, brandLogo),
    heading: [`${kind === 'import' ? 'Import' : kind === 'export' ? 'Export' : 'Import + Export'} DSR`, `Date: ${fmtDate(new Date())}`],
    subtitle: [`Filter: ${[customer && `customer ${customer}`, polPick && `POL ${polPick}`, sector && `sector ${sector}`, line && `line ${line}`, pod && `POD ${pod}`, stage && `stage ${stage}`, q.trim() && `search "${q.trim()}"`].filter(Boolean).join(', ') || 'none (all open bookings)'} · ${rows.length} booking${rows.length === 1 ? '' : 's'}, ${visibleContainers} containers`],
    cols: shownCols.map((c) => ({ label: c.label, group: c.group })),
    rows: rows.map((r, i) => shownCols.map((c) => (c.key === 'sr' ? String(i + 1) : cellText(c, r)))),
    theme: { head: '1F3A5F', band: '1F3A5F' },   // same navy as the arrival sheet
  })
  const withSr = (s: SheetSpec): SheetSpec => ({ ...s, cols: [{ label: 'Sr', group: '' }, ...s.cols], rows: s.rows.map((r, i) => [String(i + 1), ...r]) })
  const run = async (fn: typeof downloadXlsx, ext: string) => {
    setMsg('')
    const m = await fn(withSr(spec()), `${kind}-dsr-${new Date().toISOString().slice(0, 10)}.${ext}`)
    if (m) setMsg(m)
  }

  if (err) return <p className="rounded-btn bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>
  if (!raw) return <Loading />

  const groups: { g: string; span: number }[] = []
  for (const c of shownCols) { const l = groups[groups.length - 1]; if (l && l.g === c.group) l.span++; else groups.push({ g: c.group, span: 1 }) }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="POL" className={sel} value={polPick} onChange={(e) => setParam('pol', e.target.value)}><option value="">All POLs</option>{uniq(bookings, 'pol').map((v) => <option key={v}>{v}</option>)}</select>
        <select aria-label="Sort" className={sel} value={sortBy} onChange={(e) => setParam('dsort', e.target.value)}>
          <option value="">Sort: as received</option><option value="ref_asc">Booking no. low to high</option><option value="ref_desc">Booking no. high to low</option><option value="customer">Customer A to Z</option><option value="pol">POL A to Z</option>
        </select>
        <select aria-label="Customer" className={sel} value={customer} onChange={(e) => setCustomer(e.target.value)}><option value="">All customers</option>{uniq(bookings, 'customer').map((v) => <option key={v}>{v}</option>)}</select>
        {kind === 'import' && <select aria-label="Sector" className={sel} value={sector} onChange={(e) => setSector(e.target.value)}><option value="">All sectors</option>{uniq(bookings, 'sector').map((v) => <option key={v}>{v}</option>)}</select>}
        {kind === 'import' && <select aria-label="Line" className={sel} value={line} onChange={(e) => setLine(e.target.value)}><option value="">All lines</option>{uniq(bookings, 'line').map((v) => <option key={v}>{v}</option>)}</select>}
        {kind === 'import' && <select aria-label="Agent" className={sel} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>{uniq(bookings, 'agent').map((v) => <option key={v}>{v}</option>)}</select>}
        {kind === 'export' && <select aria-label="POD" className={sel} value={pod} onChange={(e) => setPod(e.target.value)}><option value="">All PODs</option>{uniq(bookings, 'pod').map((v) => <option key={v}>{v}</option>)}</select>}
        <select aria-label="Stage" className={sel} value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">All stages</option>
          {(kind === 'import' ? ['Open', 'Arrived', 'Closed'] : kind === 'export' ? ['Open', 'Sailed', 'Closed'] : ['Open', 'Arrived', 'Sailed', 'Closed']).map((v) => <option key={v}>{v}</option>)}
        </select>
        <input aria-label="Search" placeholder="Search" className={`${sel} w-44`} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="secondary" disabled={rows.length === 0} onClick={() => setScreen(true)} title="A clean page with no menus: fits the screen, with these filters and this sort"><Monitor size={13} /> Page for screenshot</Button>
          <ColumnChooser columns={cols.map((c) => ({ key: c.key, label: c.label }))} visible={chosen} onChange={setChosen} />
          {access.can('dsr.download_xlsx.use') && <Button size="sm" variant="secondary" disabled={rows.length === 0} onClick={() => void run(downloadXlsx, 'xlsx')}><Download size={13} /> Download Excel</Button>}
          {access.can('dsr.download_pdf.use') && <Button size="sm" variant="secondary" disabled={rows.length === 0} onClick={() => void run(downloadPdf, 'pdf')}><Download size={13} /> Download PDF</Button>}
        </div>
      </div>
      {msg && <p className="text-xs text-red-600">{msg}</p>}
      {screen && <ScreenView spec={withSr(spec())} onClose={() => setScreen(false)} />}

      <p className="text-sm text-heading" data-testid="dsr-visible">
        {kind === 'import'
          ? <>Visible containers: <b>{visibleContainers}</b> <span className="text-muted">in {filtered.length} shipment{filtered.length === 1 ? '' : 's'}</span></>
          : <>Showing <b>{filtered.length}</b> booking{filtered.length === 1 ? '' : 's'}, <b>{rows.length}</b> container row{rows.length === 1 ? '' : 's'}</>}
      </p>

      {kind === 'import' && (
        <div className="grid gap-3 md:grid-cols-3">
          {([['customer', 'By customer'], ['agent', 'By agent'], ['pol', 'By POL']] as const).map(([k, title]) => (
            <Card key={k} className="max-h-48 overflow-auto p-0">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-surface-2 text-left text-[11px] uppercase text-muted"><tr><th className="px-3 py-1.5">{title}</th><th className="px-2 text-right">Shipments</th><th className="px-3 text-right">Containers</th></tr></thead>
                <tbody>{tally(filtered, k).map((t) => <tr key={t.name} className="border-t border-line"><td className="px-3 py-1">{t.name}</td><td className="px-2 text-right font-mono">{t.shipments}</td><td className="px-3 text-right font-mono">{t.containers}</td></tr>)}</tbody>
              </table>
            </Card>
          ))}
        </div>
      )}

      <Card className="overflow-hidden p-0">
        <div className="max-h-[70vh] overflow-auto">
          <table className="min-w-full border-separate border-spacing-0 text-xs">
            <thead className="sticky top-0 z-20 bg-card">
              <tr>
                <th className="sticky left-0 z-30 bg-card" />
                {groups.map((g, i) => <th key={i} colSpan={g.span} className="border-b border-l border-line bg-accs px-2 py-1 text-center text-[11px] font-semibold text-accink">{g.g}</th>)}
              </tr>
              <tr>
                <th className="sticky left-0 z-30 min-w-[44px] border-b border-line bg-surface-2 px-2 py-2 text-left text-[11px] font-semibold uppercase text-muted">Sr</th>
                {shownCols.map((c, i) => <th key={c.key} className={`whitespace-nowrap border-b border-line bg-surface-2 px-2 py-2 text-left text-[11px] font-semibold uppercase text-muted ${i === 0 ? 'sticky left-[44px] z-30' : ''}`}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={`${r.id}-${ri}`} onClick={() => navigate(`/freight/${r.id}`)} className="cursor-pointer hover:bg-hov">
                  <td className="sticky left-0 z-10 border-b border-line bg-card px-2 py-1.5 font-mono text-muted"><RowOpen onOpen={() => navigate(`/freight/${r.id}`)} label={`Open line ${ri + 1}`}>{ri + 1}</RowOpen></td>
                  {shownCols.map((c, i) => (
                    <td key={c.key} className={`whitespace-nowrap border-b border-line px-2 py-1.5 ${c.kind === 'num' ? 'text-right font-mono' : ''} ${i === 0 ? 'sticky left-[44px] z-10 bg-card font-semibold text-ink' : ''}`}>{cellText(c, r) || <span className="text-muted">·</span>}</td>
                  ))}
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={shownCols.length + 1} className="px-4 py-8 text-center text-sm text-muted">{raw.length === 0 ? 'No bookings yet. They appear here as soon as they are entered.' : 'No bookings match these filters.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
