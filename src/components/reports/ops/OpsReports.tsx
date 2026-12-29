import { useBackState } from '../../../lib/backState'
import { MnrReportsTab } from './MnrReportsTab'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { PageHeader } from '../../ui/PageHeader'
import { useAccess } from '../../../lib/access'
import { finReportKeys, reportStem, useFinanceAccess } from '../../finance/section/financeAccess'
import { useIsAdmin } from '../../finance/shared'
import { AdminOnlyTag } from '../../ui/AdminOnlyTag'
import { currentFyStart, fyLabel, fyMonths, loadOpsRows, monthShort, type OpsData } from './opsReportData'
import { ReportBuilder } from './ReportBuilder'
import { ArrivalsReport, ByFieldReport, OwnerView, StatusReport, type Scope } from './ReadyReports'
import { GroupVolumes } from './GroupVolumes'
import { VIZ } from './Charts'
import { useCompanyKind, useFfKind } from '../../../lib/company'
import { useSimpleView } from '../../../lib/simpleView'
import { NvoccReports } from '../../../pages/kinetic/reports/NvoccReports'
import { EnquiryReports } from '../../enquiries/EnquiryReports'
import { KlEnquiryReports } from '../../kinetic/KlEnquiryReports'
import { RolloverReport } from './RolloverReport'
import { TransitReport } from './TransitReport'

/**
 * RKS Reports (changes 28 and 185): operations only. Volumes, lanes, customers, agents, month on month, arrivals and sailings,
 * handling and lifecycle status, the volume side of the owner view, the group view and the master report builder.
 * There is no money on this page: gross profit, customer and agent profit, rebates, buy and sell, agent statements and pending
 * invoice amounts belong to the Finance section.
 */

/*
 * Final decisions (15 Dec): Owner view and Volume are one "Overview" tab; Month on month is a switch inside Customers, Lanes and
 * Agents; Open exceptions (the warnings bell lists them) and Team (no booking belongs to one person) are gone. Old links to those
 * tabs land on the tab that now holds them.
 */
const TAB_GROUPS = ['Volumes', 'Movements', 'Tools', 'Admin'] as const
const groupOf = (v: string): (typeof TAB_GROUPS)[number] =>
  ['nvocc', 'overview', 'lanes', 'customers', 'agents'].includes(v) ? 'Volumes'
    : ['enquiries', 'group'].includes(v) ? 'Admin'
    : v === 'builder' ? 'Tools' : 'Movements'
type View = 'overview' | 'lanes' | 'customers' | 'agents' | 'arrivals' | 'status' | 'builder' | 'group' | 'nvocc' | 'enquiries' | 'rollovers' | 'transit' | 'mnr'
const OLD_VIEW: Record<string, View> = { volume: 'overview', mom: 'customers', exceptions: 'overview', team: 'overview' }

export function OpsReports() {
  const access = useAccess()
  const admin = useIsAdmin()
  const simple = useSimpleView()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<OpsData | null>(null)
  const [err, setErr] = useState('')
  const [scope, setScope] = useBackState<Scope>('ops-reports.scope', { fy: currentFyStart(), direction: '', customer: '', agent: '', line: '', pol: '', pod: '', fromMonth: '', toMonth: '' })
  const kineticCo = useCompanyKind() === 'kinetic'
  const freightRules = useFfKind() === 'rks'

  const canSee = !access.loaded || access.can('rep.bookings.view') || access.can('rep.shipments.view') || admin
  const fin = useFinanceAccess()
  const load = useCallback(async () => {
    setErr('')
    try { setData(await loadOpsRows()) } catch (e) { setErr(e instanceof Error ? e.message : 'The bookings could not be read.') }
  }, [])
  useEffect(() => { if (canSee) void load() }, [load, canSee])

  const tabs: { key: View; label: string; admin?: boolean; group?: string }[] = [
    ...(kineticCo ? [{ key: 'nvocc' as View, label: 'NVOCC' }] : []),
    // sweep item 8: at Kinetic these tabs count freight jobs (KLF) only; NVOCC bookings have their own tab
    { key: 'overview', label: kineticCo ? 'Freight overview' : 'Overview' },
    { key: 'lanes', label: 'Lanes' },
    { key: 'customers', label: 'Customers' },
    { key: 'agents', label: 'Agents' },
    { key: 'arrivals', label: 'Arrivals & sailings' },
    { key: 'status', label: 'Handling & lifecycle' },
    // RKS change 7 (19 Dec): roll-overs by agent, line, port and reason, with days added; RKS only
    ...(!kineticCo || freightRules ? [{ key: 'rollovers' as View, label: 'Roll-overs' }] : []),
    // RKS 19 Dec: transit time per shipping line, POL ETD to POD ETA, actual dates where filled in; RKS only
    ...(!kineticCo || freightRules ? [{ key: 'transit' as View, label: 'Transit time' }] : []),
    // 20 Dec (page plan, Ameya "Build it"): MNR Pendency and Repairs reports moved here from the MNR page; RKS only
    ...(freightRules ? [{ key: 'mnr' as View, label: 'MNR' }] : []),
    { key: 'builder', label: 'Report builder' },
    // RKS change 6 (19 Dec): win rate, loss reasons, agent lag and lane strength from the enquiries; Admin only (Kinetic too since 19 Dec)
    ...(admin ? [{ key: 'enquiries' as View, label: 'Enquiries', admin: true }] : []),
    // F33 (25 Dec): Siddharth and Ameya keep the Group view; the MD view shows RKS only
    ...(admin && !simple ? [{ key: 'group' as View, label: 'Group view', admin: true }] : []),
  ]
  const rawView = params.get('view') ?? ''
  const asked = (OLD_VIEW[rawView] ?? rawView) as View
  // 18 Dec: at Kinetic the page opens on its first tab, NVOCC (it opened on Freight overview); RKS still opens on Overview
  const view: View = tabs.some((t) => t.key === asked) ? asked : kineticCo ? 'nvocc' : 'overview'
  const mom = params.get('mom') === '1' || rawView === 'mom'
  const go = (v: View, extra?: { mom?: boolean }) => { const p = new URLSearchParams(params); p.set('view', v); p.delete('tab'); if (extra?.mom) p.set('mom', '1'); else p.delete('mom'); setParams(p, { replace: true }) }
  const setMom = (on: boolean) => go(view, { mom: on })

  const optionsOf = (get: (r: OpsData['rows'][number]) => string) => [...new Set((data?.rows ?? []).map(get).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const customers = useMemo(() => optionsOf((r) => r.customer), [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const agents = useMemo(() => optionsOf((r) => r.agent), [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => optionsOf((r) => r.line), [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const pols = useMemo(() => optionsOf((r) => r.pol), [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const pods = useMemo(() => optionsOf((r) => r.pod), [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const fyOptions = [0, 1, 2].map((i) => currentFyStart() - i)
  const monthOptions = fyMonths(scope.fy)
  const anyFilter = !!(scope.direction || scope.customer || scope.agent || scope.line || scope.pol || scope.pod || scope.fromMonth || scope.toMonth)
  const toMonth = (s: Scope, m?: string): Scope => (m ? { ...s, fromMonth: m, toMonth: m } : s)
  const pickCustomer = (c: string, m?: string) => { setScope((s) => toMonth({ ...s, customer: c }, m)); if (view === 'overview') go('customers') }

  const [showFilters, setShowFilters] = useState(false)
  // Accounts holds the finance reports, not these: the same menu line opens the page that is theirs
  if (!canSee && !fin.loaded) return null
  if (!canSee && finReportKeys(true).some((k) => fin.see(reportStem(k)))) return <Navigate to="/finance/reports" replace />
  if (!canSee) {
    return (
      <div className="space-y-4">
        <PageHeader title="Reports" />
        <p className="rounded-card border border-border bg-surface px-4 py-8 text-center text-[13px] text-text-muted">Reports are not open to you yet. Ask an Admin if you need them.</p>
      </div>
    )
  }

  const usesScope = view !== 'builder' && view !== 'nvocc' && view !== 'mnr'
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
  return (
    <div className="space-y-4" data-testid="ops-reports">
      <PageHeader title="Reports" subtitle={`${kineticCo ? 'Freight jobs (KLF): bookings, containers and TEU; NVOCC bookings are on the NVOCC tab.' : 'Operations: bookings, containers and TEU.'} Test bookings are left out. The current month is month to date. Click a tile to open its bookings.`}
        actions={<button type="button" onClick={() => { setData(null); void load() }} className="inline-flex items-center gap-1 rounded-btn border border-border px-3 py-1.5 text-[12px] text-text hover:bg-surface-head"><RefreshCw size={13} />Refresh</button>} />

      {/* RKS (Ameya, 21 Dec): the tabs in four plain groups, with no coloured dots */}
      {/* F177: a phone has one list of reports and one Filters button, so the first figure is on the first screen */}
      <div className="flex items-end gap-2 md:hidden" data-testid="reports-phone">
        <label className="min-w-0 flex-1 text-[13px] text-text-muted">Report
          <select aria-label="Report" value={view} onChange={(e) => go(e.target.value as typeof view)} className="mt-0.5 block w-full rounded-input border border-border bg-surface px-3 py-2 text-text">
            {TAB_GROUPS.map((g) => ({ g, ts: tabs.filter((t) => groupOf(t.key) === g) })).filter((x) => x.ts.length).map(({ g, ts }) => <optgroup key={g} label={g}>{ts.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</optgroup>)}
          </select>
        </label>
        {usesScope && <button type="button" className="shrink-0 rounded-btn border border-border bg-surface px-4 text-[13px] font-semibold text-text" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>Filters{anyFilter ? ' (on)' : ''}</button>}
      </div>
      <nav className="flex flex-wrap items-end gap-x-5 gap-y-2 border-b border-border pb-2 max-md:hidden" aria-label="Reports">
        {TAB_GROUPS.map((g) => ({ g, ts: tabs.filter((t) => groupOf(t.key) === g) })).filter((x) => x.ts.length).map(({ g, ts }) => (
          <div key={g} className="flex flex-col gap-1">
            <span className="px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">{g}</span>
            <div className="flex flex-wrap gap-1">
              {ts.map((t) => (
                <button key={t.key} type="button" onClick={() => go(t.key)} aria-current={view === t.key ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium ${view === t.key ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`}>
                  {t.label}{t.admin && <AdminOnlyTag />}
                </button>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {usesScope && (
        <div className={`flex flex-wrap items-center gap-2 max-md:[&>select]:w-[calc(50%-4px)] max-md:[&>select]:max-w-none ${showFilters ? '' : 'max-md:hidden'}`}>
          <select aria-label="Financial year" value={scope.fy} onChange={(e) => setScope((s) => ({ ...s, fy: Number(e.target.value), fromMonth: '', toMonth: '' }))} className={sel}>
            {fyOptions.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
          </select>
          {view !== 'group' && (
            <>
              <select aria-label="From month" value={scope.fromMonth} onChange={(e) => setScope((s) => ({ ...s, fromMonth: e.target.value }))} className={sel}>
                <option value="">From April</option>
                {monthOptions.map((m) => <option key={m} value={m}>From {monthShort(m)}</option>)}
              </select>
              <select aria-label="To month" value={scope.toMonth} onChange={(e) => setScope((s) => ({ ...s, toMonth: e.target.value }))} className={sel}>
                <option value="">To this month</option>
                {monthOptions.filter((m) => !scope.fromMonth || m >= scope.fromMonth).map((m) => <option key={m} value={m}>To {monthShort(m)}</option>)}
              </select>
              <select aria-label="Import or export" value={scope.direction} onChange={(e) => setScope((s) => ({ ...s, direction: e.target.value as Scope['direction'] }))} className={sel}>
                <option value="">Import and export</option><option value="Import">Import only</option><option value="Export">Export only</option>
              </select>
              <select aria-label="Customer" value={scope.customer} onChange={(e) => setScope((s) => ({ ...s, customer: e.target.value }))} className={`max-w-[16rem] ${sel}`}>
                <option value="">All customers</option>
                {customers.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              {([['agent', 'All agents', agents], ['line', 'All lines', lines], ['pol', 'All POL', pols], ['pod', 'All POD', pods]] as const).map(([k, all, list]) => (
                <select key={k} aria-label={all.replace('All ', '')} value={scope[k] ?? ''} onChange={(e) => setScope((s) => ({ ...s, [k]: e.target.value }))} className={`max-w-[12rem] ${sel}`}>
                  <option value="">{all}</option>
                  {list.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              ))}
              {anyFilter && <button type="button" onClick={() => setScope((s) => ({ ...s, direction: '', customer: '', agent: '', line: '', pol: '', pod: '', fromMonth: '', toMonth: '' }))} className="text-[12px] text-accent hover:underline">Clear</button>}
            </>
          )}
        </div>
      )}

      {err && <p className="rounded-card border border-border bg-surface px-4 py-3 text-[12px] text-danger">{err}</p>}
      {/* RKS animation 55: switching report cross-fades the report below */}
      <div key={view} className="m-fade space-y-4">
      {view === 'nvocc' && kineticCo && <NvoccReports />}
      {view === 'group' && admin && !simple && <GroupVolumes fy={scope.fy} />}
      {view === 'mnr' && freightRules && <MnrReportsTab />}
      {!['group', 'nvocc', 'mnr'].includes(view) && !data && !err && <p className="py-10 text-center text-[12px] text-text-muted">Reading the bookings…</p>}
      {data && (
        <>
          {view === 'overview' && <OwnerView rows={data.rows} scope={scope} onCustomer={pickCustomer} onLanes={() => go('lanes')} byMonthPick={freightRules}
            onSeeAllCustomers={(m) => { setScope((s) => toMonth(s, m)); go('customers') }} />}
          {view === 'lanes' && <ByFieldReport rows={data.rows} scope={scope} field="lane" title="Lane" color={VIZ[2]} mom={mom} onMom={setMom} />}
          {view === 'customers' && <ByFieldReport rows={data.rows} scope={scope} field="customer" title="Customer" color={VIZ[0]} onCustomer={pickCustomer} mom={mom} onMom={setMom} />}
          {view === 'agents' && <ByFieldReport rows={data.rows} scope={scope} field="agent" title="Agent" color={VIZ[6]} mom={mom} onMom={setMom} />}
          {view === 'arrivals' && <ArrivalsReport rows={data.rows} scope={scope} />}
          {view === 'status' && <StatusReport rows={data.rows} scope={scope} />}
          {view === 'builder' && <ReportBuilder rows={data.rows} />}
          {view === 'enquiries' && admin && !kineticCo && <EnquiryReports rows={data.rows} scope={scope} />}
          {view === 'enquiries' && admin && kineticCo && <KlEnquiryReports rows={data.rows} scope={scope} />}
          {view === 'rollovers' && <RolloverReport rows={data.rows} scope={scope} />}
          {view === 'transit' && <TransitReport rows={data.rows} scope={scope} />}
        </>
      )}
      </div>
    </div>
  )
}
