import { compareEta, keptSort } from '../../lib/etaOrder'
import { partyPick } from '../../lib/partyPick'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { replay } from '../../lib/motionKit'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { isKineticCompany, useCompanyKind } from '../../lib/company'
import { RksBookingWizard } from '../ff/RksBookingWizard'
import { DraftBookings, loadDraft, type BookingDraft } from '../ff/DraftBookings'
import { Card, Chip, OpsPage, Skel, Tabs } from './ui'
import { DataTable, type Column } from '../ui/DataTable'
import {
  AHEAD_DAYS, arrivingNextDays, arrivingThisWeek, sailingThisWeek, weekOf, chipOf, isLive, lineBookingPending, loadAtRisk, loadBookings, loadDocsIncomplete, loadPortCodes, loadSteps, loadTicks, notUpdated7, progressOf,
  type ChipKind, type OpsBooking, type Step, type TickMap, visibleSteps, portCode, vesselVoyage,
} from './data'
import { lateText, nextActionText, stepCount } from '../../lib/stepProgress'
import { addDays, fmtDay, isoDay, plural, todayIso } from './format'
import { pushRecent } from './recent'
import { OpsDsr } from './OpsDsr'
import { OpsBlPending } from './OpsBlPending'
import { OpsReleaseHold } from './OpsReleaseHold'
import { FOCUS, KL_FOCUS } from './bookingFocus'
import { useFeature } from '../../lib/features'
import { OpsExportBlRelease } from './OpsExportBlRelease'
import { loadExportBlRelease } from '../../lib/exportBlRelease'
import { loadReleaseHold, type ReleaseHoldRow } from '../../lib/releaseHold'
import { loadBlPending, type BlPendingRow } from '../../lib/blPending'
import { OpsBookingsJourney, type JourneyKey } from './OpsBookingsJourney'
import { loadOdexDue, useOdexFiling } from './OdexFiling'
import { ODEX_LEAD_DAYS, odexLateWords } from '../../lib/odexFiling'
import { blLeftOut, loadBlNotIn, useBlNotIn, useBlRows } from './BlNotIn'
import { BL_SHOW_DAYS, sailWords } from '../../lib/blNotIn'
import { playBooked } from '../../lib/moments'
import { DateRangePick, MultiPick, TypeToggle, type PickOption } from './OpsFilterBar'
import { holdLine } from '../../lib/holdReasons'
import { findsBooking } from '../../lib/simpleBookings'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { bookingsSheet } from '../../lib/bookingsSheet'
import { useAuthStore } from '../../store/useAuthStore'
import { ArrowRight, FileSpreadsheet, Search } from 'lucide-react'
import { bookingDraftFrom, loadEnquiry } from '../../lib/enquiries'
import { entryGet, entrySet, isReturning, useBackState } from '../../lib/backState'

/**
 * 04 Bookings (T2). One list with views, filters, a columns chooser and a saved view per person. 50 rows a page (final decisions 14 Dec),
 * POD ETA first (Siddharth, 31 Dec) unless the person saved another sort. Test bookings never reach the list (loadBookings leaves them out). Profit is a column for an Admin only, and
 * the profit query is sent only for an Admin.
 */

// 14 Dec (Ameya): "All" shows every booking of every status (open, on hold, closed, cancelled).
// Final decisions 14 Dec (Siddharth): the list opens on "All open"; closed bookings stay hidden until someone picks them. Everyone owns every
// booking, so "Mine" is gone (a view saved on Mine opens on All open). "Not updated in 7 days" and "On hold" come over from the Tracker page.
type Scope = 'all' | 'open' | 'risk' | 'hold' | 'stale' | 'closed'
// Default stays "All" (every booking, Ameya 14 Dec ffa6b3d, later than the walkthrough's "All open"); "All open" is one pick away
const DEFAULT_SCOPE: Scope = 'all'
// RKS change 11 (19 Dec): 'bl' is the BL pending list (RKS only)
// 19 Dec (Ameya): 'line' is Booking pending, live sea bookings with no line booking number yet (RKS only)
// SQL 2130 (19 Dec): 'release' is Release BL / on hold, arrived imports still waiting on their release BL (RKS only)
// 23 Dec (Siddharth): 'arriving30' is Arriving with a 30 day window
type View = 'all' | 'arriving' | 'arriving30' | 'sailing' | 'dsr' | 'bl' | 'release' | 'exprelease' | 'line' | 'odex' | 'nobl'
type Sort = 'newest' | 'oldest' | 'eta' | 'ref'
// 12 Dec (Ameya): one slim row of filter buttons, several choices per filter. The booking party and the customer are one field on the
// booking, so they are one filter, "Booking party / Customer", listing the parties by their Parties name. Views saved before carry
// single values (the old Customer filter held a name); normFilters reads them.
// 22 Dec (Siddharth: "why cant we search bookings using the shipper name"): Shipper is a filter too, listing the shipper names on the bookings.
type MultiKey = 'party' | 'shipper' | 'pol' | 'pod' | 'status' | 'agent' | 'line'
interface Filters { type: '' | 'Import' | 'Export'; party: string[]; shipper: string[]; pol: string[]; pod: string[]; status: string[]; agent: string[]; line: string[]; etaFrom: string; etaTo: string }
interface SavedView { view: View | Scope; filters: Filters; sort: Sort; scope?: Scope; /** the order was kept after POD ETA became the default (31 Dec) */ picked?: boolean }
const SCOPES: Scope[] = ['open', 'risk', 'hold', 'stale', 'closed']

// 12 Dec (Siddharth 4 + 11): Mine, At risk, On hold and Closed are filters on All, not tabs.
const VIEWS: { id: View; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'arriving', label: 'Arriving, next 15 days' }, { id: 'arriving30', label: 'Arriving, next 30 days' }, { id: 'sailing', label: 'Sailing, next 15 days' }, { id: 'dsr', label: 'DSR view' }, { id: 'bl', label: 'BL pending' }, { id: 'release', label: 'Release BL / on hold' }, { id: 'exprelease', label: 'Export BL: awaiting customer release' }, { id: 'line', label: 'Booking pending' }, { id: 'odex', label: 'To be filed on Odex' }, { id: 'nobl', label: 'HBL or MBL not received' }]
/** Tabs only RKS has (Kinetic builds its own BL pending; Booking pending reads RKS's Line booking no. field). */
const RKS_ONLY: View[] = ['bl', 'release', 'exprelease', 'line', 'odex', 'nobl', 'sailing', 'arriving30']
const SCOPE_LABEL: Record<Scope, string> = { all: 'All', open: 'All open', risk: 'At risk', hold: 'On hold', stale: 'Not updated in 7 days', closed: 'Closed' }
const STATUS: { id: ChipKind; label: string }[] = [
  { id: 'booked', label: 'Booked' }, { id: 'transit', label: 'On board' }, { id: 'arrived', label: 'Arrived' },
  { id: 'customs', label: 'At customs' }, { id: 'delivered', label: 'Delivered or closed' }, { id: 'hold', label: 'On hold' },
]
const EMPTY: Filters = { type: '', party: [], shipper: [], pol: [], pod: [], status: [], agent: [], line: [], etaFrom: '', etaTo: '' }
const MULTI: MultiKey[] = ['party', 'shipper', 'pol', 'pod', 'status', 'agent', 'line']
const MULTI_LABEL: Record<MultiKey, string> = { party: 'Customer', shipper: 'Shipper', pol: 'POL', pod: 'POD', status: 'Status', agent: 'Agent', line: 'Line' }
const SCREEN = 't2-bookings'
const VIEW_NAME = '__view__'
// Siddharth (21 Dec): the view, filters, sort and Show kept per history step, so Back (or a reload) opens the list exactly as it was left
const SESSION_KEY = 't2-bookings-state'
/** A view a remembered list may come back on (RKS-only views only at RKS). */
const isViewId = (v: unknown, rks: boolean): boolean => VIEWS.some((x) => x.id === v) && (rks || !RKS_ONLY.includes(v as View))
const SORT_LABEL: Record<Sort, string> = { ref: 'Newest first', newest: 'Newest first', oldest: 'Oldest first', eta: 'POD ETA, soonest first' }
/** Reads a scope from a link or a saved view; "mine" (removed 14 Dec) reads as the default. */
const toScope = (v: unknown): Scope | null => (v === 'mine' ? DEFAULT_SCOPE : typeof v === 'string' && (v === 'all' || SCOPES.includes(v as Scope)) ? v as Scope : null)
/** Admin test 12 Dec: "Newest first" followed the time a row was saved, and bookings saved in a batch or later came out of order
 * (44, 26, 24, 27, 16, 42). Newest and oldest now go by the booking number itself. A saved "ref" sort (booking no., biggest first) is the same as Newest. */
const isSort = (v: unknown): v is Sort => typeof v === 'string' && v in SORT_LABEL
const normSort = (v: Sort): Sort => (v === 'ref' ? 'newest' : v)
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : typeof v === 'string' && v ? [v] : [])
/** Reads a saved or remembered filter set, new (lists) or old (one value each; the old "customer" was the booking party). */
function normFilters(x: unknown): Filters {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  return {
    type: o.type === 'Import' || o.type === 'Export' ? o.type : '',
    party: arr('party' in o ? o.party : o.customer),
    shipper: arr(o.shipper), pol: arr(o.pol), pod: arr(o.pod), status: arr(o.status), agent: arr(o.agent), line: arr(o.line),
    etaFrom: typeof o.etaFrom === 'string' ? o.etaFrom : '', etaTo: typeof o.etaTo === 'string' ? o.etaTo : '',
  }
}
/** The value a booking holds for one filter (names compared without case or extra spaces) and how that value reads. */
function keyOf(b: OpsBooking, k: MultiKey): string {
  switch (k) {
    case 'party': return b.partyId ? `id:${b.partyId}` : b.customerKey
    case 'shipper': return b.shipper.toLowerCase().replace(/\s+/g, ' ')
    case 'status': return chipOf(b).kind
    default: return b[k] ?? ''
  }
}
function labelOf(b: OpsBooking, k: MultiKey): string {
  switch (k) {
    case 'party': return b.partyName || b.customer
    case 'status': { const kind = chipOf(b).kind; return STATUS.find((x) => x.id === kind)?.label ?? kind }
    default: return b[k] ?? ''
  }
}
// 12 Dec (Ameya): booking numbers biggest first (RKSF2627000048 before RKSF2627000001), digits compared as numbers
/** The booking number as a number: the last run of digits in the ref (RKSF2627000036 → 2627000036), compared by length then digit by digit. */
const refDigits = (ref: string): string => (ref.match(/(\d+)\D*$/)?.[1] ?? '').replace(/^0+(?=\d)/, '')
const compareRefAsc = (a: string, b: string): number => {
  const x = refDigits(a), y = refDigits(b)
  if (x && y && x !== y) return x.length - y.length || (x < y ? -1 : 1)
  if (!x !== !y) return x ? 1 : -1
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}
/** Final decisions 14 Dec (Siddharth): "organise it by the dates we add it". Newest goes by the time each booking was added, to the minute;
 * bookings bulk-imported together share one added time, so among those the booking number decides, biggest first. */
const addedMinute = (b: { created: string }) => {
  const t = Date.parse(b.created)
  return Number.isFinite(t) ? Math.floor(t / 60000) : 0
}
const byAddedDesc = (a: { ref: string; created: string }, b: { ref: string; created: string }) => addedMinute(b) - addedMinute(a) || compareRefAsc(b.ref, a.ref)
const byAddedAsc = (a: { ref: string; created: string }, b: { ref: string; created: string }) => addedMinute(a) - addedMinute(b) || compareRefAsc(a.ref, b.ref)

/** The rule of each view and Show choice: the list, its figures and the number beside a saved view all use it. */
function bookingInView(b: OpsBooking, v: View | Scope, risk: Map<string, unknown>, odexBy: Map<string, unknown>, blBy: Map<string, unknown>): boolean {
  switch (v) {
    case 'all': return true
    case 'open': return !b.closed
    case 'arriving': return arrivingThisWeek(b)
    case 'arriving30': return arrivingNextDays(b, todayIso(), 30)
    case 'sailing': return sailingThisWeek(b)
    case 'line': return lineBookingPending(b)
    case 'odex': return odexBy.has(b.id)
    case 'nobl': return blBy.has(b.id)
    case 'risk': return isLive(b) && risk.has(b.id)
    case 'hold': return b.onHold && !b.closed
    case 'stale': return notUpdated7(b)
    case 'closed': return b.closed
    default: return true
  }
}

function passesFilters(b: OpsBooking, f: Filters): boolean {
  return (!f.type || b.type === f.type)
    // a party picked in a view saved before is a name, so it also matches the booking's party name
    && MULTI.every((k) => !f[k].length || f[k].includes(keyOf(b, k)) || (k === 'party' && f.party.includes(b.customerKey)))
    && (!f.etaFrom || (isoDay(b.eta) ?? '') >= f.etaFrom)
    && (!f.etaTo || ((isoDay(b.eta) ?? '9999') <= f.etaTo))
}

/** My Views: how many bookings a saved view of this list holds now. The lists with a page of their own (DSR, BL pending, Release) have no number here. */
export async function countBookingsView({ search, kept }: { search: string; kept: Record<string, unknown> }): Promise<number | null> {
  const s = kept[SESSION_KEY] as Partial<SavedView & { docsOnly: boolean; q: string }> | undefined, p = new URLSearchParams(search)
  const view = s?.view as View | undefined
  if (!s || !view || ['dsr', 'bl', 'release', 'exprelease'].includes(view)) return null
  const kl = isKineticCompany(), focus = kl ? KL_FOCUS[p.get('only') ?? p.get('view') ?? ''] : FOCUS[p.get('only') ?? '']
  const scope = toScope(s.scope) ?? DEFAULT_SCOPE, f = normFilters(s.filters), stage = p.get('stage'), q = s.q ?? ''
  const rows = await loadBookings()
  const [risk, odex, ids, docs, noBl] = await Promise.all([
    scope === 'risk' ? loadAtRisk() : new Map<string, string[]>(), view === 'odex' ? loadOdexDue() : null, focus?.ids ? focus.ids(rows) : null, s.docsOnly ? loadDocsIncomplete(rows.filter(isLive)) : null, view === 'nobl' ? loadBlNotIn(rows) : null])
  if ((view === 'odex' && !odex) || (view === 'nobl' && !noBl) || (focus?.ids && !ids)) return null // not read just now
  const blBy = new Map((noBl?.rows ?? []).map((r) => [r.b.id, r]))
  const odexBy = new Map((odex?.rows ?? []).map((r) => [r.id, r]))
  return rows.filter((b) => bookingInView(b, view === 'all' ? scope : view, risk, odexBy, blBy) && (!docs || (docs.has(b.id) && isLive(b)))
    && (!focus || (focus.test ? focus.test(b) : !ids || ids.has(b.id))) && (!q.trim() || findsBooking(b, q)) && (!stage || (isLive(b) && chipOf(b).kind === stage)) && passesFilters(b, f)).length
}

export function OpsBookings() {
  // K-F58 (Kinetic audit): Kinetic's list is named after its menu item; RKS keeps "Bookings"
  // Kinetic wording (18 Dec tidy-up): "Freight forwarding" for the area, "freight job" for one booking
  const klCo = useCompanyKind() === 'kinetic'
  const rks = useFeature('booking_lists') // F166, F179, F185: the search box, the Excel button, short phone cards and calmer rows: RKS, and Kinetic by its switch (C5)
  const rksCo = useCompanyKind() !== 'fedrex' // Kinetic's freight jobs list too (21 Dec, match RKS)
  const pageTitle = klCo ? 'Freight forwarding' : 'Bookings'
  const navigate = useNavigate()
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
    const enq = params.get('fromEnquiry')
    const kept = params.get('draft') // the form was refreshed for a new version: the same draft opens again
    if (kept) { drop('draft'); void loadDraft(kept).then((d) => { if (d) { setDraft(d); setWizardOpen(true) } }) }
    else if (a) { setAgentPrefill(a); setWizardOpen(true); drop('newAgent') }
    else if (params.get('new') === '1') {
      // the search's "New booking for <customer>" (?new=1&party=<id>) fills the customer in
      const party = params.get('party')
      drop('new', 'party')
      if (!party) setWizardOpen(true)
      else void partyPick(party).then((customer) => { if (customer) setDraft({ id: '', title: '', step: 1, payload: { customer }, created_by_name: null, updated_at: '' }); setWizardOpen(true) })
    }
    else if (enq) {
      // RKS change 6 (19 Dec): Convert to booking on an enquiry (Admin only) opens New booking filled from it
      drop('fromEnquiry')
      void loadEnquiry(enq).then((e) => {
        if (!e) return
        setDraft({ id: '', title: '', step: 1, payload: bookingDraftFrom(e), created_by_name: null, updated_at: '' })
        setWizardOpen(true)
      })
    }
  }, [params, setParams])

  // the person's saved view; with none, everyone starts on All (Ameya 14 Dec)
  const fromUrl = params.get('view') as View | Scope | 'docs' | 'mine' | null
  // what this history step last showed (Back, Forward or a reload): it wins over the link and the saved view
  const [remembered] = useState<(SavedView & { docsOnly?: boolean; q?: string }) | null>(() => (isReturning() ? entryGet<SavedView & { docsOnly?: boolean; q?: string }>(SESSION_KEY) ?? null : null))
  const [view, setView] = useState<View>(remembered && isViewId(remembered.view, rksCo) ? remembered.view as View : fromUrl === 'arriving' || fromUrl === 'dsr' || ((fromUrl === 'bl' || fromUrl === 'release' || fromUrl === 'exprelease' || fromUrl === 'line' || fromUrl === 'odex' || fromUrl === 'nobl' || fromUrl === 'sailing' || fromUrl === 'arriving30') && rksCo) ? fromUrl : 'all')
  // RKS change 11: the BL pending count on its tab (the list itself loads in OpsBlPending)
  // 20 Dec (Bookings count cards): the rows are kept, not just the count, so the hero's cards can say how many have arrived or are late
  const [blRows, setBlRows] = useState<BlPendingRow[] | undefined>(undefined)
  useEffect(() => { if (rksCo) void loadBlPending().then((r) => { if (!r.error) setBlRows(r.rows) }) }, [rksCo])
  const [releaseRows, setReleaseRows] = useState<ReleaseHoldRow[] | undefined>(undefined)
  useEffect(() => { if (rksCo) void loadReleaseHold().then((r) => { if (!r.error) setReleaseRows(r.rows) }) }, [rksCo])
  // Ameya (21 Dec): imports to be filed on Odex, from 11 days before ETA at POD until "Filed on Odex" is ticked (hero card, RKS only)
  const odexDue = useOdexFiling(rksCo)
  const blN = blRows?.length
  const releaseN = releaseRows?.length
  // Siddharth, 21 Dec (SQL 2432): open exports the customer has not released the BL for
  const [expRelN, setExpRelN] = useState<number | undefined>(undefined)
  useEffect(() => { if (rksCo) void loadExportBlRelease().then((r) => { if (!r.error) setExpRelN(r.rows.length) }) }, [rksCo])
  const onExpRelCount = useCallback((n: number) => setExpRelN(n), [])
  // stable, so the lists do not reload on every render (their load depends on onCount)
  const onBlCount = useCallback((_n: number, r: BlPendingRow[]) => setBlRows(r), [])
  const onReleaseCount = useCallback((_n: number, r: ReleaseHoldRow[]) => setReleaseRows(r), [])
  const [scope, setScope] = useState<Scope>((remembered ? toScope(remembered.scope) : null) ?? toScope(fromUrl) ?? DEFAULT_SCOPE)
  const [docsOnly, setDocsOnly] = useState(remembered ? !!remembered.docsOnly : fromUrl === 'docs')
  const [filters, setFilters] = useState<Filters>(() => (remembered ? normFilters(remembered.filters) : EMPTY))
  const [sort, setSort] = useState<Sort>(() => (remembered && isSort(remembered.sort) ? normSort(remembered.sort) : 'eta'))
  const [q, setQ] = useState(remembered?.q ?? '')
  const [savedNote, setSavedNote] = useState('')
  useEffect(() => {
    // a page the person came back to already shows what it showed (above); the saved view is only for a fresh open
    if (remembered) return
    void Promise.resolve(supabase.from('saved_filters').select('config').eq('screen', SCREEN).eq('name', VIEW_NAME).maybeSingle()).then(({ data }) => {
      const v = data?.config as SavedView | undefined
      if (!v) return
      const counted = (!klCo && (!!params.get('only') || fromUrl === 'docs')) || !!focus // F168: a list opened from a Home figure holds all it counts, never less because of a saved filter
      if (!fromUrl && !counted) {
        const asScope = v.view === 'arriving' || v.view === 'arriving30' || v.view === 'sailing' || v.view === 'dsr' || v.view === 'bl' || v.view === 'release' || v.view === 'exprelease' || v.view === 'line' || v.view === 'odex' || v.view === 'nobl' ? null : toScope(v.view)
        if (asScope && v.view !== 'all') { setView('all'); setScope(asScope) }
        else if (v.view && (!RKS_ONLY.includes(v.view as View) || rksCo)) { setView(v.view as View); const sc = toScope(v.scope); if (sc) setScope(sc) }
      }
      if (v.filters && !remembered && !counted) setFilters(normFilters(v.filters))
      const kept = isSort(v.sort) ? keptSort({ sort: normSort(v.sort), picked: v.picked }) : undefined
      if (kept && !remembered) setSort(kept)
    }, () => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    entrySet(SESSION_KEY, { view, filters, sort, scope, docsOnly, q })
  }, [view, filters, sort, scope, docsOnly, q])
  const saveView = async () => {
    const config: SavedView = { view, filters, sort, scope, picked: true }
    const { error } = await supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config }, { onConflict: 'user_id,tenant_id,screen,name' })
    setSavedNote(error ? 'Could not save the view.' : 'View saved. It opens like this next time.')
    window.setTimeout(() => setSavedNote(''), 4000)
  }
  // the sort is saved per person as soon as it changes
  const changeSort = (s: Sort) => {
    setSort(s)
    void supabase.from('saved_filters').upsert({ screen: SCREEN, name: VIEW_NAME, config: { view, filters, sort: s, scope, picked: true } }, { onConflict: 'user_id,tenant_id,screen,name' }).then(() => undefined)
  }

  // data: bookings, steps, port codes, at-risk; profit only for an Admin
  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [steps, setSteps] = useState<Step[]>([])
  const [codes, setCodes] = useState<Map<string, string>>(new Map())
  const [risk, setRisk] = useState<Map<string, string[]>>(new Map())
  const [docs, setDocs] = useState<Set<string> | null>(null)
  const [ticks, setTicks] = useState<TickMap>(new Map())
  const [err, setErr] = useState('')
  // 59: same step list as the booking page (invoicing steps only for those who may see them), so the counts agree.
  // Admin test 12 Dec: the key is rb.lifecycle.invoice_steps.view, the one ff_steps_for checks; the bare key matched nothing, so the list
  // left the 5 invoicing steps out for everyone and said "Step 1 of 22" where the booking said "Step 1 of 27".
  const access = useAccess()
  const seesRisk = access.can('rb.at_risk.view') // audit F182: staff were offered At risk, which always came up empty for them
  const seeInvoiceSteps = access.can('rb.lifecycle.invoice_steps.view')
  const mayNew = access.can(klCo ? 'kbookings.ff_new.use' : 'bookings.new.use')
  const mayExport = access.can(klCo ? 'kbookings.ff_export.use' : 'bookings.export.use')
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

  const stageOnly = params.get('stage')
  // F168: a Home figure opens only the bookings it counts, with its rule above the list
  // Kinetic has the same words in ?view= (C5, SQL 3688)
  const focusKey = params.get('only') ?? (klCo ? params.get('view') ?? '' : ''), focus = !rksCo || (klCo && !rks) ? undefined : klCo ? KL_FOCUS[focusKey] : FOCUS[focusKey]
  const [focusIds, setFocusIds] = useState<Set<string> | null | undefined>(undefined)
  useEffect(() => {
    if (!focus?.ids || !rows) return
    let live = true
    setFocusIds(undefined)
    void focus.ids(rows).then((s) => { if (live) setFocusIds(s) }, () => { if (live) setFocusIds(null) })
    return () => { live = false }
  }, [focus, rows])
  const inFocus = (b: OpsBooking) => !focus || (focus.test ? focus.test(b) : !focusIds || focusIds.has(b.id))

  // Siddharth, 22 Dec: the Odex number opens its own list, the same bookings the number counts (lib/odexFiling.ts)
  // Siddharth, 28 Dec: HBL or MBL not received, the same bookings the card on Home counts
  const noBlDue = useBlNotIn(rows, rksCo), blBy = useBlRows(noBlDue)
  const odexBy = useMemo(() => new Map((odexDue?.rows ?? []).map((r) => [r.id, r])), [odexDue])
  const inView = (b: OpsBooking, v: View | Scope) => bookingInView(b, v, risk, odexBy, blBy)
  const counts = useMemo(() => {
    const m = new Map<View | Scope, number>()
    for (const v of ['all', 'open', 'arriving', 'arriving30', 'sailing', 'hold', 'line'] as const) m.set(v, (rows ?? []).filter((b) => inView(b, v)).length)
    return m
  }, [rows, risk]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const f = filters
    const out = (rows ?? []).filter((b) => inView(b, view === 'all' ? scope : view)
      && (!docsOnly || !docs || (docs.has(b.id) && isLive(b)))
      && inFocus(b)
      && (!rks || !q.trim() || findsBooking(b, q))
      && (!stageOnly || (isLive(b) && chipOf(b).kind === stageOnly)) // final decisions (Home): a Bookings by stage bar opens the list at that stage
      && passesFilters(b, f))
    const by: Record<Sort, (a: OpsBooking, b: OpsBooking) => number> = {
      newest: byAddedDesc,
      oldest: byAddedAsc,
      eta: (a, b) => compareEta(a.eta, b.eta) || byAddedDesc(a, b),
      ref: byAddedDesc,
    }
    return out.sort(by[sort])
  }, [rows, view, scope, filters, sort, risk, docsOnly, docs, stageOnly, odexBy, blBy, focus, focusIds, q, rks]) // eslint-disable-line react-hooks/exhaustive-deps

  // the choices each filter offers come from the bookings in this view (never a master list), with how many each
  const viewRows = useMemo(() => (rows ?? []).filter((b) => inView(b, view === 'all' ? scope : view)), [rows, view, scope, risk, odexBy, blBy]) // eslint-disable-line react-hooks/exhaustive-deps
  const options = useMemo(() => {
    const out = {} as Record<MultiKey, PickOption[]>
    for (const k of MULTI) {
      const m = new Map<string, PickOption>()
      // Bug list 13 Dec #2 (retest): each count follows the other filters already chosen (type, ETA and the other lists), not this list's own ticks.
      const f = filters
      for (const b of viewRows) {
        if (f.type && b.type !== f.type) continue
        if (f.etaFrom && (isoDay(b.eta) ?? '') < f.etaFrom) continue
        if (f.etaTo && (isoDay(b.eta) ?? '9999') > f.etaTo) continue
        if (!MULTI.every((o) => o === k || !f[o].length || f[o].includes(keyOf(b, o)) || (o === 'party' && f.party.includes(b.customerKey)))) continue
        const v = keyOf(b, k)
        if (!v) continue
        const e = m.get(v) ?? { value: v, label: labelOf(b, k), n: 0 }
        e.n = (e.n ?? 0) + 1
        m.set(v, e)
      }
      // a ticked choice stays listed even when this view holds none of it, so it can be unticked
      for (const v of filters[k]) if (!m.has(v)) m.set(v, { value: v, label: k === 'status' ? (STATUS.find((x) => x.id === v)?.label ?? v) : v, n: 0 })
      out[k] = k === 'status' ? STATUS.filter((x) => m.has(x.id)).map((x) => m.get(x.id)!) : [...m.values()].sort((a, b) => a.label.localeCompare(b.label))
    }
    return out
  }, [viewRows, filters])
  const [showFilters, setShowFilters] = useBackState('t2-bookings.showFilters', !window.matchMedia('(max-width: 767px)').matches) // a phone starts with the list; Filters opens them (Siddharth, 23 Dec)
  // staff sweep 12 Dec: Show (Mine, At risk, ...) narrows the list too, so it counts as a filter and gets a chip. Staff open on Mine, and the
  // page said "All 50" with 7 rows and "Filters (1)" with only Import shown, with nothing saying why 43 bookings were missing.
  const nFilters = MULTI.reduce((n, k) => n + filters[k].length, 0) + (filters.type ? 1 : 0) + (filters.etaFrom || filters.etaTo ? 1 : 0) + (scope !== DEFAULT_SCOPE ? 1 : 0)
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(scope !== DEFAULT_SCOPE ? [{ key: 'scope', label: `Show: ${SCOPE_LABEL[scope]}`, remove: () => setScope(DEFAULT_SCOPE) }] : []),
    ...(filters.type ? [{ key: 'type', label: filters.type, remove: () => setFilters({ ...filters, type: '' }) }] : []),
    ...MULTI.flatMap((k) => filters[k].map((v) => ({
      key: `${k}:${v}`, label: `${MULTI_LABEL[k]}: ${options[k].find((o) => o.value === v)?.label ?? v}`,
      remove: () => setFilters({ ...filters, [k]: filters[k].filter((x) => x !== v) }),
    }))),
    ...(filters.etaFrom || filters.etaTo ? [{ key: 'eta', label: `ETA: ${filters.etaFrom ? fmtDay(filters.etaFrom) : 'any'} to ${filters.etaTo ? fmtDay(filters.etaTo) : 'any'}`, remove: () => setFilters({ ...filters, etaFrom: '', etaTo: '' }) }] : []),
  ]
  const clearAll = () => { setFilters(EMPTY); setScope(DEFAULT_SCOPE) }
  // the counts under the heading open the list with that filter
  const leaveFocus = () => { if (params.has('only') || (klCo && focus)) setParams((p) => { const n = new URLSearchParams(p); n.delete('only'); if (klCo) n.delete('view'); return n }, { replace: true }) }
  const openCount = (to: 'open' | 'arriving' | 'hold') => {
    setDocsOnly(false); leaveFocus()
    if (to === 'arriving') { setView('arriving'); return }
    setView('all'); setScope(to)
  }
  // the hero's count cards: which one is showing, and opening one
  const journeyActive: JourneyKey | null = view === 'bl' || view === 'release' || view === 'line' || view === 'odex' || view === 'arriving' ? view
    : view === 'all' && (scope === 'open' || scope === 'hold') ? scope : null
  const openJourney = (k: JourneyKey) => {
    if (k === 'open' || k === 'arriving' || k === 'hold') { openCount(k); return }
    setDocsOnly(false); leaveFocus(); setView(k)
  }
  const hrefOf = (b: OpsBooking) => `/freight/${b.id}${view === 'odex' ? '?tab=lifecycle' : view === 'nobl' ? '?tab=documents' : ''}`
  const open = (b: OpsBooking) => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(hrefOf(b)) }

  const columns: Column<OpsBooking>[] = [
    { key: 'booking', header: klCo ? 'Job no. and customer' : 'Booking no. and customer', render: (b) => <>
      <span className="mono block font-medium">{b.ref}</span>
      <span className="ops-cap block" title={b.customer}>{b.customer || '—'}</span></> },
    // Admin test 12 Dec: the HBL number has its own column (it was only on DSR > Customer sheet; 07kij9 changed that sheet, never this list).
    // Always shown, not in the Columns chooser, so a column choice saved before today cannot hide it.
    { key: 'hbl', header: 'HBL no.', mono: true, render: (b) => <span className="block" title={b.hbl || undefined}>{b.hbl || '—'}</span> },
    // 12 Dec (Siddharth 1 + 15): port codes only, with the Import / Export tag as a soft pill, a muted colour each.
    { key: 'route', header: 'Route', optional: true, render: (b) => <>
      <span className="mono block" title={`${b.pol || '—'} to ${b.pod || '—'}`}>{portCode(codes, b.polId, b.pol) || b.pol || '—'} → {portCode(codes, b.podId, b.pod) || b.pod || '—'}</span>
      {b.type && <span className={`mt-0.5 inline-block rounded-full px-2 py-px text-[11px] font-medium ${b.type === 'Import' ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : 'bg-violet-500/10 text-violet-700 dark:text-violet-300'}`}>{b.type}</span>}</> },
    // 12 Dec (Siddharth 14): Vessel, ETD (POL) and ETA (POD) are three columns.
    { key: 'vessel', header: 'Vessel', optional: true, render: (b) => <span className="block">{vesselVoyage(b.vessel, b.voyage) || '—'}</span> },
    { key: 'etd', header: 'ETD (POL)', optional: true, render: (b) => <span className="ops-cap">{fmtDay(b.etd, true)}</span> },
    { key: 'eta', header: 'ETA (POD)', optional: true, render: (b) => <span className="ops-cap">{fmtDay(b.eta, true)}</span> },
    { key: 'containers', header: 'Containers', optional: true, align: 'n', mono: true,
      render: (b) => <span title={b.containerNos.join(', ') || undefined}>{b.sizeType || b.containers || '—'}</span> },
    { key: 'status', header: 'Status', optional: true, render: (b) => { const chip = chipOf(b); return <>
      <Chip kind={chip.kind} title={b.onHold ? holdLine(b.holdReason) : risk.get(b.id)?.join(', ')}>{chip.label}</Chip>
      {risk.has(b.id) && !b.closed && <span className="ops-cap ops-danger block">At risk</span>}</> } },
    { key: 'next', header: 'Next step', optional: true, keep: true, render: (b) => b.closed ? <span className="ops-cap">Closed {fmtDay(b.closedAt, true)}</span>
      : (() => { const pr = progressOf(b, shownSteps, ticks); return <>
        <span className="block">{nextActionText(pr)}</span>
        {pr.of > 0 && <span className="mt-0.5 flex items-center gap-1.5" title={stepCount(pr.at, pr.of)}>
          {/* final decisions 14 Dec: a progress bar, kept very small */}
          <span className="block h-1 w-14 overflow-hidden rounded-full bg-border" aria-hidden>
            <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round((Math.min(pr.at, pr.of) / pr.of) * 100)}%` }} />
          </span>
          <span className="ops-cap mono">{stepCount(pr.at, pr.of)}</span></span>}
        {notUpdated7(b) && <span className="ops-cap ops-warn block">{lateText(pr.nextName)}</span>}</> })() },
  ]
  // F185: at RKS a row is two short lines at most: one line for the route, one for the containers, and the late step said once, as a mark beside its name
  if (rks) {
    const put = (key: string, c: Partial<Column<OpsBooking>>) => { const i = columns.findIndex((x) => x.key === key); columns[i] = { ...columns[i], ...c } }
    put('booking', { render: (b) => <><span className="mono block whitespace-nowrap font-semibold">{b.ref}</span><span className="ops-cap block max-w-[13rem] truncate" title={b.customer}>{b.customer || 'No customer'}</span></> })
    put('route', { render: (b) => <><span className="mono block whitespace-nowrap" title={`${b.pol || '—'} to ${b.pod || '—'}`}>{portCode(codes, b.polId, b.pol) || b.pol || '—'} → {portCode(codes, b.podId, b.pod) || b.pod || '—'}</span><span className="ops-cap block">{b.type}</span></> })
    put('vessel', { render: (b) => <span className="line-clamp-2 min-w-[8.5rem] max-w-[13rem]" title={vesselVoyage(b.vessel, b.voyage)}>{vesselVoyage(b.vessel, b.voyage) || '—'}</span> })
    put('containers', { render: (b) => <span className="whitespace-nowrap" title={b.containerNos.join(', ') || undefined}>{b.sizeType || b.containers || '—'}</span> })
    put('next', { render: (b) => {
      if (b.closed) return <span className="ops-cap">Closed {fmtDay(b.closedAt, true)}</span>
      const pr = progressOf(b, shownSteps, ticks), late = notUpdated7(b)
      return <span className="flex min-w-[11.5rem] max-w-[16rem] items-center gap-2" title={`${nextActionText(pr)}. ${stepCount(pr.at, pr.of)}${late ? '. Nothing ticked for 7 days or more' : ''}`}>
        <span className="line-clamp-2 min-w-0">{nextActionText(pr)}</span>{late && <span className="shrink-0"><Chip kind="customs">Late</Chip></span>}</span>
    } })
  }
  // 21 Dec (Siddharth): Booking pending has its own columns. Every booking here has no line booking no. yet (that is the rule
  // of the list). 21 Dec later (Siddharth): no booking-number column beyond the first. Kept: booking no. and customer, route, containers.
  const odexColumns: Column<OpsBooking>[] = [
    columns[0],
    { key: 'odexdue', header: 'Odex filing', render: (b) => { const r = odexBy.get(b.id); return r ? <span className={`rkc-pill rkc-pill-${r.late > 0 ? 'danger' : 'warn'}`}>{odexLateWords(r.late)}</span> : null } },
    ...columns.slice(1),
  ]
  // Siddharth, 28 Dec: HBL or MBL not received, with what is missing and when it sails beside the number
  const blColumns: Column<OpsBooking>[] = [
    columns[0],
    { key: 'blmissing', header: 'Not received', render: (b) => { const r = blBy.get(b.id); return r ? <span className={`rkc-pill whitespace-nowrap rkc-pill-${r.red ? 'danger' : 'warn'}`}>{r.missing}</span> : null } },
    { key: 'sails', header: 'Sailing', render: (b) => { const r = blBy.get(b.id); return r ? <span className="block whitespace-nowrap">{sailWords(r)}</span> : null } },
    ...columns.slice(1),
  ]
  const pendingColumns: Column<OpsBooking>[] = [
    columns[0],
    columns.find((c) => c.key === 'route')!,
    { key: 'shipper', header: 'Shipper', render: (b) => <span className="block" title={b.shipper || undefined}>{b.shipper || '—'}</span> },
    { key: 'consignee', header: 'Consignee', render: (b) => <span className="block" title={b.consignee || undefined}>{b.consignee || '—'}</span> },
    { key: 'lineco', header: 'Line', render: (b) => <span className="block">{b.line || '—'}</span> },
    columns.find((c) => c.key === 'containers')!,
    { key: 'added', header: 'Added on', render: (b) => <span className="ops-cap">{fmtDay(b.created, true)}</span> },
  ]

  // Show: the scopes on All, then (RKS) the three working lists that used to be tabs
  const showValue = view === 'all' ? scope : view
  // RKS motion 33: the list fades in when the view picker changes (replay checks motionOn, so nothing for Kinetic or reduce motion)
  const listRef = useRef<HTMLDivElement>(null)
  const firstView = useRef(true)
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return }
    replay(listRef.current, 'm-view-in', 200)
  }, [view, scope])
  const showPick = (
    <label className="ops-cap flex items-center gap-2 max-md:min-w-0 max-md:max-w-full">{rksCo ? 'View' : 'Show'}
      <select className="ops-input max-md:min-w-0 max-md:max-w-full max-md:text-ellipsis" data-testid="show-pick" value={showValue} onChange={(e) => {
        const v = e.target.value
        if (v === 'all' || SCOPES.includes(v as Scope)) { setView('all'); setScope(v as Scope) } else setView(v as View)
        setDocsOnly(false); leaveFocus()
      }}>
        {(['all', ...SCOPES] as Scope[]).filter((k) => k !== 'risk' || seesRisk).map((k) => <option key={k} value={k}>{SCOPE_LABEL[k]}</option>)}
        {/* Ameya's UI fixes (glass design, 20 Dec): one View picker at RKS; Arriving this week and DSR view moved here from the tab row */}
        {rksCo && <optgroup label="Lists">
          <option value="arriving">Arriving, next 15 days{rows ? ` (${counts.get('arriving') ?? 0})` : ''}</option>
          <option value="arriving30">Arriving, next 30 days{rows ? ` (${counts.get('arriving30') ?? 0})` : ''}</option>
          <option value="sailing">Sailing, next 15 days{rows ? ` (${counts.get('sailing') ?? 0})` : ''}</option>
          <option value="dsr">DSR view</option>
        </optgroup>}
        {rksCo && <optgroup label="Working lists">
          <option value="bl">BL pending{blN ? ` (${blN})` : ''}</option>
          <option value="release">Release BL / on hold{releaseN ? ` (${releaseN})` : ''}</option>
          <option value="exprelease">Export BL: awaiting customer release{expRelN ? ` (${expRelN})` : ''}</option>
          <option value="line">Booking pending{rows ? ` (${counts.get('line') ?? 0})` : ''}</option>
          {odexDue !== null && <option value="odex">To be filed on Odex{odexDue ? ` (${odexDue.rows.length})` : ''}</option>}
          {noBlDue !== null && <option value="nobl">HBL or MBL not received{noBlDue ? ` (${noBlDue.rows.length})` : ''}</option>}
        </optgroup>}
      </select></label>
  )
  // F179: one short card per booking on a phone, about half as tall as the ten labelled fields before it
  const phoneCard = (b: OpsBooking) => {
    const chip = chipOf(b), pr = b.closed ? null : progressOf(b, shownSteps, ticks)
    return (
      <button type="button" className="block w-full text-left" onClick={() => open(b)} aria-label={`Open ${b.ref}`}>
        <span className="flex items-center gap-2"><span className="mono text-[14px] font-semibold text-text">{b.ref}</span><span className="ml-auto shrink-0"><Chip kind={chip.kind}>{chip.label}</Chip></span></span>
        <span className="mt-0.5 block truncate text-[14px] font-medium text-text">{b.customer || 'No customer'}</span>
        <span className="mt-1 flex items-center gap-1.5 text-[13px] text-text-muted"><span className="min-w-0 truncate">{b.pol || 'No POL'}</span><ArrowRight size={13} className="shrink-0" aria-hidden="true" /><span className="min-w-0 truncate">{b.pod || 'No POD'}</span>{b.sizeType && <span className="ml-auto shrink-0">{b.sizeType}</span>}</span>
        <span className="mt-0.5 block text-[13px] tabular-nums text-text-muted">ETD {fmtDay(b.etd) || '—'} · ETA {fmtDay(b.eta) || '—'}</span>
        {pr && <span className="mt-1 flex items-center gap-2 border-t border-border pt-1.5 text-[13px] text-text"><span className="min-w-0 truncate">Next: {nextActionText(pr)}</span>{notUpdated7(b) && <span className="ml-auto shrink-0"><Chip kind="customs">Late</Chip></span>}</span>}
      </button>
    )
  }
  const company = useAuthStore((x) => x.companies.find((c) => c.id === x.activeCompanyId))?.name ?? 'RKS Global Logistics'
  const exportList = async () => {
    const name = view === 'all' ? SCOPE_LABEL[scope] : view === 'line' ? 'Booking pending' : view === 'odex' ? 'To be filed on Odex' : view === 'nobl' ? 'HBL or MBL not received' : view === 'sailing' ? 'Sailing, next 15 days' : `Arriving, next ${view === 'arriving30' ? 30 : AHEAD_DAYS} days`
    const why = await downloadXlsx({ ...sheetBrand(company), ...bookingsSheet(list, { list: name, search: q.trim(), filters: chips.filter((c) => c.key !== 'scope').map((c) => c.label), status: (b) => chipOf(b).label, next: (b) => (b.closed ? '' : nextActionText(progressOf(b, shownSteps, ticks))), today: todayIso() }) }, `Bookings_${todayIso()}`)
    if (why) window.alert(why)
  }
  return (
    <OpsPage title={pageTitle}
      sub={rksCo ? undefined : rows ? <span className="inline-flex flex-wrap items-center gap-x-1.5" data-testid="heading-counts">
        <button type="button" className="ops-link" onClick={() => openCount('open')}>{plural(counts.get('open') ?? 0, klCo ? 'open freight job' : 'open booking')}</button>
        <span aria-hidden>·</span>
        <button type="button" className="ops-link" onClick={() => openCount('arriving')}>{counts.get('arriving') ?? 0} arriving in the next 15 days</button>
        <span aria-hidden>·</span>
        <button type="button" className="ops-link" onClick={() => openCount('hold')}>{counts.get('hold') ?? 0} on hold</button>
      </span> : <Skel w={260} h={12} />}
      actions={<>
        {view !== 'dsr' && view !== 'bl' && view !== 'release' && view !== 'exprelease' && <button type="button" className="ops-btn" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>Filters{nFilters ? ` (${nFilters})` : ''}</button>}
        {view !== 'dsr' && view !== 'bl' && view !== 'release' && view !== 'exprelease' && <button type="button" className="ops-btn" onClick={() => void saveView()} title="The list opens with this tab, filters and sort next time">Set as my default</button>}
        {/* F81 (25 Dec): Dhananjay has this list but does not make bookings, so the button follows its own box (the database refuses him too) */}
        {mayNew && <button type="button" className="ops-btn ops-btn-primary" onClick={() => setWizardOpen(true)}>{klCo ? 'New freight job' : 'New booking'}</button>}
      </>}>
      {/* 20 Dec (page plan, Ameya "Build it"): on RKS the working lists BL pending, Release BL / on hold and Booking pending are choices
          in the Show menu, so the tab row is just All, Arriving this week and DSR view. Links like ?view=bl still open them. */}
      {!rksCo && <Tabs tabs={VIEWS.filter((v) => !RKS_ONLY.includes(v.id)).map((v) => ({ id: v.id, label: v.label, n: v.id === 'bl' ? blN : v.id === 'release' ? releaseN : v.id === 'dsr' || !rows ? undefined : counts.get(v.id) }))} value={RKS_ONLY.includes(view) ? 'all' : view} onChange={(v) => { setView(v); setDocsOnly(false) }} />}
      {/* 20 Dec (Ameya picked Option C, without the boat): at RKS the six counts are cards in the hero, each opening its list */}
      {rksCo && <OpsBookingsJourney open={rows ? counts.get('open') ?? 0 : undefined} arriving={rows ? counts.get('arriving') ?? 0 : undefined}
        hold={rows ? counts.get('hold') ?? 0 : undefined} line={rows ? counts.get('line') ?? 0 : undefined} blRows={blRows} releaseRows={releaseRows}
        odex={odexDue} active={journeyActive} onOpen={openJourney} />}
      {savedNote && <p className="ops-note">{savedNote}</p>}
      {view === 'odex' && <p className="ops-cap" data-testid="odex-rule">{odexDue === null ? 'The Odex list could not be read just now.' : `Sea imports due for Odex filing, ${ODEX_LEAD_DAYS} days before the ETA at POD. A booking leaves this list once Filed on Odex is ticked in its Lifecycle; a row opens there.${odexDue?.noEta ? ` ${plural(odexDue.noEta, 'import')} with no ETA cannot be checked yet.` : ''}`}</p>}
      {view === 'nobl' && <p className="ops-cap" data-testid="nobl-rule">{noBlDue === null ? 'This list could not be read just now.' : `Sea bookings sailing in ${BL_SHOW_DAYS} days or less, or already sailed, with the HBL or the MBL not received. A booking leaves this list once both have their number on the booking, or a draft or final copy in Documents.${noBlDue ? ` ${blLeftOut(noBlDue)}` : ''}`}</p>}
      {view === 'line' && <p className="ops-cap" data-testid="line-pending-rule">Open sea bookings with no line booking number yet. Closed and cancelled bookings are left out. A booking leaves this list once its Line booking no. is saved in Shipment details.</p>}
      {view === 'sailing' && <p className="ops-cap" data-testid="sailing-rule">Imports not yet arrived whose vessel leaves the origin port (POL ETD) within the next 15 days, from {fmtDay(weekOf().from)} (earlier ones not yet moved on stay) to {fmtDay(addDays(todayIso(), AHEAD_DAYS))}.</p>}
      {(view === 'arriving' || view === 'arriving30') && <p className="ops-cap" data-testid="arriving-rule">Imports not yet arrived whose POD ETA is within the next {view === 'arriving30' ? 30 : AHEAD_DAYS} days, from {fmtDay(weekOf().from)} (earlier ones not yet arrived stay) to {fmtDay(addDays(todayIso(), view === 'arriving30' ? 30 : AHEAD_DAYS))}.</p>}
      {focus && (
        <p className="ops-note flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="booking-focus">
          <b className="font-semibold">{focus.title}{rows && (focus.test || focusIds) ? ` (${list.length})` : ''}</b>
          <span className="min-w-0 flex-1 basis-60">{focusIds === null && focus.ids ? 'This list could not be read just now, so every booking is shown.' : focus.rule}</span>
          <button type="button" className="ops-link" onClick={leaveFocus}>Show all bookings</button>
        </p>
      )}
      {stageOnly && <p className="ops-cap" data-testid="stage-only">Showing live bookings at the stage {STATUS.find((x) => x.id === stageOnly)?.label ?? stageOnly}. <button type="button" className="ops-link" onClick={() => { const n = new URLSearchParams(params); n.delete('stage'); setParams(n, { replace: true }) }}>Show every stage</button></p>}
      {err && <p className="ops-err">{err}</p>}

      {(view === 'bl' || view === 'release' || view === 'exprelease' || (rksCo && view === 'dsr')) && <div className="flex items-center">{showPick}</div>}
      <div ref={listRef} className="space-y-4">
      {view === 'dsr' ? <OpsDsr /> : view === 'bl' ? <OpsBlPending onCount={onBlCount} /> : view === 'release' ? <OpsReleaseHold onCount={onReleaseCount} /> : view === 'exprelease' ? <OpsExportBlRelease onCount={onExpRelCount} /> : <>
        {docsOnly && (
          <p className="ops-note flex items-center gap-2">
            {klCo ? 'Showing bookings whose document checklist is incomplete' : 'Showing bookings where a document that should be in by now is missing: BL papers once sailed, DO and freight certificate once arrived'}{docs ? ` (${list.length})` : ''}.
            <button type="button" className="ops-link ml-auto" onClick={() => setDocsOnly(false)}>Show all</button></p>
        )}
        <DraftBookings reloadKey={draftKey} onOpen={(d) => { setDraft(d); setWizardOpen(true) }} />

        {nFilters > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="active-filters">
            {chips.map((c) => (
              <span key={c.key} className="m-popin inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[12px] text-text">
                {c.label}
                <button type="button" aria-label={`Remove ${c.label}`} className="ml-0.5 text-text-muted hover:text-text" onClick={c.remove}>×</button>
              </span>
            ))}
          </div>
        )}
        {rks && (
          <label className="relative block" data-testid="bookings-search">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 text-text-muted" aria-hidden="true" />
            <input type="search" aria-label="Search this list" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this list: booking, container, BL, customer, shipper, consignee, vessel, port, reference"
              className="h-11 w-full rounded-card border border-border bg-surface pl-10 pr-4 text-[14px] text-text shadow-card placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent" style={{ paddingLeft: 40 }} />
          </label>
        )}
        <Card className={rks ? 'rks-bookings' : ''}>
          <DataTable<OpsBooking>
            screen={view === 'line' ? 't2-bookings-pending' : view === 'odex' ? 't2-bookings-odex' : view === 'nobl' ? 't2-bookings-nobl' : 't2-bookings'}
            columnsChooser
            phoneCards
            phoneCard={rks ? phoneCard : undefined}
            loading={!rows || (view === 'odex' && odexDue === undefined) || (view === 'nobl' && noBlDue === undefined)}
            rows={list}
            rowKey={(b) => b.id}
            onRowClick={open}
            rowHref={hrefOf} rowLabel={(b) => `Open ${b.ref}`}
            columns={view === 'line' ? pendingColumns : view === 'odex' ? odexColumns : view === 'nobl' ? blColumns : columns}
            empty={{ art: 'ship', title: view === 'odex' ? 'Nothing to file on Odex' : view === 'nobl' ? 'Every HBL and MBL due is in' : klCo ? 'No freight jobs in this view' : 'No bookings in this view', hint: nFilters ? 'Clear the filters to see more.' : rks && q.trim() ? 'Nothing here matches what you typed. Check the number, or try part of a name.' : undefined }}
            pageSize={50}
            // final decisions 14 Dec: one row. Show, Sort and Import/Export on the left; Customer, Shipper, POL, POD, Line, Agent, Status and ETA in the
            // middle (the Filters button hides these); Columns and Clear all on the right.
            toolbar={<>
              {(view === 'all' || view === 'line' || view === 'odex' || view === 'nobl' || (rksCo && (view === 'arriving' || view === 'arriving30' || view === 'sailing'))) && showPick}
              <label className="ops-cap flex items-center gap-2">Sort
                <select className="ops-input" value={normSort(sort)} onChange={(e) => changeSort(e.target.value as Sort)}>
                  {(['eta', 'newest', 'oldest'] as Sort[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
                </select></label>
              <TypeToggle value={filters.type} onChange={(v) => setFilters({ ...filters, type: v })} />
              {showFilters && <div className="flex w-full flex-wrap items-center gap-1.5 [&_.ops-btn]:max-md:!px-2 md:w-auto" data-testid="filter-row">
                {(['party', 'shipper', 'pol', 'pod', 'line', 'agent', 'status'] as MultiKey[]).map((k) => (
                  <MultiPick key={k} label={MULTI_LABEL[k]} options={options[k]} value={filters[k]} onChange={(v) => setFilters({ ...filters, [k]: v })} />
                ))}
                <DateRangePick label="ETA" from={filters.etaFrom} to={filters.etaTo} onChange={(etaFrom, etaTo) => setFilters({ ...filters, etaFrom, etaTo })} />
              </div>}
            </>}
            toolbarEnd={nFilters > 0 || (rks && mayExport) ? <>
              {nFilters > 0 && <button type="button" className="ops-link text-[12px]" onClick={clearAll}>Clear all</button>}
              {rks && mayExport && <button type="button" className="ops-btn" disabled={!list.length} onClick={() => void exportList()} data-own-excel data-testid="bookings-excel"><FileSpreadsheet size={14} aria-hidden="true" />Excel</button>}
            </> : undefined}
          />
        </Card>
      </>}
      </div>

      <RksBookingWizard
        open={wizardOpen}
        initialAgentId={agentPrefill}
        draft={draft}
        onClose={() => { setWizardOpen(false); setAgentPrefill(null); setDraft(null); setDraftKey((k) => k + 1) }}
        onCreated={(id) => { setWizardOpen(false); setDraft(null); setDraftKey((k) => k + 1); navigate(`/freight/${id}`); playBooked(klCo ? 'Freight job created' : 'Booking created', 'ff_shipments', id) }}
      />
    </OpsPage>
  )
}
