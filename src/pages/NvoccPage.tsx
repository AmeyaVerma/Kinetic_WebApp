import { compareEta, keptSort } from '../lib/etaOrder'
import { partyPick } from '../lib/partyPick'
import { playBooked } from '../lib/moments'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, FileSpreadsheet, Search } from 'lucide-react'
import { TryAgain } from '../components/ui/ReadFailed'
import { CsvButton } from '../components/ui/CsvButton'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { DataTable, type Column } from '../components/ui/DataTable'
import { Card, OpsPage, Tabs } from '../components/ops/ui'
import { InHero } from '../components/ui/heroSlot'
import { HeroFigures } from '../components/ui/rksCards'
import { Chip } from '../components/ops/ui'
import { KlBookingsJourney, type NvStop } from '../components/kinetic/KlBookingsJourney'
import { SimpleNvBookings } from '../components/kinetic/SimpleNvBookings'
import { KL_SHOW, isKlShow, loadKlList, useKlCounts, type KlShow } from '../lib/klLists'
import { nvBookingsSheet } from '../lib/nvBookingsSheet'
import { downloadXlsx, sheetBrand } from '../lib/dsrDownload'
import { useFeature } from '../lib/features'
import { useNvGlance } from '../lib/klMd'
import { useAuthStore } from '../store/useAuthStore'
import { DateRangePick, MultiPick, TypeToggle } from '../components/ops/OpsFilterBar'
import { fmtDay } from '../components/ops/format'
import { DraftBookings, loadDraft, type BookingDraft } from '../components/ff/DraftBookings'
import { NewBookingWizard } from '../components/nvocc/NewBookingWizard'
import { boxLinesOf, boxLinesText, boxTotal, profitView, type NvForm, type ProfitView } from '../components/nvocc/nvoccRules'
import { nvFormFromEnquiry } from '../components/kinetic/klEnquiryForm'
import { freightItem } from '../components/kinetic/klEnquiries'
import { featureOn } from '../lib/features'
import { loadEnquiry } from '../lib/enquiries'
import { KlNvChip } from '../components/kinetic/KlNvChip'
import { KlNvoccDsr } from '../components/kinetic/KlNvoccDsr'
import { KlBlPending, useKlBlPending } from '../components/kinetic/KlBlPending'
import { useAgentNames } from '../components/kinetic/KlPartiesCard'
import { klBoxNos } from '../components/kinetic/klLifecycleSteps'
import { useDataStore } from '../store/useDataStore'
import { deriveStatus } from '../lib/milestones'
import { fmtDate, istDay } from '../lib/dates'
import { supabase } from '../lib/supabaseClient'
import { useKlMoney } from '../lib/klMoney'
import { useAccess } from '../lib/access'
import { profitTone } from '../lib/profitTone'
import { NV_PROFIT_RULE } from '../lib/profitWords'
import { bookingTypeLabel } from '../lib/bookingType'
import { loadBookingProfit, loadBookingStatuses, loadListProfit, nextStepFor, type KlBookingStatus } from './kinetic/klBookings'
import { bookingsWithSlot } from './kinetic/klSlot'
import { NV_HOME_VIEWS } from './kinetic/klHome'
import { loadNvExtras, type NvExtras, type NvItem } from './kinetic/klNvData'
import {
  NV_KEYS, NV_KEY_LABEL, NV_SCOPES, NV_SCOPE_LABEL, emptyNvListFilters, isNvScope, normNvFilters, nvArriving, nvFilterCount, nvFromHome,
  nvInScope, nvIsDone, nvPasses, nvPickOptions, nvSearchHit, nvStatusLabel, addDays,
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
interface SavedView { view: NvView; scope: NvScope; filters: NvListFilters; sort: Sort; /** the order was kept after POD ETA became the default (31 Dec) */ picked?: boolean }
const SCREEN = 'kl-nvocc-bookings'
const VIEW_NAME = '__view__'
const SESSION_KEY = 'kl-nvocc-bookings-state'
// change 11 (19 Dec): BL pending is a tab of the bookings list
const VIEWS: { id: NvView; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'arriving', label: 'Arriving this week' }, { id: 'dsr', label: 'DSR view' }, { id: 'bl', label: 'BL pending' }]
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
/** The profit of Finance (switch nv_profit): a number only when every cost is in. */
function FinanceProfit({ p }: { p: { profit: number | null; missing: string[] } | undefined }) {
  if (!p) return <span className="text-text-muted">-</span>
  if (p.profit === null) return <span className="text-[12.5px] text-text-muted" title={`Missing: ${p.missing.join(', ')}`}>Not complete</span>
  return <span className={profitTone(p.profit)}>{amt('INR', p.profit)}</span>
}
/** Booking numbers biggest first (KLNVO2627000063 before KLNVO2627000001), digits compared as numbers. */
const refCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
const addedMinute = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? Math.floor(t / 60000) : 0 }
const listRow = (x: NvItem): NvListRow => ({ direction: x.type, status: x.status, cancelled: !!x.b.cancelled, eta: x.eta, cutoff: x.cutoff })
const uniq = (l: string[]) => l.filter((n, i, a) => !!n && a.indexOf(n) === i)

/** One row per booking, from what the list reads: for the page, and for the number beside a saved view. */
function nvItemsOf(shown: Booking[], stMap: Map<string, KlBookingStatus>, milestones: ReturnType<typeof useDataStore.getState>['milestones'], extras: NvExtras | null, agentNames: Map<string, string> | null): NvItem[] {
  return shown.map((b) => {
    const s = b.dbId ? stMap.get(b.dbId) : undefined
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
      next: nextStepFor(status, b.direction, s, qty, { hasHbl: extras ? !!(extras.hbls.get(id)?.length || b.hblNo) : undefined, doOut: !!(extras?.dos.get(id)?.length || b.doNumber), sailDue: !!b.etd && istDay(b.etd) < istDay(new Date()) }), cutoff: type === 'Export' ? cutoffOf(b) : null,
      vessel: [b.vesselName, b.voyageNo].filter(Boolean).join(' '), line: b.shippingLine ?? '', pol: b.pol ?? '', pod: b.pod ?? '', fpod: b.finalPlaceOfDischarge ?? '',
      etd: b.etd || null, eta: b.eta || null, shipper: b.shipper ?? '', consignee: b.consignee ?? '', created: b.createdAt ?? '', isTest: !!b.isTest,
    }
  })
}
const nvFactsOf = (x: NvItem): NvFacts => ({
  type: x.type, etd: x.etd,
  values: { party: [x.customer], pol: [x.pol], pod: [x.pod], line: [x.line], agent: x.agents, boxType: x.boxTypes, depot: x.depots, status: [x.status] },
})
const nvFinds = (x: NvItem, find: string, like: boolean, extras: NvExtras | null) => nvSearchHit([x.ref, x.hbl, x.mbl, x.b.customerReference, x.customer, x.line, ...(like ? [x.consignee, x.shipper, x.vessel, x.pol, x.pod] : []), ...x.boxNos, ...x.cros, ...x.dos, ...(x.dbId ? extras?.blTexts.get(x.dbId) ?? [] : [])], find)
const nvInView = (x: NvItem, v: NvView, sc: NvScope, o: { today: string; now: number; water: boolean; showIds: Set<string> | null | undefined; show: boolean; toclose: boolean }) => (v === 'arriving' ? nvArriving(listRow(x), o.today) : nvInScope(listRow(x), sc, o.now))
  && (!o.water || (['Sailed', 'BL released'].includes(x.status) && !nvIsDone(x.status) && !x.b.cancelled))
  && (!o.show || (!!o.showIds && !!x.dbId && o.showIds.has(x.dbId))) && (!o.toclose || x.status === 'Empty returned')

/** My Views: how many bookings a saved view of this list holds now (DSR and BL pending have no number here). */
export async function countNvoccView({ search, kept }: { search: string; kept: Record<string, unknown> }): Promise<number | null> {
  const s = kept[SESSION_KEY] as Partial<SavedView> | undefined
  if (!s || (s.view !== 'all' && s.view !== 'arriving')) return null
  if (!useDataStore.getState().bookings.length) await useDataStore.getState().fetchBookings()
  const { bookings, milestones } = useDataStore.getState(), tests = kept['nvocc-page.showTest'] === true
  const shown = bookings.filter((b) => b.module === 'nvocc' && !b.demo && (tests || !b.isTest)), ids = shown.map((b) => b.dbId).filter(Boolean) as string[]
  const word = new URLSearchParams(search).get('show'), like = featureOn('booking_lists'), show = like && isKlShow(word) ? word : null
  const [st, extras, agents, showIds] = await Promise.all([loadBookingStatuses(ids), loadNvExtras(ids), supabase.from('agents').select('id, name'), show ? loadKlList('nvocc', show) : null])
  const names = new Map(((agents.data ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name]))
  const o = { today: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), now: Date.now(), water: word === 'water', show: !!show, showIds, toclose: like && word === 'toclose' }
  const filters = normNvFilters(s.filters), find = String(kept['kl-nvocc.find'] ?? '')
  return nvItemsOf(shown, st.map, milestones, extras, names).filter((x) => nvInView(x, s.view as NvView, isNvScope(s.scope) ? s.scope : 'all', o) && nvPasses(nvFactsOf(x), filters) && nvFinds(x, find, like, extras)).length
}

function readRemembered(): SavedView | null {
  // Siddharth (21 Dec): kept per history step, so Back (or a reload) opens the list exactly as it was left; a fresh open starts on All
  if (!isReturning()) return null
  try {
    const v = entryGet<Partial<SavedView>>(SESSION_KEY)
    if (!v) return null
    return { view: isView(v.view) ? v.view : 'all', scope: isNvScope(v.scope) ? v.scope : 'all', filters: normNvFilters(v.filters), sort: isSort(v.sort) ? v.sort : 'eta' }
  } catch { return null }
}

/** The MD view has the short list with Rates; making a booking, or an enquiry turned into one, opens the full page. */
export function NvoccPage() {
  const [sp] = useSearchParams(), md = useNvGlance(), lists = useFeature('booking_lists')
  return md && lists && !sp.has('new') && !sp.has('fromEnquiry') && !sp.has('full') ? <SimpleNvBookings /> : <NvoccListPage />
}

function NvoccListPage() {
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
  const [forCustomer, setForCustomer] = useState<Partial<NvForm> | null>(null) // the search's "New NVOCC booking for <customer>"
  const [fromEnquiry, setFromEnquiry] = useState<{ id: string; no: string; form: Partial<NvForm> } | null>(null)
  // the Bookings page's "New NVOCC booking" arrives as ?new=1
  useEffect(() => {
    const drop = (...ks: string[]) => setParams((p) => { const n = new URLSearchParams(p); ks.forEach((k) => n.delete(k)); return n }, { replace: true })
    const enq = params.get('fromEnquiry')
    const kept = params.get('draft') // the form was refreshed for a new version: the same draft opens again
    if (kept) { drop('draft'); void loadDraft(kept).then((d) => { if (d) { setDraft(d); setFromEnquiry(null); setWizardOpen(true) } }) }
    else if (params.get('new') === '1') {
      const party = params.get('party')
      setFromEnquiry(null); drop('new', 'party')
      if (!party) setWizardOpen(true)
      else void partyPick(party).then((customer) => { setForCustomer(customer ? { customer } : null); setWizardOpen(true) })
    }
    else if (enq) {
      drop('fromEnquiry')
      if (!admin) return
      void Promise.all([loadEnquiry(enq), featureOn('enquiry_calls') ? freightItem() : undefined]).then(([e, item]) => {
        if (!e) return
        setDraft(null); setFromEnquiry({ id: e.id, no: e.enquiry_no, form: nvFormFromEnquiry(e, item) }); setWizardOpen(true)
      })
    }
  }, [params, setParams, admin])

  // A Home card link (?show=arriving|open|water) opens exactly what the card counted; then remembered and saved views are not used
  const [home] = useState<ReturnType<typeof nvFromHome>>(() => params.get('view') === 'dsr' ? { view: 'dsr' } : nvFromHome(params.get('show'))) // ?view=dsr is the search's "Open DSR"
  const fromHome = !!(home.view || home.scope || home.water)
  // what this history step showed wins over the Home card link (Back to a list opened from a card shows what was left on screen)
  const [remembered] = useState<SavedView | null>(() => readRemembered())
  const [view, setView] = useState<NvView>(remembered?.view ?? home.view ?? 'all')
  const [scope, setScope] = useState<NvScope>(remembered?.scope ?? home.scope ?? 'all')
  const [filters, setFilters] = useState<NvListFilters>(() => remembered?.filters ?? emptyNvListFilters())
  const [sort, setSort] = useState<Sort>(remembered?.sort ?? 'eta')
  const water = !!home.water && params.get('show') === 'water'
  // C5 (SQL 3688): counts in shipment order, calm rows, phone cards and Excel like the RKS list; ?show=word opens exactly the bookings the figure with that word counts
  const like = useFeature('booking_lists')
  const word = params.get('show'), show: KlShow | null = like && isKlShow(word) ? word : null
  const toclose = like && word === 'toclose'
  const [showIds, setShowIds] = useState<Set<string> | null | undefined>(undefined)
  const [klTick, setKlTick] = useState(0)
  useEffect(() => { const again = () => { if (!document.hidden) setKlTick((n) => n + 1) }; window.addEventListener('focus', again); return () => window.removeEventListener('focus', again) }, [])
  const klCounts = useKlCounts('nvocc', like, klTick)
  useEffect(() => {
    setShowIds(undefined)
    if (!show) return
    let live = true
    void loadKlList('nvocc', show).then((s) => { if (live) setShowIds(s) }, () => { if (live) setShowIds(null) })
    return () => { live = false }
  }, [show, klTick])
  useEffect(() => {
    // arriving and open are now a tab and a Show choice; only "on the water" stays a Home filter with its own note
    if (home.view === 'arriving' || home.view === 'bl' || home.scope === 'open') setParams((p) => { const n = new URLSearchParams(p); n.delete('show'); return n }, { replace: true })
    if (fromHome || remembered || (like && (isKlShow(params.get('show')) || params.get('show') === 'toclose'))) return // a figure's list is never narrowed by a saved filter
    void Promise.resolve(supabase.from('saved_filters').select('config').eq('screen', SCREEN).eq('name', VIEW_NAME).maybeSingle()).then(({ data }) => {
      const v = data?.config as Partial<SavedView> | undefined
      if (!v) return
      if (isView(v.view)) setView(v.view)
      if (isNvScope(v.scope)) setScope(v.scope)
      if (v.filters) setFilters(normNvFilters(v.filters))
      const kept = isSort(v.sort) ? keptSort(v) : undefined
      if (kept) setSort(kept)
    }, () => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    entrySet(SESSION_KEY, { view, scope, filters, sort } satisfies SavedView)
  }, [view, scope, filters, sort])
  const [savedNote, setSavedNote] = useState('')
  const saveView = async () => {
    const config: SavedView = { view, scope, filters, sort, picked: true }
    const { error } = await supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config }, { onConflict: 'user_id,tenant_id,screen,name' })
    setSavedNote(error ? 'Could not save the view.' : 'View saved. It opens like this next time.')
    window.setTimeout(() => setSavedNote(''), 4000)
  }
  const changeSort = (s: Sort) => {
    setSort(s)
    void supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config: { view, scope, filters, sort: s, picked: true } }, { onConflict: 'user_id,tenant_id,screen,name' }).then(() => undefined)
  }

  // data: the bookings, their box-based status, the BL / CRO / DO numbers, boxes and depots; profit only for an Admin
  const { bookings, milestones, fetchBookings, bookingsFailed } = useDataStore()
  const [listLoaded, setListLoaded] = useState(false)
  useEffect(() => { void fetchBookings().finally(() => setListLoaded(true)) }, [fetchBookings])
  const [showTest, setShowTest] = useBackState('nvocc-page.showTest', false)
  const all = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.demo), [bookings])
  const testCount = useMemo(() => all.filter((b) => b.isTest).length, [all])
  const shown = useMemo(() => (admin && showTest ? all : all.filter((b) => !b.isTest)), [all, showTest, admin])
  const idKey = useMemo(() => shown.map((b) => b.dbId).filter(Boolean).join(','), [shown])

  const [st, setSt] = useState<{ map: Map<string, KlBookingStatus>; missing: boolean; key: string | null }>({ map: new Map(), missing: false, key: null })
  const [extras, setExtras] = useState<NvExtras | null>(null)
  const [profit, setProfit] = useState<Map<string, Record<string, number>>>(new Map())
  const [slotted, setSlotted] = useState<{ has: Set<string>; missing: boolean }>({ has: new Set(), missing: true })
  const oneProfit = useFeature('nv_profit') // the same figure as Finance and the Company report (SQL 3732)
  const [finProfit, setFinProfit] = useState<Awaited<ReturnType<typeof loadListProfit>>>(null)
  const [usd, setUsd] = useState<{ rate: number; date: string } | null>(null)
  const agentNames = useAgentNames()
  useEffect(() => {
    if (!listLoaded) return
    let live = true
    const list = idKey ? idKey.split(',') : []
    void loadBookingStatuses(list).then((r) => { if (live) setSt({ ...r, key: idKey }) }).catch(() => { if (live) setSt({ map: new Map(), missing: true, key: idKey }) })
    void loadNvExtras(list).catch(() => loadNvExtras([])).then((x) => { if (live) setExtras(x) })
    if (seesProfit && oneProfit) void loadListProfit().then((r) => { if (live) setFinProfit(r) })
    if (seesProfit && !oneProfit) void loadBookingProfit(list).then((r) => { if (live) setProfit(r) })
    if (seesProfit) void bookingsWithSlot(list).then((r) => { if (live) setSlotted(r) })
    return () => { live = false }
  }, [idKey, seesProfit, oneProfit, listLoaded])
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
  const items: NvItem[] = useMemo(() => nvItemsOf(shown, st.map, milestones, extras, agentNames), [shown, st, milestones, extras, agentNames])
  const unread = loading || (!items.length && bookingsFailed) // not known is a dash, never 0

  const now = useMemo(() => Date.now(), [])
  const today = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), [])
  const facts = useMemo(() => new Map(items.map((x) => [x.id, nvFactsOf(x)])), [items])
  const inView = (x: NvItem, v: NvView, sc: NvScope) => nvInView(x, v, sc, { today, now, water, showIds, show: !!show, toclose })

  const [find, setFind] = useBackState('kl-nvocc.find', '')
  const viewRows = useMemo(() => items.filter((x) => inView(x, view, scope)), [items, view, scope, water, show, showIds, toclose]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const out = viewRows.filter((x) => nvPasses(facts.get(x.id)!, filters)
      && nvFinds(x, find, like, extras))
    const by: Record<Sort, (a: NvItem, b: NvItem) => number> = {
      newest: (a, b) => addedMinute(b.created) - addedMinute(a.created) || refCmp(b.ref, a.ref),
      oldest: (a, b) => addedMinute(a.created) - addedMinute(b.created) || refCmp(a.ref, b.ref),
      eta: (a, b) => compareEta(a.eta, b.eta) || refCmp(b.ref, a.ref),
      etd: (a, b) => (a.etd?.slice(0, 10) ?? '9999').localeCompare(b.etd?.slice(0, 10) ?? '9999') || refCmp(b.ref, a.ref),
    }
    return out.sort(by[sort])
  }, [viewRows, facts, filters, find, sort, extras, like])
  const counts = useMemo(() => ({
    all: items.length,
    open: items.filter((x) => nvInScope(listRow(x), 'open', now)).length,
    arriving: items.filter((x) => nvArriving(listRow(x), today)).length,
    hold: items.filter((x) => x.status === 'Hold').length,
    toclose: items.filter((x) => x.status === 'Empty returned' && !x.b.cancelled).length,
  }), [items, now, today])

  // filter choices from the bookings in this view, each counted with the other filters already chosen
  const viewFacts = useMemo(() => viewRows.map((x) => facts.get(x.id)!), [viewRows, facts])
  const options = useMemo(() => Object.fromEntries(NV_KEYS.map((k) => [k, nvPickOptions(viewFacts, filters, k, k === 'status' ? nvStatusLabel : undefined)])) as Record<NvKey, { value: string; label: string; n: number }[]>, [viewFacts, filters])
  const [showFilters, setShowFilters] = useBackState('kl-nvocc.showFilters', true)
  const nFilters = nvFilterCount(filters) + (scope !== 'all' ? 1 : 0)
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(scope !== 'all' ? [{ key: 'scope', label: `Show: ${NV_SCOPE_LABEL[scope]}`, remove: () => setScope('all') }] : []),
    ...(filters.type ? [{ key: 'type', label: filters.type, remove: () => setFilters({ ...filters, type: '' }) }] : []),
    ...NV_KEYS.flatMap((k) => filters.keys[k].map((v) => ({
      key: `${k}:${v}`, label: `${NV_KEY_LABEL[k]}: ${k === 'status' ? nvStatusLabel(v) : v}`,
      remove: () => setFilters({ ...filters, keys: { ...filters.keys, [k]: filters.keys[k].filter((x) => x !== v) } }),
    }))),
    ...(filters.etdFrom || filters.etdTo ? [{ key: 'etd', label: `ETD: ${filters.etdFrom ? fmtDay(filters.etdFrom) : 'any'} to ${filters.etdTo ? fmtDay(filters.etdTo) : 'any'}`, remove: () => setFilters({ ...filters, etdFrom: '', etdTo: '' }) }] : []),
  ]
  const clearAll = () => { setFilters(emptyNvListFilters()); setScope('all'); setFind('') }
  const openCount = (to: 'open' | 'arriving' | 'hold') => { if (to === 'arriving') { setView('arriving'); return } setView('all'); setScope(to) }
  const clearWater = () => setParams((p) => { const n = new URLSearchParams(p); n.delete('show'); return n }, { replace: true })
  /** A count of the band over the list: the page then holds exactly those bookings, whatever filter stood before. */
  const openStop = (k: NvStop) => {
    if (k === 'bl') { clearWater(); setView('bl'); return }
    setView('all'); setFilters(emptyNvListFilters()); setFind(''); setScope(k === 'open' || k === 'hold' ? k : 'all')
    setParams((p) => { const n = new URLSearchParams(p); if (k === 'open' || k === 'hold') n.delete('show'); else n.set('show', k); return n }, { replace: true })
  }
  const stopNow: NvStop | null = view === 'bl' ? 'bl' : toclose ? 'toclose' : show === 'arriving15' || show === 'sailing15' || show === 'freedays' ? show : view === 'all' && !show && (scope === 'open' || scope === 'hold') ? scope : null

  const profitOf = (x: NvItem) => profitView(x.dbId ? profit.get(x.dbId) : undefined, usd?.rate ?? null)
  const anyLines = seesProfit && !oneProfit && list.some((x) => profitOf(x).kind === 'lines')
  const columns: Column<NvItem>[] = [
    { key: 'booking', header: 'Booking no. and customer', render: (x) => <>
      <span className="mono block font-medium">{x.ref}{x.isTest && <span className="ml-2 font-sans text-fs-caption font-normal text-text-muted">test</span>}</span>
      <span className="ops-cap block" title={x.customer}>{x.customer || '—'}</span></> },
    { key: 'hbl', header: 'HBL no.', optional: true, mono: true, render: (x) => <span className="block" title={x.hbl || undefined}>{x.hbl || '—'}</span> },
    { key: 'route', header: 'Route', optional: true, render: (x) => <>
      <span className="block">{x.pol || x.pod ? `${x.pol || 'Not set'} → ${x.pod || 'Not set'}` : 'Not set'}</span>
      <span className={`mt-0.5 inline-block rounded-full px-2 py-px text-[11px] font-medium ${x.type === 'Import' ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'bg-violet-500/10 text-violet-700 dark:text-violet-300'}`}>{x.typeLabel}</span>
      {x.fpod && x.fpod !== x.pod && <span className="ops-cap ml-1.5">FPOD {x.fpod}</span>}</> },
    { key: 'vessel', header: 'Vessel', optional: true, render: (x) => <><span className="block">{x.vessel || '—'}</span><span className="ops-cap block">{x.line}</span></> },
    { key: 'etd', header: 'ETD (POL)', optional: true, render: (x) => <><span className="ops-cap block">{fmtDay(x.etd, true)}</span>{x.cutoff && <span className="ops-cap block">Cut-off {fmtDay(x.cutoff, true)}</span>}</> },
    { key: 'eta', header: 'ETA (POD)', optional: true, render: (x) => <span className="ops-cap">{fmtDay(x.eta, true)}</span> },
    { key: 'containers', header: 'Containers', optional: true, render: (x) => <span className="block" title={x.boxNos.join(', ') || undefined}><span className="mono block">{x.boxText || '—'}</span><span className="ops-cap block">{x.boxSub}</span></span> },
    { key: 'allocated', header: 'Boxes allocated', optional: true, hiddenByDefault: true, align: 'n', mono: true, render: (x) => (x.qty ? `${x.allocated ?? 0} of ${x.qty}` : '—') },
    { key: 'cro', header: 'CRO no.', optional: true, hiddenByDefault: true, mono: true, render: (x) => <span className="block" title={x.cros.join(', ') || undefined}>{x.cros.join(', ') || '—'}</span> },
    { key: 'agent', header: 'Agents', optional: true, hiddenByDefault: true, render: (x) => <span className="block">{x.agents.join(', ') || '—'}</span> },
    { key: 'depot', header: 'Depot', optional: true, hiddenByDefault: true, render: (x) => <span className="block">{x.depots.join(', ') || '—'}</span> },
    { key: 'status', header: 'Status', optional: true, render: (x) => <KlNvChip status={x.status} /> },
    { key: 'next', header: 'Next step', optional: true, keep: true, render: (x) => <span className="block">{x.next}</span> },
    ...(seesProfit ? [{ key: 'profit', header: 'Profit (Admin only)', optional: true, align: 'n' as const, render: (x: NvItem) => oneProfit ? <FinanceProfit p={x.dbId ? finProfit?.get(x.dbId) : undefined} /> : <ProfitCell p={profitOf(x)} noSlot={!slotted.missing && !!x.dbId && !slotted.has.has(x.dbId)} /> }] : []),
  ]

  // F185: a row is two short lines at most, and what is late is said once, as a mark beside the next step
  const isLate = (x: NvItem) => !nvIsDone(x.status) && !x.b.cancelled && x.status !== 'Hold' && ((['Booked', 'CRO issued', 'Empty out', 'Gated in', 'BL approved'].includes(x.status) && !!x.etd && x.etd.slice(0, 10) < today)
    || (['Sailed', 'BL released'].includes(x.status) && !!x.eta && x.eta.slice(0, 10) < today))
  if (like) {
    const put = (key: string, c: Partial<Column<NvItem>>) => { const i = columns.findIndex((x) => x.key === key); if (i >= 0) columns[i] = { ...columns[i], ...c } }
    put('booking', { render: (x) => <><span className="mono block whitespace-nowrap font-semibold">{x.ref}{x.isTest && <span className="ml-2 font-sans text-[12px] font-normal text-text-muted">test</span>}</span><span className="ops-cap block max-w-[13rem] truncate" title={x.customer}>{x.customer || 'No customer'}</span></> })
    put('hbl', { render: (x) => { const all = x.hbl.split(/,\s*/).filter(Boolean); return <span className="block whitespace-nowrap" title={x.hbl || undefined}>{all[0] ?? '—'}{all.length > 1 && <span className="ops-cap block font-sans">and {all.length - 1} more</span>}</span> } })
    put('route', { render: (x) => <><span className="block max-w-[12rem] truncate" title={`${x.pol || 'Not set'} to ${x.pod || 'Not set'}${x.fpod && x.fpod !== x.pod ? `, final ${x.fpod}` : ''}`}>{x.pol || 'Not set'} → {x.pod || 'Not set'}</span><span className="ops-cap block">{x.typeLabel}</span></> })
    put('vessel', { render: (x) => <><span className="block max-w-[12rem] truncate" title={x.vessel || undefined}>{x.vessel || '—'}</span><span className="ops-cap block max-w-[12rem] truncate">{x.line}</span></> })
    put('containers', { render: (x) => <span className="block" title={x.boxNos.join(', ') || undefined}><span className="mono block whitespace-nowrap">{x.boxText || '—'}</span><span className="ops-cap block whitespace-nowrap">{x.boxSub}</span></span> })
    put('next', { render: (x) => <span className="flex min-w-[8rem] max-w-[13rem] items-center gap-2"><span className="line-clamp-2 min-w-0">{x.next}</span>{isLate(x) && <span className="shrink-0"><Chip kind="customs">Late</Chip></span>}</span> })
  }
  const phoneCard = (x: NvItem) => (
    <button type="button" className="block w-full text-left" onClick={() => navigate(`/nvocc/${x.id}`)} aria-label={`Open ${x.ref}`}>
      <span className="flex items-center gap-2"><span className="mono text-[14px] font-semibold text-text">{x.ref}</span><span className="ml-auto shrink-0"><KlNvChip status={x.status} /></span></span>
      <span className="mt-0.5 block truncate text-[14px] font-medium text-text">{x.customer || 'No customer'}</span>
      <span className="mt-1 flex items-center gap-1.5 text-[13px] text-text-muted"><span className="min-w-0 truncate">{x.pol || 'No POL'}</span><ArrowRight size={13} className="shrink-0" aria-hidden="true" /><span className="min-w-0 truncate">{x.pod || 'No POD'}</span><span className="ml-auto shrink-0 whitespace-nowrap">{x.boxText}</span></span>
      <span className="mt-0.5 block text-[13px] tabular-nums text-text-muted">ETD {fmtDay(x.etd) || '—'} · ETA {fmtDay(x.eta) || '—'}</span>
      {x.next && !nvIsDone(x.status) && <span className="mt-1 flex items-center gap-2 border-t border-border pt-1.5 text-[13px] text-text"><span className="min-w-0 truncate">Next: {x.next}</span>{isLate(x) && <span className="ml-auto shrink-0"><Chip kind="customs">Late</Chip></span>}</span>}
    </button>
  )
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))?.name ?? 'Kinetic'
  const exportList = async () => {
    const name = show ? KL_SHOW[show].title : toclose ? 'To be closed' : view === 'arriving' ? 'Arriving this week' : NV_SCOPE_LABEL[scope]
    const money = seesProfit ? { unit: usd || oneProfit ? 'INR' : 'USD', slot: (x: NvItem) => (slotted.missing ? '' : x.dbId && slotted.has.has(x.dbId) ? 'Entered' : 'Not entered'),
      // one currency in the column: rupees at the saved rate, or dollars alone. A profit that leaves the slot out is not written as if it were whole
      profit: (x: NvItem) => { if (oneProfit) return (x.dbId ? finProfit?.get(x.dbId)?.profit : null) ?? null; const p = profitOf(x); if (!slotted.missing && !(x.dbId && slotted.has.has(x.dbId))) return null; return p.kind === 'inr' ? p.inr : p.kind === 'lines' && p.lines.length === 1 && p.lines[0][0] === 'USD' && !usd ? p.lines[0][1] : null } } : undefined
    const why = await downloadXlsx({ ...sheetBrand(company), ...nvBookingsSheet(list, { list: name, search: find.trim(), filters: chips.filter((c) => c.key !== 'scope').map((c) => c.label), status: (x) => nvStatusLabel(x.status), today, money }) }, `NVOCC bookings ${today}`)
    if (why) window.alert(why)
  }

  const csv = useMemo(() => list.map((x) => {
    const r: Record<string, string> = {
      Booking: x.ref, Customer: x.customer, Type: x.typeLabel, POL: x.pol, POD: x.pod, FPOD: x.fpod, 'Shipping line': x.line, Vessel: x.vessel,
      ETD: x.etd ? fmtDate(x.etd) : '', ETA: x.eta ? fmtDate(x.eta) : '', 'Cut-off': x.cutoff ? fmtDate(x.cutoff) : '', Containers: x.boxText,
      'Container nos.': x.boxNos.join(', '), 'HBL no.': x.hbl, 'CRO no.': x.cros.join(', '), Status: nvStatusLabel(x.status), 'Next step': x.next,
    }
    if (seesProfit) { const f = x.dbId ? finProfit?.get(x.dbId) : undefined; r.Profit = !oneProfit ? profitText(profitOf(x)) : !f ? '' : f.profit === null ? 'Not complete' : amt('INR', f.profit); if (!slotted.missing) r['Slot cost'] = x.dbId && slotted.has.has(x.dbId) ? 'Saved' : 'Not set' }
    return r
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [list, seesProfit, profit, usd, slotted, oneProfit, finProfit])

  const weekEnd = addDays(today, 7)
  return (
    <OpsPage title="NVOCC bookings"
      sub={<span data-testid="heading-counts">KLNVO series{testCount && !(admin && showTest) ? ' · test bookings not shown' : ''}</span>}
      actions={<>
        {view !== 'dsr' && view !== 'bl' && <button type="button" className="ops-btn" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters{nFilters ? ` (${nFilters})` : ''}</button>}
        {view !== 'dsr' && view !== 'bl' && <button type="button" className="ops-btn" onClick={() => void saveView()} title="The list opens with this tab, filters and sort next time">Set as my default</button>}
        {view !== 'dsr' && view !== 'bl' && (like
          ? canDownload && <button type="button" className="ops-btn" disabled={!list.length} onClick={() => void exportList()} data-own-excel data-testid="bookings-excel"><FileSpreadsheet size={14} aria-hidden="true" />Excel</button>
          : <CsvButton filename="nvocc-bookings" rows={csv} label="Export" />)}
        <button type="button" className="ops-btn ops-btn-primary" onClick={() => { setDraft(null); setFromEnquiry(null); setWizardOpen(true) }}>New NVOCC booking</button>
      </>}>
      {/* Siddharth, 21 Dec (match RKS): the counts sit in the hero as figures, like the RKS Bookings page; each opens its list */}
      {like ? <KlBookingsJourney active={stopNow} onOpen={openStop} blRed={blp.count?.red} n={{ open: unread ? undefined : counts.open, arriving15: klCounts?.arriving15, hold: unread ? undefined : counts.hold, sailing15: klCounts?.sailing15, bl: blp.error ? null : blp.count?.n, freedays: klCounts?.freedays, toclose: unread ? undefined : counts.toclose }} />
      : <InHero><HeroFigures testId="kl-nvocc-figures" items={[
        { label: 'Open bookings', value: unread ? undefined : counts.open, onClick: () => openCount('open') },
        { label: 'Arriving this week', value: unread ? undefined : counts.arriving, note: 'POD ETA in the next 7 days', onClick: () => openCount('arriving') },
        { label: 'On hold', value: unread ? undefined : counts.hold, tone: counts.hold ? 'warn' : undefined, onClick: () => openCount('hold') },
        { label: 'BL pending', value: blp.error ? '—' : blp.count?.n, note: blp.count?.red ? `${blp.count.red} red` : undefined, tone: blp.count?.red ? 'danger' : undefined, onClick: () => setView('bl') },
      ]} /></InHero>}
      <Tabs tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, n: v.id === 'bl' ? blp.count?.n : v.id === 'dsr' || loading ? undefined : v.id === 'all' ? counts.all : counts.arriving }))} value={view} onChange={setView} />
      {savedNote && <p className="ops-note">{savedNote}</p>}
      {st.missing && <p className="ops-note">Box-based status is not switched on yet. The status column shows the old milestone status until it is.</p>}
      {view === 'arriving' && <p className="ops-cap" data-testid="kl-arriving-rule">Open bookings not yet arrived whose POD ETA is in the next 7 days, {fmtDay(today)} to {fmtDay(weekEnd)}: the same bookings as Home's Arriving in 7 days.</p>}
      {water && view !== 'dsr' && view !== 'bl' && (
        <p className="ops-note flex flex-wrap items-center gap-2">
          Showing from Home: <span className="font-semibold">{NV_HOME_VIEWS.water}</span>
          <button type="button" className="ops-link ml-auto" onClick={clearWater}>Show all bookings</button>
        </p>
      )}

      {(show || toclose) && view !== 'dsr' && view !== 'bl' && (
        <p className="ops-note flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="booking-focus">
          <b className="font-semibold">{show ? KL_SHOW[show].title : 'To be closed'}{!loading && (toclose || showIds) ? ` (${list.length})` : ''}</b>
          <span className="min-w-0 flex-1 basis-60">{show ? showIds === null ? 'This list is not available for you, or could not be read just now.' : KL_SHOW[show].rule : 'Every container is back and the booking is not closed yet.'}</span>
          <button type="button" className="ops-link ml-auto min-h-6" onClick={clearWater}>Show all bookings</button>
        </p>
      )}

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
        <Card className={like ? 'rks-bookings' : ''}>
          <DataTable<NvItem>
            screen={SCREEN}
            columnsChooser
            phoneCards={like || undefined}
            phoneCard={like ? phoneCard : undefined}
            loading={loading || (!!show && showIds === undefined)}
            rows={list}
            rowKey={(x) => x.id}
            onRowClick={(x) => navigate(`/nvocc/${x.id}`)}
            rowHref={(x) => `/nvocc/${x.id}`} rowLabel={(x) => `Open ${x.ref}`}
            columns={columns}
            empty={!items.length && bookingsFailed ? { title: 'The bookings could not be read just now.', hint: 'This page tries again by itself.', action: <TryAgain again={fetchBookings} /> } : { art: 'ship', title: items.length ? 'No bookings in this view' : 'No NVOCC bookings yet', hint: nFilters || find.trim() ? 'Clear the filters or the search to see more.' : undefined }}
            pageSize={50}
            toolbar={<>
              <label className="relative min-w-[200px]">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
                <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={like ? 'Booking, BL, customer, consignee, vessel, container' : 'Booking, HBL, CRO, DO or container'} aria-label="Search NVOCC bookings" className="ops-input w-full pl-7" />
              </label>
              {view === 'all' && <label className="ops-cap flex items-center gap-2">Show
                <select className="ops-input" value={scope} onChange={(e) => setScope(e.target.value as NvScope)}>
                  {(['all', ...NV_SCOPES] as NvScope[]).map((k) => <option key={k} value={k}>{NV_SCOPE_LABEL[k]}</option>)}
                </select></label>}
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
              {admin && (
                <label className="ops-cap flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /> Show test bookings{testCount ? ` (${testCount})` : ''}
                </label>
              )}
            </>}
            toolbarEnd={nFilters > 0 || find.trim() ? <button type="button" className="ops-link text-[12px]" onClick={clearAll}>Clear all</button> : undefined}
          />
        </Card>
        {seesProfit && !loading && (
          <p className="ops-cap">{oneProfit ? `Profit (Admin only), without GST, the same figure as Finance. ${NV_PROFIT_RULE} "Not complete": a cost is not entered yet.` : usd
            ? `Profit (Admin only) in ₹ at the saved USD rate ₹${usd.rate.toLocaleString('en-IN')} of ${fmtDate(usd.date)}${anyLines ? '; other currencies on their own line' : ''}.`
            : 'Profit (Admin only): no saved USD rate, so each currency is on its own line.'}</p>
        )}
      </>}

      <NewBookingWizard open={wizardOpen} draft={draft} fromEnquiry={fromEnquiry} start={forCustomer}
        onClose={() => { setWizardOpen(false); setDraft(null); setFromEnquiry(null); setForCustomer(null); setDraftKey((k) => k + 1) }}
        onCreated={(id) => { setWizardOpen(false); setDraft(null); setFromEnquiry(null); setForCustomer(null); setDraftKey((k) => k + 1); navigate(`/nvocc/${id}`); playBooked('NVOCC booking created', 'bookings', id) }} />
    </OpsPage>
  )
}
