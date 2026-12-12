import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useOpsRole } from './role'
import { useAccess } from '../../lib/access'
import { RksBookingWizard } from '../ff/RksBookingWizard'
import { DraftBookings, type BookingDraft } from '../ff/DraftBookings'
import { Card, Chip, OpsPage, Skel, Tabs } from './ui'
import { DataTable, type Column } from '../ui/DataTable'
import {
  arrivingThisWeek, weekOf, chipOf, isLive, isMine, loadAtRisk, loadBookings, loadDocsIncomplete, loadPortCodes, loadSteps, loadTicks, notUpdated7, progressOf,
  type ChipKind, type OpsBooking, type Step, type TickMap, visibleSteps, portCode,
} from './data'
import { lateText, nextActionText, stepCount } from '../../lib/stepProgress'
import { fmtDay, isoDay, plural } from './format'
import { pushRecent } from './recent'
import { OpsDsr } from './OpsDsr'
import { DateInput } from '../ui/DateInput'

/**
 * 04 Bookings (T2). One list with views, filters, a columns chooser and a saved view per person. 15 rows a page, newest first unless the
 * person saved another sort. Test bookings never reach the list (loadBookings leaves them out). Profit is a column for an Admin only, and
 * the profit query is sent only for an Admin.
 */

type Scope = 'all' | 'mine' | 'risk' | 'hold' | 'closed'
type View = 'all' | 'arriving' | 'dsr'
type Sort = 'newest' | 'oldest' | 'eta' | 'ref'
// 48: customer, line, POL and POD are their own filters ("port" stays for views saved before, meaning POL or POD).
interface Filters { type: '' | 'Import' | 'Export'; status: '' | ChipKind; customer: string; line: string; pol: string; pod: string; port: string; agent: string; etaFrom: string; etaTo: string }
interface SavedView { view: View | Scope; filters: Filters; sort: Sort; scope?: Scope }
const SCOPES: Scope[] = ['mine', 'risk', 'hold', 'closed']

// 12 Dec (Siddharth 4 + 11): Mine, At risk, On hold and Closed are filters on All, not tabs.
const VIEWS: { id: View; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'arriving', label: 'Arriving this week' }, { id: 'dsr', label: 'DSR view' }]
const SCOPE_LABEL: Record<Scope, string> = { all: 'All open', mine: 'Mine', risk: 'At risk', hold: 'On hold', closed: 'Closed' }
const STATUS: { id: ChipKind; label: string }[] = [
  { id: 'booked', label: 'Booked' }, { id: 'transit', label: 'In transit' }, { id: 'arrived', label: 'Arrived' },
  { id: 'customs', label: 'At customs' }, { id: 'delivered', label: 'Delivered or closed' }, { id: 'hold', label: 'On hold' },
]
const EMPTY: Filters = { type: '', status: '', customer: '', line: '', pol: '', pod: '', port: '', agent: '', etaFrom: '', etaTo: '' }
const FILTER_LABEL: Record<keyof Filters, string> = { type: 'Type', status: 'Status', customer: 'Customer', line: 'Line', pol: 'POL', pod: 'POD', port: 'Port', agent: 'Agent', etaFrom: 'ETA from', etaTo: 'ETA to' }
const SCREEN = 't2-bookings'
const VIEW_NAME = '__view__'

export function OpsBookings() {
  const navigate = useNavigate()
  const user = useCurrentUser()
  const { admin: isAdmin } = useOpsRole()
  const [params, setParams] = useSearchParams()
  const [reloadKey] = useState(0)

  // New booking (screen 07 is T3's; this page only opens it)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [draft, setDraft] = useState<BookingDraft | null>(null)
  const [draftKey, setDraftKey] = useState(0)
  const [agentPrefill, setAgentPrefill] = useState<string | null>(null)
  useEffect(() => {
    const a = params.get('newAgent')
    const drop = (...ks: string[]) => setParams((p) => { const n = new URLSearchParams(p); ks.forEach((k) => n.delete(k)); return n }, { replace: true })
    if (a) { setAgentPrefill(a); setWizardOpen(true); drop('newAgent') }
    else if (params.get('new') === '1') { setWizardOpen(true); drop('new') }
  }, [params, setParams])

  // the person's saved view; staff start on Mine, an Admin on All
  const fromUrl = params.get('view') as View | Scope | 'docs' | null
  const isScope = (v: string | null | undefined): v is Scope => !!v && SCOPES.includes(v as Scope)
  const [view, setView] = useState<View>(fromUrl === 'arriving' || fromUrl === 'dsr' ? fromUrl : 'all')
  const [scope, setScope] = useState<Scope>(isScope(fromUrl) ? fromUrl : !fromUrl && !isAdmin ? 'mine' : 'all')
  const [docsOnly, setDocsOnly] = useState(fromUrl === 'docs')
  // 176/180: a Home tile that counts only the person's own bookings opens the list with mine=1, so the list shows the rows the tile counted
  const [mineOnly, setMineOnly] = useState(params.get('mine') === '1')
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [sort, setSort] = useState<Sort>('newest')
  const [savedNote, setSavedNote] = useState('')
  useEffect(() => {
    void Promise.resolve(supabase.from('saved_filters').select('config').eq('screen', SCREEN).eq('name', VIEW_NAME).maybeSingle()).then(({ data }) => {
      const v = data?.config as SavedView | undefined
      if (!v) return
      if (!fromUrl) {
        if (isScope(v.view)) { setView('all'); setScope(v.view) }
        else if (v.view) { setView(v.view as View); if (isScope(v.scope)) setScope(v.scope) }
      }
      if (v.filters) setFilters({ ...EMPTY, ...v.filters })
      if (v.sort) setSort(v.sort)
    }, () => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const saveView = async () => {
    const config: SavedView = { view, filters, sort, scope }
    const { error } = await supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config }, { onConflict: 'user_id,tenant_id,screen,name' })
    setSavedNote(error ? 'Could not save the view.' : 'View saved. It opens like this next time.')
    window.setTimeout(() => setSavedNote(''), 4000)
  }
  // the sort is saved per person as soon as it changes
  const changeSort = (s: Sort) => {
    setSort(s)
    void supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config: { view, filters, sort: s, scope } }, { onConflict: 'user_id,tenant_id,screen,name' }).then(() => undefined)
  }

  // data: bookings, steps, port codes, at-risk; profit only for an Admin
  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [steps, setSteps] = useState<Step[]>([])
  const [codes, setCodes] = useState<Map<string, string>>(new Map())
  const [risk, setRisk] = useState<Map<string, string[]>>(new Map())
  const [docs, setDocs] = useState<Set<string> | null>(null)
  const [ticks, setTicks] = useState<TickMap>(new Map())
  const [err, setErr] = useState('')
  // 59: same step list as the booking page (invoicing steps only for those who may see them), so the counts agree
  const access = useAccess()
  const seeInvoiceSteps = access.can('rb.lifecycle.invoice_steps')
  const shownSteps = useMemo(() => visibleSteps(steps, seeInvoiceSteps), [steps, seeInvoiceSteps])
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [b, s, c, r] = await Promise.all([loadBookings(), loadSteps(), loadPortCodes(), loadAtRisk()])
        // ticks for the live bookings, so "next step" is the first unticked step of each booking's own list
        const t = await loadTicks(b.filter((x) => !x.closed).map((x) => x.id))
        if (!live) return
        setSteps(s); setCodes(c); setRisk(r); setTicks(t); setRows(b)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [reloadKey])
  useEffect(() => {
    if (!docsOnly || !rows || docs) return
    void loadDocsIncomplete(rows.filter(isLive)).then(setDocs)
  }, [docsOnly, rows, docs])

  const me = { id: user?.id, name: user?.name }
  const agents = useMemo(() => [...new Set((rows ?? []).map((b) => b.agent).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows])
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const pols = useMemo(() => uniq((rows ?? []).map((b) => b.pol)), [rows])
  const pods = useMemo(() => uniq((rows ?? []).map((b) => b.pod)), [rows])
  const lines = useMemo(() => uniq((rows ?? []).map((b) => b.line)), [rows])
  const customersList = useMemo(() => { const m = new Map<string, string>(); for (const b of rows ?? []) if (b.customerKey) m.set(b.customerKey, b.customer); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])) }, [rows])

  const inView = (b: OpsBooking, v: View | Scope) => {
    switch (v) {
      case 'all': return !b.closed
      case 'mine': return isLive(b) && isMine(b, me)
      case 'arriving': return arrivingThisWeek(b)
      case 'risk': return isLive(b) && risk.has(b.id)
      case 'hold': return b.onHold && !b.closed
      case 'closed': return b.closed
      default: return true
    }
  }
  const counts = useMemo(() => {
    const m = new Map<View | Scope, number>()
    for (const v of ['all', 'arriving', 'hold', 'mine'] as const) m.set(v, (rows ?? []).filter((b) => inView(b, v)).length)
    return m
  }, [rows, risk, me.id, me.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const f = filters
    const out = (rows ?? []).filter((b) => inView(b, view === 'all' ? scope : view)
      && (!docsOnly || !docs || (docs.has(b.id) && isLive(b)))
      && (!mineOnly || isMine(b, me))
      && (!f.type || b.type === f.type)
      && (!f.status || chipOf(b).kind === f.status)
      && (!f.port || b.pol === f.port || b.pod === f.port)
      && (!f.customer || b.customerKey === f.customer)
      && (!f.line || b.line === f.line)
      && (!f.pol || b.pol === f.pol)
      && (!f.pod || b.pod === f.pod)
      && (!f.agent || b.agent === f.agent)
      && (!f.etaFrom || (isoDay(b.eta) ?? '') >= f.etaFrom)
      && (!f.etaTo || ((isoDay(b.eta) ?? '9999') <= f.etaTo)))
    const by: Record<Sort, (a: OpsBooking, b: OpsBooking) => number> = {
      newest: (a, b) => b.created.localeCompare(a.created),
      oldest: (a, b) => a.created.localeCompare(b.created),
      eta: (a, b) => (isoDay(a.eta) ?? '9999').localeCompare(isoDay(b.eta) ?? '9999'),
      ref: (a, b) => a.ref.localeCompare(b.ref),
    }
    return out.sort(by[sort])
  }, [rows, view, scope, filters, sort, risk, docsOnly, docs, mineOnly, me.id, me.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const [showFilters, setShowFilters] = useState(false)
  const nFilters = Object.values(filters).filter(Boolean).length
  const filterValue = (k: keyof Filters, v: string) => k === 'etaFrom' || k === 'etaTo' ? fmtDay(v) : k === 'customer' ? (customersList.find(([key]) => key === v)?.[1] ?? v) : k === 'status' ? (STATUS.find((x) => x.id === v)?.label ?? v) : v
  const open = (b: OpsBooking) => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) }

  const columns: Column<OpsBooking>[] = [
    { key: 'booking', header: 'Booking no. and customer', render: (b) => <>
      <span className="mono block font-medium">{b.ref}</span>
      <span className="ops-cap block" title={b.customer}>{b.customer || '—'}</span></> },
    // 12 Dec (Siddharth 1 + 15): port codes only, with the Import / Export tag as a soft pill, a muted colour each.
    { key: 'route', header: 'Route', optional: true, render: (b) => <>
      <span className="mono block" title={`${b.pol || '—'} to ${b.pod || '—'}`}>{portCode(codes, b.polId, b.pol) || b.pol || '—'} → {portCode(codes, b.podId, b.pod) || b.pod || '—'}</span>
      {b.type && <span className={`mt-0.5 inline-block rounded-full px-2 py-px text-[11px] font-medium ${b.type === 'Import' ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'bg-violet-500/10 text-violet-700 dark:text-violet-300'}`}>{b.type}</span>}</> },
    // 12 Dec (Siddharth 14): Vessel, ETD (POL) and ETA (POD) are three columns.
    { key: 'vessel', header: 'Vessel', optional: true, render: (b) => <span className="block">{b.vessel ? `${b.vessel}${b.voyage ? ` ${b.voyage}` : ''}` : '—'}</span> },
    { key: 'etd', header: 'ETD (POL)', optional: true, render: (b) => <span className="ops-cap">{fmtDay(b.etd, true)}</span> },
    { key: 'eta', header: 'ETA (POD)', optional: true, render: (b) => <span className="ops-cap">{fmtDay(b.eta, true)}</span> },
    { key: 'containers', header: 'Containers', optional: true, align: 'n', mono: true,
      render: (b) => <span title={b.containerNos.join(', ') || undefined}>{b.sizeType || b.containers || '—'}</span> },
    { key: 'status', header: 'Status', optional: true, render: (b) => { const chip = chipOf(b); return <>
      <Chip kind={chip.kind} title={b.onHold ? `On hold: ${b.holdReason || 'no reason given'}` : risk.get(b.id)?.join(', ')}>{chip.label}</Chip>
      {risk.has(b.id) && !b.closed && <span className="ops-cap ops-danger block">At risk</span>}</> } },
    { key: 'next', header: 'Next step', optional: true, render: (b) => b.closed ? <span className="ops-cap">Closed {fmtDay(b.closedAt, true)}</span>
      : (() => { const pr = progressOf(b, shownSteps, ticks); return <>
        <span className="block">{nextActionText(pr)}</span>
        {pr.of > 0 && <span className="ops-cap mono block">{stepCount(pr.at, pr.of)}</span>}
        {notUpdated7(b) && <span className="ops-cap ops-warn block">{lateText(pr.nextName)}</span>}</> })() },
  ]

  return (
    <OpsPage title="Bookings"
      sub={rows ? [plural(counts.get('all') ?? 0, 'open booking'), `${counts.get('mine') ?? 0} mine`, `${counts.get('arriving') ?? 0} arriving this week`, `${counts.get('hold') ?? 0} on hold`].join(' · ') : <Skel w={260} h={12} />}
      actions={<>
        {view !== 'dsr' && <button type="button" className="ops-btn" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters{nFilters ? ` (${nFilters})` : ''}</button>}
        {view !== 'dsr' && <button type="button" className="ops-btn" onClick={() => void saveView()} title="Opens the list with this tab, filters and sort next time">Save this view</button>}
        <button type="button" className="ops-btn ops-btn-primary" onClick={() => setWizardOpen(true)}>New booking</button>
      </>}>
      <Tabs tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, n: v.id === 'dsr' || !rows ? undefined : counts.get(v.id) }))} value={view} onChange={(v) => { setView(v); setDocsOnly(false); setMineOnly(false) }} />
      {savedNote && <p className="ops-note">{savedNote}</p>}
      {view === 'arriving' && <p className="ops-cap" data-testid="arriving-rule">Imports not yet arrived whose POD ETA is this week, {fmtDay(weekOf().from)} to {fmtDay(weekOf().to)}.</p>}
      {err && <p className="ops-err">{err}</p>}

      {view === 'dsr' ? <OpsDsr /> : <>
        {(docsOnly || mineOnly) && (
          <p className="ops-note flex items-center gap-2">
            {docsOnly ? `Showing ${mineOnly ? 'your ' : ''}bookings whose document checklist is incomplete` : 'Showing only your bookings'}{(!docsOnly || docs) ? ` (${list.length})` : ''}.
            <button type="button" className="ops-link ml-auto" onClick={() => { setDocsOnly(false); setMineOnly(false) }}>Show all</button></p>
        )}
        <DraftBookings reloadKey={draftKey} onOpen={(d) => { setDraft(d); setWizardOpen(true) }} />

        {showFilters && (
          <Card>
            <div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-3 xl:grid-cols-5">
              <label className="ops-cap">Import or export
                <select className="ops-input mt-1 w-full" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value as Filters['type'] })}>
                  <option value="">Both</option><option value="Import">Import</option><option value="Export">Export</option>
                </select></label>
              <label className="ops-cap">Status
                <select className="ops-input mt-1 w-full" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value as Filters['status'] })}>
                  <option value="">Any</option>{STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select></label>
              <label className="ops-cap">Customer
                <select className="ops-input mt-1 w-full" value={filters.customer} onChange={(e) => setFilters({ ...filters, customer: e.target.value })}>
                  <option value="">Any</option>{customersList.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select></label>
              <label className="ops-cap">POL
                <select className="ops-input mt-1 w-full" value={filters.pol} onChange={(e) => setFilters({ ...filters, pol: e.target.value, port: '' })}>
                  <option value="">Any</option>{pols.map((p) => <option key={p} value={p}>{p}</option>)}
                </select></label>
              <label className="ops-cap">POD
                <select className="ops-input mt-1 w-full" value={filters.pod} onChange={(e) => setFilters({ ...filters, pod: e.target.value, port: '' })}>
                  <option value="">Any</option>{pods.map((p) => <option key={p} value={p}>{p}</option>)}
                </select></label>
              <label className="ops-cap">Line
                <select className="ops-input mt-1 w-full" value={filters.line} onChange={(e) => setFilters({ ...filters, line: e.target.value })}>
                  <option value="">Any</option>{lines.map((p) => <option key={p} value={p}>{p}</option>)}
                </select></label>
              <label className="ops-cap">Agent
                <select className="ops-input mt-1 w-full" value={filters.agent} onChange={(e) => setFilters({ ...filters, agent: e.target.value })}>
                  <option value="">Any</option>{agents.map((a) => <option key={a} value={a}>{a}</option>)}
                </select></label>
              <label className="ops-cap">POD ETA from<DateInput className="mt-1 w-full" inputClassName="ops-input w-full" value={filters.etaFrom} max={filters.etaTo || undefined} onChange={(v) => setFilters({ ...filters, etaFrom: v })} /></label>
              <label className="ops-cap">POD ETA to<DateInput className="mt-1 w-full" inputClassName="ops-input w-full" value={filters.etaTo} min={filters.etaFrom || undefined} onChange={(v) => setFilters({ ...filters, etaTo: v })} /></label>
            </div>
          </Card>
        )}
        {nFilters > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="active-filters">
            {(Object.keys(filters) as (keyof Filters)[]).filter((k) => filters[k]).map((k) => (
              <span key={k} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[12px] text-text">
                <span className="text-text-muted">{FILTER_LABEL[k]}:</span> {filterValue(k, filters[k])}
                <button type="button" aria-label={`Remove the ${FILTER_LABEL[k]} filter`} className="ml-0.5 text-text-muted hover:text-text" onClick={() => setFilters({ ...filters, [k]: '' })}>×</button>
              </span>
            ))}
            <button type="button" className="ops-link text-[12px]" onClick={() => setFilters(EMPTY)}>Clear all</button>
          </div>
        )}
        <Card>
          <DataTable<OpsBooking>
            screen="t2-bookings"
            columnsChooser
            loading={!rows}
            rows={list}
            rowKey={(b) => b.id}
            onRowClick={open}
            columns={columns}
            empty={{ title: 'No bookings in this view', hint: nFilters ? 'Clear the filters to see more.' : undefined }}
            toolbar={<>
              {view === 'all' && <label className="ops-cap flex items-center gap-2">Show
                <select className="ops-input" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
                  {(['all', ...SCOPES] as Scope[]).map((k) => <option key={k} value={k}>{SCOPE_LABEL[k]}</option>)}
                </select></label>}
              <label className="ops-cap flex items-center gap-2">Sort
                <select className="ops-input" value={sort} onChange={(e) => changeSort(e.target.value as Sort)}>
                  <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="eta">POD ETA, soonest first</option><option value="ref">Booking no.</option>
                </select></label>
            </>}
          />
        </Card>
      </>}

      <RksBookingWizard
        open={wizardOpen}
        initialAgentId={agentPrefill}
        draft={draft}
        onClose={() => { setWizardOpen(false); setAgentPrefill(null); setDraft(null); setDraftKey((k) => k + 1) }}
        onCreated={(id) => { setWizardOpen(false); setDraft(null); setDraftKey((k) => k + 1); navigate(`/freight/${id}`) }}
      />
    </OpsPage>
  )
}
