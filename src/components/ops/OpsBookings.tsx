import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { RksBookingWizard } from '../ff/RksBookingWizard'
import { DraftBookings, type BookingDraft } from '../ff/DraftBookings'
import { Card, Chip, OpsPage, Skel, Tabs } from './ui'
import { DataTable, type Column } from '../ui/DataTable'
import {
  adminProfit, arrivingThisWeek, chipOf, isLive, isMine, loadAtRisk, loadBookings, loadDocsIncomplete, loadPortCodes, loadSteps, loadTicks, progressOf,
  type ChipKind, type OpsBooking, type Step,
} from './data'
import { fmtDay, inr, isoDay, plural } from './format'
import { pushRecent } from './recent'
import { OpsDsr } from './OpsDsr'
import { HoldBookingModal } from './HoldBookingModal'
import { CloseBookingModal } from './CloseBookingModal'
import { useAccess } from '../../lib/access'

/**
 * 04 Bookings (T2). One list with views, filters, a columns chooser and a saved view per person. 15 rows a page, newest first unless the
 * person saved another sort. Test bookings never reach the list (loadBookings leaves them out). Profit is a column for an Admin only, and
 * the profit query is sent only for an Admin.
 */

type View = 'all' | 'mine' | 'arriving' | 'risk' | 'hold' | 'closed' | 'dsr'
type Sort = 'newest' | 'oldest' | 'eta' | 'ref'
interface Filters { type: '' | 'Import' | 'Export'; status: '' | ChipKind; port: string; agent: string; etaFrom: string; etaTo: string }
interface SavedView { view: View; filters: Filters; sort: Sort }

const VIEWS: { id: View; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'mine', label: 'Mine' }, { id: 'arriving', label: 'Arriving this week' }, { id: 'risk', label: 'At risk' },
  { id: 'hold', label: 'On hold' }, { id: 'closed', label: 'Closed' }, { id: 'dsr', label: 'DSR view' },
]
const STATUS: { id: ChipKind; label: string }[] = [
  { id: 'booked', label: 'Booked' }, { id: 'transit', label: 'In transit' }, { id: 'arrived', label: 'Arrived' },
  { id: 'customs', label: 'At customs' }, { id: 'delivered', label: 'Delivered or closed' }, { id: 'hold', label: 'On hold' },
]
const EMPTY: Filters = { type: '', status: '', port: '', agent: '', etaFrom: '', etaTo: '' }
const SCREEN = 't2-bookings'
const VIEW_NAME = '__view__'

export function OpsBookings() {
  const navigate = useNavigate()
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = String(viewAs ?? user?.role ?? '') === 'admin'
  const [params, setParams] = useSearchParams()
  const access = useAccess()
  const canHold = access.can('rb.hold.use') || isAdmin
  const [holdFor, setHoldFor] = useState<OpsBooking | null>(null)
  const [closeFor, setCloseFor] = useState<OpsBooking | null>(null)
  const canClose = access.can('rb.shipment.use') || isAdmin
  const [reloadKey, setReloadKey] = useState(0)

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
  const fromUrl = params.get('view') as View | 'docs' | null
  const [view, setView] = useState<View>(fromUrl && fromUrl !== 'docs' ? fromUrl : isAdmin ? 'all' : 'mine')
  const [docsOnly, setDocsOnly] = useState(fromUrl === 'docs')
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [sort, setSort] = useState<Sort>('newest')
  const [savedNote, setSavedNote] = useState('')
  useEffect(() => {
    void Promise.resolve(supabase.from('saved_filters').select('config').eq('screen', SCREEN).eq('name', VIEW_NAME).maybeSingle()).then(({ data }) => {
      const v = data?.config as SavedView | undefined
      if (!v) return
      if (!fromUrl && v.view) setView(v.view)
      if (v.filters) setFilters({ ...EMPTY, ...v.filters })
      if (v.sort) setSort(v.sort)
    }, () => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const saveView = async () => {
    const config: SavedView = { view, filters, sort }
    const { error } = await supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config }, { onConflict: 'user_id,tenant_id,screen,name' })
    setSavedNote(error ? 'Could not save the view.' : 'View saved. It opens like this next time.')
    window.setTimeout(() => setSavedNote(''), 4000)
  }
  // the sort is saved per person as soon as it changes
  const changeSort = (s: Sort) => {
    setSort(s)
    void supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config: { view, filters, sort: s } }, { onConflict: 'user_id,tenant_id,screen,name' }).then(() => undefined)
  }

  // data: bookings, steps, port codes, at-risk; profit only for an Admin
  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [steps, setSteps] = useState<Step[]>([])
  const [codes, setCodes] = useState<Map<string, string>>(new Map())
  const [risk, setRisk] = useState<Map<string, string[]>>(new Map())
  const [profit, setProfit] = useState<Map<string, { inr: number; noRate: boolean }> | null>(null)
  const [docs, setDocs] = useState<Set<string> | null>(null)
  const [ticks, setTicks] = useState<Map<string, Set<string>>>(new Map())
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [b, s, c, r, p] = await Promise.all([loadBookings(), loadSteps(), loadPortCodes(), loadAtRisk(), isAdmin ? adminProfit() : Promise.resolve(null)])
        // ticks for the live bookings, so "next step" is the first unticked step of each booking's own list
        const t = await loadTicks(b.filter((x) => !x.closed).map((x) => x.id))
        if (!live) return
        setSteps(s); setCodes(c); setRisk(r); setProfit(p); setTicks(t); setRows(b)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [isAdmin, reloadKey])
  useEffect(() => {
    if (!docsOnly || !rows || docs) return
    void loadDocsIncomplete(rows.filter(isLive)).then(setDocs)
  }, [docsOnly, rows, docs])

  const me = { id: user?.id, name: user?.name }
  const agents = useMemo(() => [...new Set((rows ?? []).map((b) => b.agent).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows])
  const ports = useMemo(() => [...new Set((rows ?? []).flatMap((b) => [b.pol, b.pod]).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows])

  const inView = (b: OpsBooking, v: View) => {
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
    const m = new Map<View, number>()
    for (const v of VIEWS) if (v.id !== 'dsr') m.set(v.id, (rows ?? []).filter((b) => inView(b, v.id)).length)
    return m
  }, [rows, risk, me.id, me.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const f = filters
    const out = (rows ?? []).filter((b) => inView(b, view)
      && (!docsOnly || !docs || docs.has(b.id))
      && (!f.type || b.type === f.type)
      && (!f.status || chipOf(b).kind === f.status)
      && (!f.port || b.pol === f.port || b.pod === f.port)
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
  }, [rows, view, filters, sort, risk, docsOnly, docs, me.id, me.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const [showFilters, setShowFilters] = useState(false)
  const nFilters = Object.values(filters).filter(Boolean).length
  const open = (b: OpsBooking) => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) }
  const code = (id: string | null) => (id ? codes.get(id) ?? '' : '')

  const columns: Column<OpsBooking>[] = [
    { key: 'booking', header: 'Booking and customer', render: (b) => <>
      <span className="mono block font-medium">{b.ref}</span>
      <span className="ops-cap block" title={b.customer}>{b.customer || '—'}</span></> },
    { key: 'route', header: 'Route', optional: true, render: (b) => <>
      <span className="block">{b.pol || '—'} <span className="ops-cap">to</span> {b.pod || '—'}</span>
      <span className="ops-cap mono block">{[code(b.polId), code(b.podId)].filter(Boolean).join(' → ')}{b.type ? ` · ${b.type}` : ''}</span></> },
    { key: 'vessel', header: 'Vessel and ETA', optional: true, render: (b) => <>
      <span className="block">{b.vessel ? `${b.vessel}${b.voyage ? ` ${b.voyage}` : ''}` : '—'}</span>
      <span className="ops-cap block">ETA {fmtDay(b.eta, true)}</span></> },
    { key: 'containers', header: 'Containers', optional: true, align: 'n', mono: true,
      render: (b) => <span title={b.containerNos.join(', ') || undefined}>{b.containers || '—'}</span> },
    { key: 'status', header: 'Status', optional: true, render: (b) => { const chip = chipOf(b); return <>
      <Chip kind={chip.kind} title={b.onHold ? `On hold: ${b.holdReason || 'no reason given'}` : risk.get(b.id)?.join(', ')}>{chip.label}</Chip>
      {risk.has(b.id) && !b.closed && <span className="ops-cap ops-danger block">At risk</span>}</> } },
    { key: 'next', header: 'Next step', optional: true, render: (b) => b.closed ? <span className="ops-cap">Closed {fmtDay(b.closedAt, true)}</span>
      : <>{progressOf(b, steps, ticks).next?.name ?? b.serverNext ?? '—'}</> },
    { key: 'actions', header: 'Actions', optional: true, render: (b) => (b.closed || b.cancelled ? null : (
      <span className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
        {canHold && !b.onHold && <button type="button" className="ops-btn ops-btn-sm" onClick={() => setHoldFor(b)}>Hold</button>}
        {canClose && <button type="button" className="ops-btn ops-btn-sm" onClick={() => setCloseFor(b)}>Close</button>}
      </span>)) },
    ...(isAdmin ? [{ key: 'profit', header: 'Profit (Admin only)', optional: true, align: 'n' as const, mono: true, render: (b: OpsBooking) => {
      const pf = profit?.get(b.id)
      if (!profit) return <Skel w={60} />
      return pf ? <span className={pf.inr < 0 ? 'ops-danger' : ''} title={pf.noRate ? 'Some USD lines have no rate yet' : undefined}>{inr(pf.inr)}{pf.noRate ? ' *' : ''}</span> : '—'
    } }] : []),
  ]

  return (
    <OpsPage title="Bookings"
      sub={rows ? `${plural(counts.get('all') ?? 0, 'open booking')} · ${counts.get('hold') ?? 0} on hold` : <Skel w={160} h={12} />}
      actions={<>
        {view !== 'dsr' && <button type="button" className="ops-btn" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters{nFilters ? ` (${nFilters})` : ''}</button>}
        {view !== 'dsr' && <button type="button" className="ops-btn" onClick={() => void saveView()}>Save view</button>}
        <button type="button" className="ops-btn ops-btn-primary" onClick={() => setWizardOpen(true)}>New booking</button>
      </>}>
      <Tabs tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, n: v.id === 'dsr' || !rows ? undefined : counts.get(v.id) }))} value={view} onChange={(v) => { setView(v); setDocsOnly(false) }} />
      {savedNote && <p className="ops-note">{savedNote}</p>}
      {err && <p className="ops-err">{err}</p>}

      {view === 'dsr' ? <OpsDsr /> : <>
        {docsOnly && (
          <p className="ops-note flex items-center gap-2">Showing bookings whose document checklist is incomplete{docs ? ` (${docs.size})` : ''}.
            <button type="button" className="ops-link ml-auto" onClick={() => setDocsOnly(false)}>Show all</button></p>
        )}
        <DraftBookings reloadKey={draftKey} onOpen={(d) => { setDraft(d); setWizardOpen(true) }} />

        {showFilters && (
          <Card>
            <div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-3 xl:grid-cols-6">
              <label className="ops-cap">Import or export
                <select className="ops-input mt-1 w-full" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value as Filters['type'] })}>
                  <option value="">Both</option><option value="Import">Import</option><option value="Export">Export</option>
                </select></label>
              <label className="ops-cap">Status
                <select className="ops-input mt-1 w-full" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value as Filters['status'] })}>
                  <option value="">Any</option>{STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select></label>
              <label className="ops-cap">Port
                <select className="ops-input mt-1 w-full" value={filters.port} onChange={(e) => setFilters({ ...filters, port: e.target.value })}>
                  <option value="">Any</option>{ports.map((p) => <option key={p} value={p}>{p}</option>)}
                </select></label>
              <label className="ops-cap">Agent
                <select className="ops-input mt-1 w-full" value={filters.agent} onChange={(e) => setFilters({ ...filters, agent: e.target.value })}>
                  <option value="">Any</option>{agents.map((a) => <option key={a} value={a}>{a}</option>)}
                </select></label>
              <label className="ops-cap">ETA from<input type="date" className="ops-input mt-1 w-full" value={filters.etaFrom} onChange={(e) => setFilters({ ...filters, etaFrom: e.target.value })} /></label>
              <label className="ops-cap">ETA to<input type="date" className="ops-input mt-1 w-full" value={filters.etaTo} onChange={(e) => setFilters({ ...filters, etaTo: e.target.value })} /></label>
            </div>
            {nFilters > 0 && <div className="px-4 pb-3"><button type="button" className="ops-link text-[12px]" onClick={() => setFilters(EMPTY)}>Clear filters</button></div>}
          </Card>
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
            toolbar={
              <label className="ops-cap flex items-center gap-2">Sort
                <select className="ops-input" value={sort} onChange={(e) => changeSort(e.target.value as Sort)}>
                  <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="eta">ETA, soonest first</option><option value="ref">Booking number</option>
                </select></label>
            }
          />
        </Card>
      </>}

      <HoldBookingModal open={!!holdFor} booking={holdFor} onClose={() => setHoldFor(null)}
        onDone={(_r, m) => { setHoldFor(null); setSavedNote(m); setReloadKey((k) => k + 1) }} />

      <CloseBookingModal open={!!closeFor} booking={closeFor} onClose={() => setCloseFor(null)}
        onDone={(_r, m) => { setCloseFor(null); setSavedNote(m); setReloadKey((k) => k + 1) }} />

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
