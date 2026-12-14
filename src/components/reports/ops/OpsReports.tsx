import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { PageHeader } from '../../ui/PageHeader'
import { useAccess } from '../../../lib/access'
import { useIsAdmin } from '../../finance/shared'
import { AdminOnlyTag } from '../../ui/AdminOnlyTag'
import { OpenExceptionsReport } from '../RksReports'
import { currentFyStart, fyLabel, loadOpsRows, type OpsData } from './opsReportData'
import { ReportBuilder } from './ReportBuilder'
import { ArrivalsReport, ByFieldReport, MonthOnMonthReport, OwnerView, StatusReport, TeamReport, VolumeReport, type Scope } from './ReadyReports'
import { GroupVolumes } from './GroupVolumes'
import { VIZ } from './Charts'
import { useCompanyKind } from '../../../lib/company'
import { NvoccReports } from '../../../pages/kinetic/reports/NvoccReports'

/**
 * RKS Reports (changes 28 and 185): operations only. Volumes, lanes, customers, agents, month on month, arrivals and sailings,
 * handling and lifecycle status, the volume side of the owner view, the group view and the master report builder.
 * There is no money on this page: gross profit, customer and agent profit, rebates, buy and sell, agent statements and pending
 * invoice amounts belong to the Finance section.
 */

type View = 'overview' | 'volume' | 'lanes' | 'customers' | 'agents' | 'mom' | 'arrivals' | 'status' | 'builder' | 'team' | 'exceptions' | 'group' | 'nvocc'

export function OpsReports() {
  const access = useAccess()
  const admin = useIsAdmin()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<OpsData | null>(null)
  const [err, setErr] = useState('')
  const [scope, setScope] = useState<Scope>({ fy: currentFyStart(), direction: '', customer: '' })
  const kineticCo = useCompanyKind() === 'kinetic' // P11: Kinetic adds its NVOCC operations reports; RKS is unchanged

  const canSee = !access.loaded || access.can('rep.bookings.view') || access.can('rep.shipments.view') || admin
  const load = useCallback(async () => {
    setErr('')
    try { setData(await loadOpsRows()) } catch (e) { setErr(e instanceof Error ? e.message : 'The bookings could not be read.') }
  }, [])
  useEffect(() => { if (canSee) void load() }, [load, canSee])

  const tabs: { key: View; label: string; admin?: boolean }[] = [
    ...(kineticCo ? [{ key: 'nvocc' as View, label: 'NVOCC' }] : []),
    { key: 'overview', label: 'Owner view' },
    { key: 'volume', label: 'Volume' },
    { key: 'lanes', label: 'Lanes' },
    { key: 'customers', label: 'Customers' },
    { key: 'agents', label: 'Agents' },
    { key: 'mom', label: 'Month on month' },
    { key: 'arrivals', label: 'Arrivals & sailings' },
    { key: 'status', label: 'Handling & lifecycle' },
    { key: 'builder', label: 'Report builder' },
    ...(access.can('rep.exceptions.view') || admin ? [{ key: 'exceptions' as View, label: 'Open exceptions' }] : []),
    ...(admin ? [{ key: 'team' as View, label: 'Team', admin: true }, { key: 'group' as View, label: 'Group view', admin: true }] : []),
  ]
  const asked = params.get('view') as View | null
  const view: View = tabs.some((t) => t.key === asked) ? asked! : 'overview'
  const go = (v: View) => { const p = new URLSearchParams(params); p.set('view', v); p.delete('tab'); setParams(p, { replace: true }) }

  const customers = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.customer).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [data])
  const fyOptions = [0, 1, 2].map((i) => currentFyStart() - i)
  const pickCustomer = (c: string) => { setScope((s) => ({ ...s, customer: c })); if (view === 'overview') go('customers') }

  if (!canSee) {
    return (
      <div className="space-y-4">
        <PageHeader title="Reports" />
        <p className="rounded-card border border-border bg-surface px-4 py-8 text-center text-[13px] text-text-muted">Reports are not open to you yet. Ask an Admin if you need them.</p>
      </div>
    )
  }

  const usesScope = view !== 'builder' && view !== 'exceptions' && view !== 'nvocc'
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
  return (
    <div className="space-y-4" data-testid="ops-reports">
      <PageHeader title="Reports" subtitle="Operations: bookings, containers and TEU. Test bookings are left out. The current month is month to date."
        actions={<button type="button" onClick={() => { setData(null); void load() }} className="inline-flex items-center gap-1 rounded-btn border border-border px-3 py-1.5 text-[12px] text-text hover:bg-surface-head"><RefreshCw size={13} />Refresh</button>} />

      <nav className="flex flex-wrap gap-1 border-b border-border pb-2" aria-label="Reports">
        {tabs.map((t, i) => (
          <button key={t.key} type="button" onClick={() => go(t.key)} aria-current={view === t.key ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium ${view === t.key ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: VIZ[i % VIZ.length] }} />{t.label}{t.admin && <AdminOnlyTag />}
          </button>
        ))}
      </nav>

      {usesScope && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Financial year" value={scope.fy} onChange={(e) => setScope((s) => ({ ...s, fy: Number(e.target.value) }))} className={sel}>
            {fyOptions.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
          </select>
          {view !== 'group' && view !== 'team' && (
            <>
              <select aria-label="Import or export" value={scope.direction} onChange={(e) => setScope((s) => ({ ...s, direction: e.target.value as Scope['direction'] }))} className={sel}>
                <option value="">Import and export</option><option value="Import">Import only</option><option value="Export">Export only</option>
              </select>
              <select aria-label="Customer" value={scope.customer} onChange={(e) => setScope((s) => ({ ...s, customer: e.target.value }))} className={`max-w-[16rem] ${sel}`}>
                <option value="">All customers</option>
                {customers.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              {(scope.direction || scope.customer) && <button type="button" onClick={() => setScope((s) => ({ ...s, direction: '', customer: '' }))} className="text-[12px] text-accent hover:underline">Clear</button>}
            </>
          )}
        </div>
      )}

      {err && <p className="rounded-card border border-border bg-surface px-4 py-3 text-[12px] text-danger">{err}</p>}
      {view === 'nvocc' && kineticCo && <NvoccReports />}
      {view === 'exceptions' && <OpenExceptionsReport />}
      {view === 'group' && admin && <GroupVolumes fy={scope.fy} />}
      {view === 'team' && admin && <TeamReport scope={scope} />}
      {!['exceptions', 'group', 'team', 'nvocc'].includes(view) && !data && !err && <p className="py-10 text-center text-[12px] text-text-muted">Reading the bookings…</p>}
      {data && (
        <>
          {view === 'overview' && <OwnerView rows={data.rows} scope={scope} onCustomer={pickCustomer} onLanes={() => go('lanes')} />}
          {view === 'volume' && <VolumeReport rows={data.rows} scope={scope} />}
          {view === 'lanes' && <ByFieldReport rows={data.rows} scope={scope} field="lane" title="Lane" color={VIZ[2]} />}
          {view === 'customers' && <ByFieldReport rows={data.rows} scope={scope} field="customer" title="Customer" color={VIZ[0]} onCustomer={pickCustomer} />}
          {view === 'agents' && <ByFieldReport rows={data.rows} scope={scope} field="agent" title="Agent" color={VIZ[6]} />}
          {view === 'mom' && <MonthOnMonthReport rows={data.rows} scope={scope} />}
          {view === 'arrivals' && <ArrivalsReport rows={data.rows} scope={scope} />}
          {view === 'status' && <StatusReport rows={data.rows} scope={scope} />}
          {view === 'builder' && <ReportBuilder rows={data.rows} />}
        </>
      )}
    </div>
  )
}
