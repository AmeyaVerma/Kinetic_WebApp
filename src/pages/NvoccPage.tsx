import { playBooked } from '../lib/moments'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { CsvButton } from '../components/ui/CsvButton'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { DataTable, type Column } from '../components/ui/DataTable'
import { Card, OpsPage } from '../components/ops/ui'
import { KlBookingsJourney, type NvJourneyKey } from '../components/kinetic/KlBookingsJourney'
import { SimpleNvBookings } from '../components/kinetic/SimpleNvBookings'
import { useSimpleBookings } from '../lib/simpleView'
import { readNvBoxes } from '../lib/mnrBoxes'
import { portShown } from '../lib/portDisplay'
import type { MnrBox } from '../lib/rksMnr'
import { DateRangePick, MultiPick, TypeToggle } from '../components/ops/OpsFilterBar'
import { arrivalWords, fmtDay } from '../components/ops/format'
import { DraftBookings, type BookingDraft } from '../components/ff/DraftBookings'
import { NewBookingWizard } from '../components/nvocc/NewBookingWizard'
import { boxLinesOf, boxLinesText, boxTotal, profitView, type NvForm, type ProfitView } from '../components/nvocc/nvoccRules'
import { nvFormFromEnquiry } from '../components/kinetic/klEnquiryForm'
import { loadEnquiry } from '../lib/enquiries'
import { KlNvChip } from '../components/kinetic/KlNvChip'
import { KlNvoccDsr } from '../components/kinetic/KlNvoccDsr'
import { KlBlPending, useKlBlPending } from '../components/kinetic/KlBlPending'
import { useAgentNames } from '../components/kinetic/KlPartiesCard'
import { klBoxNos } from '../components/kinetic/klLifecycleSteps'
import { useDataStore } from '../store/useDataStore'
import { deriveStatus } from '../lib/milestones'
import { fmtDate } from '../lib/dates'
import { supabase } from '../lib/supabaseClient'
import { useKlMoney } from '../lib/klMoney'
import { useAccess } from '../lib/access'
import { profitTone } from '../lib/profitTone'
import { bookingTypeLabel } from '../lib/bookingType'
import { loadBookingProfit, loadBookingStatuses, nextStepFor, type KlBookingStatus } from './kinetic/klBookings'
import { bookingsWithSlot } from './kinetic/klSlot'
import { NV_HOME_VIEWS } from './kinetic/klHome'
import { loadNvExtras, type NvExtras, type NvItem } from './kinetic/klNvData'
import {
  NV_KEYS, NV_KEY_LABEL, NV_SCOPE_LABEL, emptyNvListFilters, isNvScope, normNvFilters, nvArriving, nvFilterCount, nvFromHome,
  nvInScope, nvIsDone, nvPasses, nvPickOptions, nvSearchHit, nvStatusLabel,
  type NvFacts, type NvKey, type NvListFilters, type NvListRow, type NvScope, type NvView,
} from './kinetic/klNvList'
import type { Booking } from '../lib/types'
import { entryGet, entrySet, isReturning, useBackState } from '../lib/backState'

/**
 * K02 NVOCC bookings, plan part 2 (18 Dec): the same list as the freight bookings (ops/OpsBookings): views All, Arriving this week
 * and DSR view; Show (All open, Cut-off in the next 7 days, On hold, Closed), Sort and Import or Export on one row with the filters
 * (Customer, POL, POD, Line, Agent, Container type, Depot, Status, ETD); Save this view per person; a Columns chooser; Not yet
 * confirmed drafts. Status is worked out from the boxes (1004 kl_booking_statuses, Closed from the Lifecycle Close step), never typed;
 * before 1004 it falls back to the milestone ladder. Profit is an Admin-only column and is never read for anyone else.
 */

type Sort = 'newest' | 'oldest' | 'eta' | 'etd'
const SORT_LABEL: Record<Sort, string> = { newest: 'Newest first', oldest: 'Oldest first', eta: 'POD ETA, soonest first', etd: 'ETD, soonest first' }
const isSort = (v: unknown): v is Sort => typeof v === 'string' && v in SORT_LABEL
interface SavedView { view: NvView; scope: NvScope; filters: NvListFilters; sort: Sort }
const SCREEN = 'kl-nvocc-bookings'
const VIEW_NAME = '__view__'
const SESSION_KEY = 'kl-nvocc-bookings-state'
const isView = (v: unknown): v is NvView => v === 'all' || v === 'arriving' || v === 'dsr' || v === 'bl'

/** The first planned cut-off on the booking (CY cut-off, gate close, SI cut-off), from the booking's own cut-off fields. */
function cutoffOf(b: Booking): string | null { return b.plannedCyCutoff || b.plannedGateClose || b.plannedSiCutoff || null }
const sym = (c: string) => (c === 'INR' ? '₹' : c === 'USD' ? '$' : `${c} `)
const amt = (c: string, v: number) => `${v < 0 ? '-' : ''}${sym(c)}${Math.abs(Math.round(v)).toLocaleString('en-IN')}`
function profitText(p: ProfitView): string {
  if (p.kind === 'none') return ''
  if (p.kind === 'inr') return amt('INR', p.inr)
  return p.lines.map(([c, v]) => amt(c, v)).join(' and ')
}
function ProfitCell({ p, noSlot }: { p: ProfitView; noSlot?: boolean }) {
  // 2510: a booking with sell lines but no slot cost shows its margin marked, because it leaves the slot out
  const mark = noSlot ? <div className="text-[11px] text-chip-hold-fg" title="No slot cost on this booking yet, so this margin is higher than the real one">no slot cost</div> : null
  if (p.kind === 'none') return <span className="text-text-muted">-</span>
  if (mark) return <>{p.kind === 'inr' ? <div className={profitTone(p.inr)}>{amt('INR', p.inr)}</div> : p.lines.map(([c, v]) => <div key={c} className={profitTone(v)}>{amt(c, v)}</div>)}{mark}</>
  if (p.kind === 'inr') return <span className={profitTone(p.inr)}>{amt('INR', p.inr)}</span>
  return <>{p.lines.map(([c, v]) => <div key={c} className={profitTone(v)}>{amt(c, v)}</div>)}</>
}
/** Booking numbers biggest first (KLNVO2627000063 before KLNVO2627000001), digits compared as numbers. */
const refCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
const addedMinute = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? Math.floor(t / 60000) : 0 }
const listRow = (x: NvItem): NvListRow => ({ direction: x.type, status: x.status, cancelled: !!x.b.cancelled, eta: x.eta, etd: x.etd, mbl: x.mbl, cutoff: x.cutoff })
const uniq = (l: string[]) => l.filter((n, i, a) => !!n && a.indexOf(n) === i)

function readRemembered(): SavedView | null {
  // Siddharth (21 Dec): kept per history step, so Back (or a reload) opens the list exactly as it was left; a fresh open starts on All
  if (!isReturning()) return null
  try {
    const v = entryGet<Partial<SavedView>>(SESSION_KEY)
    if (!v) return null
    return { view: isView(v.view) ? v.view : 'all', scope: isNvScope(v.scope) ? v.scope : 'all', filters: normNvFilters(v.filters), sort: isSort(v.sort) ? v.sort : 'newest' }
  } catch { return null }
}

/** The MD's simple view gets the simple list with a Rates button, as on the freight bookings (24 Dec). */
export function NvoccPage() {
  return useSimpleBookings() ? <SimpleNvBookings /> : <NvoccBookings />
}

function NvoccBookings() {
  const navigate = useNavigate()
  const admin = useIsAdminView()
  const access = useAccess()
  const { seesProfit } = useKlMoney()
  const canDownload = admin || access.can('kbookings.nvocc_export.use')
  const [params, setParams] = useSearchParams()

  // New NVOCC booking, and drafts not yet confirmed
  const [wizardOpen, setWizardOpen] = useState(false)
  const [draft, setDraft] = useState<BookingDraft | null>(null)
  const [draftKey, setDraftKey] = useState(0)
  // Change 6 at Kinetic (19 Dec): an enquiry's "Convert to NVOCC booking" arrives as ?fromEnquiry=<id> (Admin only; the table refuses staff)
  const [fromEnquiry, setFromEnquiry] = useState<{ id: string; no: string; form: Partial<NvForm> } | null>(null)
  // the Bookings page's "New NVOCC booking" arrives as ?new=1
  useEffect(() => {
    const drop = (k: string) => setParams((p) => { const n = new URLSearchParams(p); n.delete(k); return n }, { replace: true })
    const enq = params.get('fromEnquiry')
    if (params.get('new') === '1') { setFromEnquiry(null); setWizardOpen(true); drop('new') }
    else if (enq) {
      drop('fromEnquiry')
      if (!admin) return
      void loadEnquiry(enq).then((e) => {
        if (!e) return
        setDraft(null); setFromEnquiry({ id: e.id, no: e.enquiry_no, form: nvFormFromEnquiry(e) }); setWizardOpen(true)
      })
    }
  }, [params, setParams, admin])

  // A Home card link (?show=arriving|open|water) opens exactly what the card counted; then remembered and saved views are not used
  const [home] = useState(() => nvFromHome(params.get('show')))
  const fromHome = !!(home.view || home.scope || home.water)
  // what this history step showed wins over the Home card link (Back to a list opened from a card shows what was left on screen)
  const [remembered] = useState<SavedView | null>(() => readRemembered())
  const [view, setView] = useState<NvView>(remembered?.view ?? home.view ?? 'all')
  const [scope, setScope] = useState<NvScope>(remembered?.scope ?? home.scope ?? 'all')
  const [filters, setFilters] = useState<NvListFilters>(() => remembered?.filters ?? emptyNvListFilters())
  const [sort, setSort] = useState<Sort>(remembered?.sort ?? 'newest')
  const water = !!home.water && params.get('show') === 'water'
  useEffect(() => {
    // arriving and open are now a tab and a Show choice; only "on the water" stays a Home filter with its own note
    if (home.view === 'arriving' || home.view === 'bl' || !!home.scope) setParams((p) => { const n = new URLSearchParams(p); n.delete('show'); return n }, { replace: true })
    if (fromHome || remembered) return
    void Promise.resolve(supabase.from('saved_filters').select('config').eq('screen', SCREEN).eq('name', VIEW_NAME).maybeSingle()).then(({ data }) => {
      const v = data?.config as Partial<SavedView> | undefined
      if (!v) return
      if (isView(v.view)) setView(v.view)
      if (isNvScope(v.scope)) setScope(v.scope)
      if (v.filters) setFilters(normNvFilters(v.filters))
      if (isSort(v.sort)) setSort(v.sort)
    }, () => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    entrySet(SESSION_KEY, { view, scope, filters, sort } satisfies SavedView)
  }, [view, scope, filters, sort])
  const [savedNote, setSavedNote] = useState('')
  const saveView = async () => {
    const config: SavedView = { view, scope, filters, sort }
    const { error } = await supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config }, { onConflict: 'user_id,tenant_id,screen,name' })
    setSavedNote(error ? 'Could not save the view.' : 'View saved. It opens like this next time.')
    window.setTimeout(() => setSavedNote(''), 4000)
  }
  const changeSort = (s: Sort) => {
    setSort(s)
    void supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config: { view, scope, filters, sort: s } }, { onConflict: 'user_id,tenant_id,screen,name' }).then(() => undefined)
  }

  // data: the bookings, their box-based status, the BL / CRO / DO numbers, boxes and depots; profit only for an Admin
  const { bookings, milestones, fetchBookings } = useDataStore()
  const [listLoaded, setListLoaded] = useState(false)
  useEffect(() => { void fetchBookings().finally(() => setListLoaded(true)) }, [fetchBookings])
  const [showTest, setShowTest] = useState(false)
  const all = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo), [bookings])
  const testCount = useMemo(() => all.filter((b) => b.isTest).length, [all])
  const shown = useMemo(() => (admin && showTest ? all : all.filter((b) => !b.isTest)), [all, showTest, admin])
  const idKey = useMemo(() => shown.map((b) => b.dbId).filter(Boolean).join(','), [shown])

  const [st, setSt] = useState<{ map: Map<string, KlBookingStatus>; missing: boolean; key: string | null }>({ map: new Map(), missing: false, key: null })
  const [extras, setExtras] = useState<NvExtras | null>(null)
  const [profit, setProfit] = useState<Map<string, Record<string, number>>>(new Map())
  const [slotted, setSlotted] = useState<{ has: Set<string>; missing: boolean }>({ has: new Set(), missing: true })
  const [usd, setUsd] = useState<{ rate: number; date: string } | null>(null)
  const agentNames = useAgentNames()
  useEffect(() => {
    if (!listLoaded) return
    let live = true
    const list = idKey ? idKey.split(',') : []
    void loadBookingStatuses(list).then((r) => { if (live) setSt({ ...r, key: idKey }) }).catch(() => { if (live) setSt({ map: new Map(), missing: true, key: idKey }) })
    void loadNvExtras(list).catch(() => loadNvExtras([])).then((x) => { if (live) setExtras(x) })
    if (seesProfit) void loadBookingProfit(list).then((r) => { if (live) setProfit(r) })
    if (seesProfit) void bookingsWithSlot(list).then((r) => { if (live) setSlotted(r) })
    return () => { live = false }
  }, [idKey, seesProfit, listLoaded])
  // the saved USD rate (Finance > FX rates), used to show profit in rupees
  useEffect(() => {
    if (!seesProfit) return
    let live = true
    void supabase.from('fx_rates').select('rate_inr, rate_date').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => { const r = data as { rate_inr: number | null; rate_date: string } | null; if (live && r && Number(r.rate_inr) > 0) setUsd({ rate: Number(r.rate_inr), date: r.rate_date }) })
    return () => { live = false }
  }, [seesProfit])
  const loading = !listLoaded || st.key === null
  const blp = useKlBlPending()

  // one row per booking: everything the list, the filters, the DSR and the arrival sheet need
  const items: NvItem[] = useMemo(() => shown.map((b) => {
    const s = b.dbId ? st.map.get(b.dbId) : undefined
    const status = s?.status ?? deriveStatus(b.direction, milestones.filter((x) => x.bookingId === b.id), b.cancelled)
    const lines = boxLinesOf(b)
    const qty = boxTotal(lines)
    const type: 'Import' | 'Export' = b.direction === 'Import' ? 'Import' : 'Export'
    const sub = !s || !qty ? '' : type === 'Import' ? (s.picked ? `${s.picked} attached` : 'Agent booking')
      : s.returned && s.returned === s.picked ? 'Returned' : s.picked ? (status === 'Gated in' || status === 'BL approved' ? `${s.atPort} of ${qty} gated in` : `${s.picked} of ${qty} out`)
      : `${s.allocated} of ${qty} allocated`
    const id = b.dbId ?? ''
    const depotIds = uniq([b.depotId ?? '', b.emptyYardId ?? '', b.returnDepotId ?? '', ...(extras?.croDepots.get(id) ?? [])])
    const agentIds = uniq([b.originAgentId ?? '', b.podAgentId ?? ''])
    return {
      b, id: b.id, dbId: b.dbId ?? null, ref: b.bookingRef, customer: b.bookingPartyName ?? '', type, typeLabel: bookingTypeLabel(b), status,
      boxText: boxLinesText(lines), boxSub: sub, qty, allocated: s ? s.allocated : null,
      boxNos: uniq([...klBoxNos(b, extras?.boxes.get(id) ?? []), ...(b.containerNos ?? []).map((n) => n.trim().toUpperCase())]),
      boxTypes: lines.map((l) => l.type),
      hbl: (extras?.hbls.get(id) ?? []).join(', ') || b.hblNo || '', mbl: b.mblNo ?? '',
      cros: extras?.cros.get(id) ?? [], dos: uniq([...(extras?.dos.get(id) ?? []), b.doNumber ?? '']),
      agents: agentIds.map((a) => agentNames?.get(a) ?? '').filter(Boolean),
      depots: depotIds.map((d) => extras?.depotNames.get(d) ?? '').filter(Boolean),
      next: nextStepFor(status, b.direction, s, qty), cutoff: type === 'Export' ? cutoffOf(b) : null,
      vessel: [b.vesselName, b.voyageNo].filter(Boolean).join(' '), line: b.shippingLine ?? '', pol: portShown(b.pol), pod: portShown(b.pod), fpod: portShown(b.finalPlaceOfDischarge),
      etd: b.etd || null, eta: b.eta || null, shipper: b.shipper ?? '', consignee: b.consignee ?? '', created: b.createdAt ?? '', isTest: !!b.isTest,
    }
  }), [shown, st, milestones, extras, agentNames])

  const now = useMemo(() => Date.now(), [])
  const today = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), [])
  const facts = useMemo(() => new Map(items.map((x) => [x.id, {
    type: x.type, etd: x.etd,
    values: { party: [x.customer], shipper: [x.shipper], pol: [x.pol], pod: [x.pod], line: [x.line], agent: x.agents, boxType: x.boxTypes, depot: x.depots, status: [x.status] },
  } satisfies NvFacts])), [items])
  const inView = (x: NvItem, v: NvView, sc: NvScope) => (v === 'arriving' ? nvArriving(listRow(x), today) : nvInScope(listRow(x), sc, now))
    && (!water || (['Sailed', 'BL released'].includes(x.status) && !nvIsDone(x.status) && !x.b.cancelled))

  const [find, setFind] = useBackState('kl-nvocc.find', '')
  const viewRows = useMemo(() => items.filter((x) => inView(x, view, scope)), [items, view, scope, water]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const out = viewRows.filter((x) => nvPasses(facts.get(x.id)!, filters)
      && nvSearchHit([x.ref, x.hbl, x.mbl, x.b.customerReference, x.customer, x.shipper, x.consignee, x.line, x.vessel, x.pol, x.pod, ...x.boxNos, ...x.cros, ...x.dos, ...(x.dbId ? extras?.blTexts.get(x.dbId) ?? [] : [])], find))
    const by: Record<Sort, (a: NvItem, b: NvItem) => number> = {
      newest: (a, b) => addedMinute(b.created) - addedMinute(a.created) || refCmp(b.ref, a.ref),
      oldest: (a, b) => addedMinute(a.created) - addedMinute(b.created) || refCmp(a.ref, b.ref),
      eta: (a, b) => (a.eta?.slice(0, 10) ?? '9999').localeCompare(b.eta?.slice(0, 10) ?? '9999') || refCmp(b.ref, a.ref),
      etd: (a, b) => (a.etd?.slice(0, 10) ?? '9999').localeCompare(b.etd?.slice(0, 10) ?? '9999') || refCmp(b.ref, a.ref),
    }
    return out.sort(by[sort])
  }, [viewRows, facts, filters, find, sort, extras])
  const counts = useMemo(() => ({
    all: items.length,
    open: items.filter((x) => nvInScope(listRow(x), 'open', now)).length,
    arriving: items.filter((x) => nvArriving(listRow(x), today)).length,
    hold: items.filter((x) => x.status === 'Hold').length,
    sailing: items.filter((x) => nvInScope(listRow(x), 'sailing', now)).length,
    toclose: items.filter((x) => nvInScope(listRow(x), 'toclose', now)).length,
  }), [items, now, today])

  // filter choices from the bookings in this view, each counted with the other filters already chosen
  const viewFacts = useMemo(() => viewRows.map((x) => facts.get(x.id)!), [viewRows, facts])
  const options = useMemo(() => Object.fromEntries(NV_KEYS.map((k) => [k, nvPickOptions(viewFacts, filters, k, k === 'status' ? nvStatusLabel : undefined)])) as Record<NvKey, { value: string; label: string; n: number }[]>, [viewFacts, filters])
  const [showFilters, setShowFilters] = useBackState('kl-nvocc.showFilters', true)
  const nFilters = nvFilterCount(filters)
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(filters.type ? [{ key: 'type', label: filters.type, remove: () => setFilters({ ...filters, type: '' }) }] : []),
    ...NV_KEYS.flatMap((k) => filters.keys[k].map((v) => ({
      key: `${k}:${v}`, label: `${NV_KEY_LABEL[k]}: ${k === 'status' ? nvStatusLabel(v) : v}`,
      remove: () => setFilters({ ...filters, keys: { ...filters.keys, [k]: filters.keys[k].filter((x) => x !== v) } }),
    }))),
    ...(filters.etdFrom || filters.etdTo ? [{ key: 'etd', label: `ETD: ${filters.etdFrom ? fmtDay(filters.etdFrom) : 'any'} to ${filters.etdTo ? fmtDay(filters.etdTo) : 'any'}`, remove: () => setFilters({ ...filters, etdFrom: '', etdTo: '' }) }] : []),
  ]
  const clearAll = () => { setFilters(emptyNvListFilters()); setScope('all'); setFind('') }
  const openCount = (to: NvJourneyKey) => {
    if (to === 'over') { navigate('/free-days?f=over'); return }
    if (to === 'arriving' || to === 'bl') { setScope('all'); setView(to); return }
    setView('all'); setScope(to)
  }
  // bookings with a box over its free days, from the same rows as the MNR page
  const [over, setOver] = useState<number | null | undefined>(undefined)
  useEffect(() => { let live = true; void readNvBoxes().then(({ data, error }) => { if (live) setOver(error ? null : new Set(((data as MnrBox[] | null) ?? []).filter((b) => !b.empty_return_on && (b.days_left ?? 0) < 0).map((b) => b.ff_id)).size) }, () => { if (live) setOver(null) }); return () => { live = false } }, [])
  const picked = view !== 'all' ? view : scope
  const clearWater = () => setParams((p) => { const n = new URLSearchParams(p); n.delete('show'); return n }, { replace: true })

  const profitOf = (x: NvItem) => profitView(x.dbId ? profit.get(x.dbId) : undefined, usd?.rate ?? null)
  const anyLines = seesProfit && list.some((x) => profitOf(x).kind === 'lines')
  const columns: Column<NvItem>[] = [
    { key: 'booking', header: 'Booking no. and customer', render: (x) => <>
      <span className="mono block font-medium">{x.ref}{x.isTest && <span className="ml-2 font-sans text-fs-caption font-normal text-text-muted">test</span>}</span>
      <span className="ops-cap block" title={x.customer}>{x.customer || '—'}</span></> },
    { key: 'shipper', header: 'Shipper', optional: true, hiddenByDefault: true, render: (x) => <span className="block">{x.shipper || '—'}</span> },
    { key: 'hbl', header: 'HBL no.', optional: true, mono: true, render: (x) => <span className="block" title={x.hbl || undefined}>{x.hbl || '—'}</span> },
    { key: 'route', header: 'Route', optional: true, render: (x) => <>
      <span className="block">{x.pol || x.pod ? `${x.pol || 'Not set'} → ${x.pod || 'Not set'}` : 'Not set'}</span>
      <span className={`mt-0.5 inline-block rounded-full px-2 py-px text-[11px] font-medium ${x.type === 'Import' ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'bg-violet-500/10 text-violet-700 dark:text-violet-300'}`}>{x.typeLabel}</span>
      {x.fpod && x.fpod !== x.pod && <span className="ops-cap ml-1.5">FPOD {x.fpod}</span>}</> },
    { key: 'vessel', header: 'Vessel', optional: true, render: (x) => <><span className="block">{x.vessel || '—'}</span><span className="ops-cap block">{x.line}</span></> },
    { key: 'etd', header: 'ETD (POL)', optional: true, render: (x) => <><span className="ops-cap block">{fmtDay(x.etd, true)}</span>{x.cutoff && <span className="ops-cap block">Cut-off {fmtDay(x.cutoff, true)}</span>}</> },
    { key: 'eta', header: 'ETA (POD)', optional: true, render: (x) => <><span className="ops-cap block">{fmtDay(x.eta, true)}</span>{nvArriving(listRow(x), today) && <span className="ops-cap block">{arrivalWords(x.eta, today)}</span>}</> },
    { key: 'containers', header: 'Containers', optional: true, render: (x) => <span className="block" title={x.boxNos.join(', ') || undefined}><span className="mono block">{x.boxText || '—'}</span><span className="ops-cap block">{x.boxSub}</span></span> },
    { key: 'allocated', header: 'Boxes allocated', optional: true, hiddenByDefault: true, align: 'n', mono: true, render: (x) => (x.qty ? `${x.allocated ?? 0} of ${x.qty}` : '—') },
    { key: 'cro', header: 'CRO no.', optional: true, hiddenByDefault: true, mono: true, render: (x) => <span className="block" title={x.cros.join(', ') || undefined}>{x.cros.join(', ') || '—'}</span> },
    { key: 'agent', header: 'Agents', optional: true, hiddenByDefault: true, render: (x) => <span className="block">{x.agents.join(', ') || '—'}</span> },
    { key: 'depot', header: 'Depot', optional: true, hiddenByDefault: true, render: (x) => <span className="block">{x.depots.join(', ') || '—'}</span> },
    { key: 'status', header: 'Status', optional: true, render: (x) => <KlNvChip status={x.status} /> },
    { key: 'next', header: 'Next step', optional: true, render: (x) => <span className="block">{x.next}</span> },
    ...(seesProfit ? [{ key: 'profit', header: 'Profit (Admin only)', optional: true, align: 'n' as const, render: (x: NvItem) => <ProfitCell p={profitOf(x)} noSlot={!slotted.missing && !!x.dbId && !slotted.has.has(x.dbId)} /> }] : []),
  ]

  const csv = useMemo(() => list.map((x) => {
    const r: Record<string, string> = {
      Booking: x.ref, Customer: x.customer, Shipper: x.shipper, Type: x.typeLabel, POL: x.pol, POD: x.pod, FPOD: x.fpod, 'Shipping line': x.line, Vessel: x.vessel,
      ETD: x.etd ? fmtDate(x.etd) : '', ETA: x.eta ? fmtDate(x.eta) : '', 'Cut-off': x.cutoff ? fmtDate(x.cutoff) : '', Containers: x.boxText,
      'Container nos.': x.boxNos.join(', '), 'HBL no.': x.hbl, 'CRO no.': x.cros.join(', '), Status: nvStatusLabel(x.status), 'Next step': x.next,
    }
    if (seesProfit) { r.Profit = profitText(profitOf(x)); if (!slotted.missing) r['Slot cost'] = x.dbId && slotted.has.has(x.dbId) ? 'Saved' : 'Not set' }
    return r
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [list, seesProfit, profit, usd, slotted])

  const viewPick = <label className="ops-cap flex items-center gap-2">View
      <select className="ops-input" value={picked} onChange={(e) => { const v = e.target.value; if (isView(v) && v !== 'all') { setScope('all'); setView(v) } else { setView('all'); setScope(v as NvScope) } }}>
        {([['all', 'All bookings'], ['open', NV_SCOPE_LABEL.open], ['arriving', 'Arriving, next 15 days'], ['sailing', NV_SCOPE_LABEL.sailing], ['cutoff', NV_SCOPE_LABEL.cutoff], ['bl', 'BL pending'], ['hold', NV_SCOPE_LABEL.hold], ['toclose', NV_SCOPE_LABEL.toclose], ['noeta', NV_SCOPE_LABEL.noeta], ['nombl', NV_SCOPE_LABEL.nombl], ['closed', NV_SCOPE_LABEL.closed], ['dsr', 'DSR']] as [string, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select></label>
  return (
    <OpsPage title="NVOCC bookings"
      sub={<span data-testid="heading-counts">Kinetic's own boxes, exports and imports</span>}
      actions={<>
        {view !== 'dsr' && view !== 'bl' && <button type="button" className="ops-btn" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters{nFilters ? ` (${nFilters})` : ''}</button>}
        {view !== 'dsr' && view !== 'bl' && <button type="button" className="ops-btn" onClick={() => void saveView()} title="Opens the list with this tab, filters and sort next time">Save this view</button>}
        {view !== 'dsr' && view !== 'bl' && <CsvButton filename="nvocc-bookings" rows={csv} label="Export" />}
        <button type="button" className="ops-btn ops-btn-primary" onClick={() => { setDraft(null); setFromEnquiry(null); setWizardOpen(true) }}>New NVOCC booking</button>
      </>}>
      <KlBookingsJourney active={picked === 'arriving' || picked === 'bl' || picked === 'open' || picked === 'hold' || picked === 'sailing' || picked === 'toclose' ? picked : null} onOpen={openCount}
        blRed={blp.count?.red} n={loading ? {} : { ...counts, bl: blp.error ? null : blp.count?.n, over }} />
      {savedNote && <p className="ops-note">{savedNote}</p>}
      {st.missing && <p className="ops-note">Box-based status is not switched on yet. The status column shows the old milestone status until it is.</p>}
      {water && view !== 'dsr' && view !== 'bl' && (
        <p className="ops-note flex flex-wrap items-center gap-2">
          Showing from Home: <span className="font-semibold">{NV_HOME_VIEWS.water}</span>
          <button type="button" className="ops-link ml-auto" onClick={clearWater}>Show all bookings</button>
        </p>
      )}

      {(view === 'dsr' || view === 'bl') && <div>{viewPick}</div>}
      {view === 'dsr' ? <KlNvoccDsr items={loading || !extras ? undefined : items.filter((x) => !x.isTest)} canDownload={canDownload} /> : view === 'bl' ? <KlBlPending state={blp} /> : <>
        <DraftBookings kind="nvocc" reloadKey={draftKey} onOpen={(d) => { setDraft(d); setFromEnquiry(null); setWizardOpen(true) }} />
        {(nFilters > 0 || find.trim()) && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="active-filters">
            {find.trim() && <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[12px] text-text">
              Search: {find.trim()}<button type="button" aria-label="Clear the search" className="ml-0.5 text-text-muted hover:text-text" onClick={() => setFind('')}>×</button></span>}
            {chips.map((c) => (
              <span key={c.key} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[12px] text-text">
                {c.label}
                <button type="button" aria-label={`Remove ${c.label}`} className="ml-0.5 text-text-muted hover:text-text" onClick={c.remove}>×</button>
              </span>
            ))}
          </div>
        )}
        <Card>
          <DataTable<NvItem>
            screen={SCREEN}
            columnsChooser
            loading={loading}
            rows={list}
            rowKey={(x) => x.id}
            onRowClick={(x) => navigate(`/nvocc/${x.id}`)}
            columns={columns}
            empty={{ art: 'ship', title: items.length ? 'No bookings in this view' : 'No NVOCC bookings yet', hint: nFilters || find.trim() ? 'Clear the filters or the search to see more.' : undefined }}
            pageSize={50}
            toolbar={<>
              <label className="relative min-w-[260px]">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
                <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Booking, container, BL, customer or shipper" aria-label="Search NVOCC bookings" className="ops-input w-full pl-7" />
              </label>
              {viewPick}
              <label className="ops-cap flex items-center gap-2">Sort
                <select className="ops-input" value={sort} onChange={(e) => changeSort(e.target.value as Sort)}>
                  {(Object.keys(SORT_LABEL) as Sort[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
                </select></label>
              <TypeToggle value={filters.type} onChange={(v) => setFilters({ ...filters, type: v })} />
              {showFilters && <div className="flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:w-auto md:flex-wrap md:overflow-visible md:border-l md:border-border md:pl-2" data-testid="filter-row">
                {NV_KEYS.map((k) => (
                  <MultiPick key={k} label={NV_KEY_LABEL[k]} options={options[k]} value={filters.keys[k]} onChange={(v) => setFilters({ ...filters, keys: { ...filters.keys, [k]: v } })} />
                ))}
                <DateRangePick label="ETD" from={filters.etdFrom} to={filters.etdTo} onChange={(etdFrom, etdTo) => setFilters({ ...filters, etdFrom, etdTo })} />
              </div>}
              {admin && testCount > 0 && (
                <label className="ops-cap flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /> Show test bookings{testCount ? ` (${testCount})` : ''}
                </label>
              )}
            </>}
            toolbarEnd={nFilters > 0 || find.trim() ? <button type="button" className="ops-link text-[12px]" onClick={clearAll}>Clear all</button> : undefined}
          />
        </Card>
        {seesProfit && !loading && (
          <p className="ops-cap">{usd
            ? `Profit (Admin only) in ₹ at the saved USD rate ₹${usd.rate.toLocaleString('en-IN')} of ${fmtDate(usd.date)}${anyLines ? '; other currencies on their own line' : ''}.`
            : 'Profit (Admin only): no saved USD rate, so each currency is on its own line.'}</p>
        )}
      </>}

      <NewBookingWizard open={wizardOpen} draft={draft} fromEnquiry={fromEnquiry}
        onClose={() => { setWizardOpen(false); setDraft(null); setFromEnquiry(null); setDraftKey((k) => k + 1) }}
        onCreated={(id) => { setWizardOpen(false); setDraft(null); setFromEnquiry(null); setDraftKey((k) => k + 1); navigate(`/nvocc/${id}`); playBooked('NVOCC booking created', 'bookings', id) }} />
    </OpsPage>
  )
}
