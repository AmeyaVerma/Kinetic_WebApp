import { etaAsc } from '../lib/etaOrder'
import { setPageActions } from '../lib/pageActions'
import { SaveView } from '../components/list/SaveView'
import { InHero } from '../components/ui/heroSlot'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useUrlSync } from '../lib/useUrlState'
import { CalendarDays, ChevronDown, ChevronRight, Download, ListChecks, SlidersHorizontal, X } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { useCompanyBrand } from '../lib/useCompanyBrand'
import { downloadPdf, downloadXlsx, sheetBrand } from '../lib/dsrDownload'
import { ALL_FILTERS, allBack, isBack, rksFilters, boxStage as boxStageOf, dailyList, EXPORT_FILTERS, IMPORT_FILTERS, IMPORT_STAGES, LINK_FILTERS, daysBetween, groupBookings, leftText, mnrMatches, notYetText, stillOnPage, type MnrBooking, type MnrBox, type MnrDo, type Tone } from '../lib/rksMnr'
import { Bk, BkCard, bkDate, todayIst } from '../components/rks-booking/ui'
import { MnrButton, MnrChip, MnrEmpty, MnrFilterBar, MnrLegend, MnrLoading, MnrPanel, MnrSearch, MnrSelect, MnrTable } from '../components/rks-booking/mnrUi'
import { DoCell, useMnrDo } from '../components/rks-booking/mnrDo'
import { Modal } from '../components/ui/Modal'
import { shownNo } from '../lib/containerSlots'
import { UrgentCounts } from '../components/kinetic/UrgentCounts'
import { useInTab } from '../components/ui/inTab'
import { EmptyOffloadHome, useDoReleased } from '../components/ops/EmptyOffload'
import { emptyOffload, outWithDo } from '../lib/emptyOffload'
import { MnrPendencyReport } from '../components/rks-booking/MnrPendencyReport'
import { MnrRepairReports } from '../components/rks-booking/MnrRepairReports'
import { useCompanyKind, useRksLook, useFfKind } from '../lib/company'
import { samePlace } from '../lib/rksPendency'
import { placeWord } from '../lib/finalPlace'
import { useChangeClass } from '../components/ui/motionKit'
import { HeroFigures, HeroRoute } from '../components/ui/rksCards'
import { JobOrdersHero, useJobOrders } from '../components/ops/JobOrders'
import { useBackState } from '../lib/backState'

/**
 * MNR (RKS, 16 Dec): containers still with MNR, booking by booking. Imports from POL until the empty is back, exports from empty pickup until loaded.
 * Container dates and numbers can be changed here (16 Dec) and save to the booking's own fields, so the Container info tab and Lifecycle show the same. No amounts anywhere. Data: rks_mnr_boxes() (SQL 1221; SQL 1241 adds bookings with no containers yet).
 * Tabs: All (opens first, imports and exports together), Import, Export.
 * 18 Dec (Siddharth): a booking opens its own MNR page (/mnr-tracking/:id, MnrBookingPage) styled like the booking page, with only the dates and
 * each container's info, in place of the drop-down row. The search finds a booking by number, container, HBL or MBL (SQL 1292 brings HBL and MBL).
 */
/** What the list was showing, carried to the MNR booking page and back, so Back returns to the same tab, chip and search. */
export interface MnrListState { tab: Tab; filter: string; where: string; cust: string; line: string; q: string }
export type Tab = 'All' | 'Import' | 'Export' | 'Pendency' | 'Repairs'
/** Pendency (RKS, 19 Dec): the report of containers at the port of discharge but not yet at the final place. RKS only.
 *  Repairs (RKS, 19 Dec, SQL 1613): the Repair status report and the repairs per line and per customer. RKS only. */
const TABS: Tab[] = ['All', 'Import', 'Export']
const TONE: Record<Tone, string> = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', grey: 'text-muted' }
/** RKS: the counts that need somebody today, above the list (filter id, words). */
const URGENT: [string, string][] = [['over', 'Past the last day'], ['soon', 'Last day within 3 days'], ['notset', 'Free days not set'], ['missing', 'Dates to enter']]
// RKS: free days not set is as urgent as being over them
const rowTone = (b: MnrBooking): Tone => (b.nNotSet ? 'red' : b.tone)
const DOT: Record<Tone, string> = { red: 'bg-red-500', amber: 'bg-amber-400', green: 'bg-emerald-500', grey: 'bg-slate-300' }
/** RKS (19 Dec redesign): the same tones, readable in dark mode, and a soft pill behind the days left. */
const TONE_RKS: Record<Tone, string> = { red: 'text-red-700 dark:text-red-300', amber: 'text-amber-700 dark:text-amber-300', green: 'text-emerald-700 dark:text-emerald-300', grey: 'text-text-muted' }
const PILL_RKS: Record<Tone, string> = { red: 'bg-red-50 dark:bg-red-400/10', amber: 'bg-amber-50 dark:bg-amber-300/10', green: 'bg-emerald-50 dark:bg-emerald-300/10', grey: '' }

export function MnrTrackingPage() {
  const inTab = useInTab() // shown as a tab of a merged Kinetic page: the title is above the tabs
  const [boxes, setBoxes] = useState<MnrBox[] | null>(null)
  const [err, setErr] = useState('')
  // ?tab=Import / ?tab=Export and ?f=over open the page on that tab and filter (Home tiles and the old Free days links use them); no tab opens All
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  // coming back from a booking's MNR page: the same tab, chip, drop-downs and search as before
  // Ameya (19 Dec): coming back from a booking keeps the report tab (Pendency / Repairs) but every filter starts at All
  const backFull = (location.state as { mnr?: MnrListState } | null)?.mnr
  const back = backFull && (backFull.tab === 'Pendency' || backFull.tab === 'Repairs') ? { tab: backFull.tab } as Partial<MnrListState> : undefined
  const isRks = useFfKind() === 'rks'
  const like = useRksLook() // RKS, and Kinetic freight (all of it since 4013: reports, job orders, no gate slips)
  const ownCo = useCompanyKind() === 'kinetic' // its ICD imports count free days from the port (25 Dec)
  const filtersFor = rksFilters
  // Ameya (21 Dec): job orders to be sent for CFS imports, from 11 days before ETA at POD until ticked in Lifecycle (RKS only)
  const jobOrders = useJobOrders(isRks)
  const doReleased = useDoReleased()
  const offload = useMemo(() => (boxes && doReleased !== undefined ? emptyOffload(boxes, todayIst(), doReleased) : undefined), [boxes, doReleased])
  const tabs: Tab[] = isRks ? [...TABS, 'Pendency', 'Repairs'] : TABS
  // As a tab of Kinetic's merged page the outer page owns ?tab=, so this list keeps its own choice in ?mtab= there.
  const tabKey = inTab ? 'mtab' : 'tab'
  const asked = params.get(tabKey) ?? params.get('tab')
  const [tab, setTab] = useBackState<Tab>('mnr-tracking.tab', back?.tab ?? (asked === 'Export' ? 'Export' : asked === 'Import' ? 'Import' : asked === 'Pendency' && isRks ? 'Pendency' : asked === 'Repairs' && isRks ? 'Repairs' : 'All'))
  const isReport = tab === 'Pendency' || tab === 'Repairs'
  // switching sections comes back to the same type filter / report as before
  const [lastTrack, setLastTrack] = useState<Tab>(isReport ? 'All' : tab)
  const [lastReport, setLastReport] = useState<Tab>(isReport ? tab : 'Pendency')
  useEffect(() => { if (tab === 'Pendency' || tab === 'Repairs') setLastReport(tab); else setLastTrack(tab) }, [tab])
  const [filter, setFilter] = useBackState('mnr-tracking.filter', back?.filter ?? params.get('f') ?? 'all')
  const [daily, setDaily] = useState(false)
  const [where, setWhere] = useBackState('mnr-tracking.where', back?.where ?? params.get('where') ?? ''); const [cust, setCust] = useBackState('mnr-tracking.cust', back?.cust ?? params.get('cust') ?? ''); const [line, setLine] = useBackState('mnr-tracking.line', back?.line ?? params.get('line') ?? ''); const [q, setQ] = useBackState('mnr-tracking.q', back?.q ?? params.get('q') ?? '')
  // Ameya (19 Dec): a reload or a copied link keeps the tab, chip, drop-downs and search
  useUrlSync({ [tabKey]: tab, f: filter, where, cust, line, q }, { [tabKey]: 'All', f: 'all' })
  const openBooking = (id: string) => navigate(`/mnr-tracking/${id}`, { state: { back: location.pathname + location.search, mnr: { tab, filter, where, cust, line, q } satisfies MnrListState } })
  const [msg, setMsg] = useState('')
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const today = todayIst()

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_mnr_boxes')
    if (error) setErr(/does not exist|schema cache|Could not find/i.test(error.message) ? 'The MNR page opens once the database update (SQL 1221) is applied.' : error.message)
    else setBoxes((data as MnrBox[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  const dos = useMnrDo()
  const [firstTab, setFirstTab] = useState(true)
  // the route card picks Imports and a stage or chip at once: kept here so the tab change below does not clear it
  const pending = useRef<{ where?: string; filter?: string } | null>(null)
  useEffect(() => { if (firstTab) { setFirstTab(false); return } const p = pending.current; pending.current = null; setFilter(p?.filter ?? 'all'); setWhere(p?.where ?? ''); setCust(''); setLine(''); setQ('') }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps
  const pickImport = (p: { where?: string; filter?: string }) => {
    if (tab === 'Import') { setWhere(p.where ?? ''); setFilter(p.filter ?? 'all'); setCust(''); setLine(''); setQ(''); return }
    pending.current = p; setTab('Import')
  }

  const all = useMemo(() => (boxes ? groupBookings(boxes, today) : []), [boxes, today])
  // Siddharth, 23 Dec: from 5 days before sailing until the booking is closed
  // by POD ETA (Siddharth, 31 Dec); what needs a hand keeps its colour and its chip, and leads on the same day
  const shown = useMemo(() => all.filter((b) => stillOnPage(b, today)).sort((a, b) => etaAsc(a.head.eta, b.head.eta)), [all, today])
  const notYet = useMemo(() => notYetText(all, today), [all, today])
  // F183 (RKS): a booking whose every empty is back waits only to be closed; it sits folded at the foot of the list, not among the live ones
  const mine = useMemo(() => shown.filter((b) => tab === 'All' || b.type === tab), [shown, tab])
  const base = useMemo(() => (like ? mine.filter((b) => !allBack(b)) : mine), [mine, like])
  const filters = like && (tab === 'All' || tab === 'Import' || tab === 'Export') ? [...filtersFor(tab), ...(tab === 'Import' ? LINK_FILTERS.filter((f) => f.id === filter) : [])] : tab === 'Import' ? IMPORT_FILTERS : tab === 'Export' ? EXPORT_FILTERS : ALL_FILTERS
  const counts = useMemo(() => Object.fromEntries(filters.map((f) => [f.id, (f.id === 'emptyback' ? mine : base).filter((b) => f.test(b, today)).length])), [base, mine, filters, today])
  // RKS route card (Ameya, 21 Dec): open import bookings by where their containers are, and the chips that need a hand
  const imports = useMemo(() => shown.filter((b) => b.type === 'Import' && !(like && allBack(b))), [shown, like])
  const impStage = useMemo(() => { const m: Record<string, number> = {}; for (const b of imports) m[b.stage] = (m[b.stage] ?? 0) + 1; return m }, [imports])
  const impChip = useMemo(() => Object.fromEntries((like ? filtersFor('Import') : IMPORT_FILTERS).map((f) => [f.id, imports.filter((b) => f.test(b, today)).length])), [imports, today, like]) // eslint-disable-line react-hooks/exhaustive-deps
  const customers = useMemo(() => [...new Set(base.map((b) => b.customer).filter(Boolean))].sort(), [base])
  const lines = useMemo(() => [...new Set(base.map((b) => b.line).filter(Boolean))].sort(), [base])
  const whereCounts = useMemo(() => { const m: Record<string, number> = {}; for (const b of base) m[b.stage] = (m[b.stage] ?? 0) + 1; return m }, [base])
  const rows = useMemo(() => {
    const f = filters.find((x) => x.id === filter) ?? filters[0]
    return (f.id === 'emptyback' ? mine : base).filter((b) => f.test(b, today) && (!where || b.stage === where) && (!cust || b.customer === cust) && (!line || b.line === line) && mnrMatches(b, q))
  }, [base, mine, filters, filter, where, cust, line, q, today])
  const back2 = useMemo(() => (like ? mine.filter((b) => allBack(b) && (!cust || b.customer === cust) && (!line || b.line === line) && mnrMatches(b, q)) : []), [like, mine, cust, line, q])
  const [backOpen, setBackOpen] = useBackState('mnr-tracking.back-open', false)
  const [routeOpen, setRouteOpen] = useBackState('mnr-tracking.route-open', false)
  const [moreFilters, setMoreFilters] = useState(false)
  const live = like ? shown.filter((b) => !allBack(b)) : shown
  const nOf: Record<Tab, number> = { All: live.length, Import: live.filter((b) => b.type === 'Import').length, Export: shown.filter((b) => b.type === 'Export').length, Pendency: 0, Repairs: 0 }
  // SQL 1612 brings the FPOD columns; before it the report still runs, with every onward container shown at its port
  const fpodReady = !!boxes?.some((x) => 'fpod_in_on' in x)

  const excel = async () => {
    // All: one sheet with the import and the export columns side by side, a Type column first; each row fills its own side
    // RKS (Ameya 19 Dec): a booking whose FPOD is not its POD exports "<FPOD> in" and "<FPOD> out" under the port's own name, the same
    // columns as its MNR page; bookings whose final place is the port keep CFS in and out. Kinetic keeps the fixed CFS columns.
    const onwardOf = (b: MnrBooking) => like && fpodReady && b.type === 'Import' && !samePlace(b.head.pod, b.head.fpod, b.head.pod_port_id, b.head.fpod_port_id)
    const fpodOf = (b: MnrBooking) => (b.head.fpod ?? '').trim()
    const impRows = rows.filter((b) => b.type === 'Import')
    const fpods = [...new Set(impRows.filter(onwardOf).map(fpodOf))].sort()
    const anyCfs = !like || !fpods.length || impRows.some((b) => !onwardOf(b))
    const mid = [...(anyCfs ? ['CFS in', 'CFS out'] : []), ...fpods.flatMap((f) => [`${f} in`, `${f} out`])]
    const impCols = ['Where', 'Port in', 'Port out', ...mid, 'Empty return', 'Free days end', 'Left']
    const expCols = ['Empty picked up', 'Stuffed', 'Gated in at POL', 'Loaded', 'Gate-in cut-off', 'POL free days left']
    const both = tab === 'All'
    const cols = [...(both ? ['Type'] : []), 'Booking', 'Route', tab === 'Import' ? 'Customer' : tab === 'Export' ? 'Shipper' : 'Customer or shipper', 'Line', 'Container', 'Container type',
      ...(tab !== 'Export' ? impCols : []), ...(tab !== 'Import' ? expCols : [])]
    const d = (v: string | null) => (v ? bkDate(v, true) : '')
    const list: string[][] = []
    const midOf = (b: MnrBooking, x: MnrBox) => {
      const on = onwardOf(b), f = fpodOf(b)
      return mid.map((label) => on
        ? (label === `${f} in` ? d(x.fpod_in_on ?? null) : label === `${f} out` ? d(x.fpod_out_on ?? null) : '')
        : (label === 'CFS in' ? d(x.cfs_in_on) : label === 'CFS out' ? d(x.cfs_out_on) : ''))
    }
    for (const b of [...rows, ...(filter === 'all' && !where ? back2 : [])]) {
      const imp = b.type === 'Import'
      const pol = b.polStopped ? 'Stopped' : b.polLeft === null ? '' : b.polLeft < 0 ? `${-b.polLeft} over` : `${b.polLeft} left`
      const side = (i: string[], e: string[]) => [...(tab !== 'Export' ? (imp ? i : impCols.map(() => '')) : []), ...(tab !== 'Import' ? (imp ? expCols.map(() => '') : e) : [])]
      const lead = (x: MnrBox | null) => [...(both ? [b.type] : []), b.ref, b.route, b.customer, b.line, x ? shownNo(x.container_no) ?? '' : 'No containers added', x ? x.size_type ?? '' : b.sizes]
      if (b.noBoxes) { list.push([...lead(null), ...side(['No containers added', ...impCols.slice(1).map(() => '')], [...expCols.slice(0, 4).map(() => ''), d(b.head.cutoff_on), ''])]); continue }
      for (const x of b.boxes) list.push([...lead(x),
        ...side([boxStageOf(x), d(x.port_in_on), d(x.port_out_on), ...midOf(b, x), d(x.empty_return_on), d(x.free_ends_on), isBack(x) ? '' : leftText(x)],
          [d(x.empty_pickup_on), d(x.stuffed_on), d(x.gate_in_on), d(x.loaded_on), d(x.cutoff_on), pol])])
    }
    const m = await downloadXlsx({ title: `MNR ${tab}`, ...sheetBrand(companyName, logo), heading: [`MNR ${tab}`, `Date: ${bkDate(today)}`], cols: cols.map((label) => ({ label, group: 'MNR' })), rows: list, noGroups: true }, `MNR_${tab}_${today}.xlsx`)
    setMsg(m)
  }

  if (err) return <div className="p-6 text-sm text-muted">{err}</div>
  // 20 Dec (page plan, Ameya "Build it"): RKS MNR reports live on Reports > MNR; old links to the report tabs go there
  if (isRks && isReport) return <Navigate to={`/reports?view=mnr${tab === 'Repairs' ? '&r=repairs' : ''}`} replace />
  if (like) {
    // RKS (Ameya 19 Dec, "make the mnr section more organised ... spacious and professional"): the same lists, filters and reports in a calmer
    // layout: one header with the date and buttons, Tracking / Reports tabs, each list in one card (chips, a filter bar, the table, a footer).
    const custLabel = tab === 'Import' ? 'Customer' : tab === 'Export' ? 'Shipper' : 'Customer or shipper'
    // RKS (Ameya, 21 Dec): one line; the route card under it shows where the containers are
    const desc = tab === 'Repairs' ? 'Container repairs: where each one stands, and the damage cost per line and per customer.'
      : tab === 'Pendency' ? 'Import containers at the port of discharge, not yet at the final place on the booking.'
      : 'Open a booking to see and change its container dates; they save to the booking.'
    const sel = (st: string) => tab === 'Import' && where === st
    const stop = (key: string, st: string, stage: string, label: string, extra?: { warn?: boolean; sub?: string }) => ({ key, stage, label, n: boxes === null ? undefined : impStage[st] ?? 0, active: sel(st), onClick: () => pickImport(sel(st) ? {} : { where: st }), ...extra })
    const anyFilter = !!(where || cust || line || q)
    return (
      <Bk className="space-y-5 p-1">
        <div className="space-y-5" data-testid="mnr-page">
          <HeroOrHere inTab={inTab}>
          <header className="page-header flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0 max-w-3xl">
              {!inTab && <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-text">MNR</h1>}
              <p className={`text-[13px] leading-relaxed text-text-muted max-md:hidden ${inTab ? '' : 'mt-1'}`}>{desc}</p>
            </div>
            <div ref={inTab ? undefined : setPageActions} className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-9 items-center gap-2 rounded-md bg-surface-head px-3 text-[12.5px] text-text-2 max-md:hidden"><CalendarDays size={14} aria-hidden="true" />Today <span className="font-semibold text-text">{bkDate(today)}</span></span>
              <MnrButton onClick={() => setDaily(true)} disabled={boxes === null}><ListChecks size={15} aria-hidden="true" /> Daily list</MnrButton>
              <MnrButton data-own-excel={inTab ? undefined : ''} onClick={() => void excel()} disabled={!rows.length}><Download size={15} aria-hidden="true" /> Excel</MnrButton>
              {isRks && <Link to="/reports?view=mnr" className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-semibold text-link hover:underline" data-testid="mnr-reports-link">Reports <ChevronRight size={14} aria-hidden="true" /></Link>}
            </div>
          </header>
          {/* F172 (Siddharth, 24 Dec): only the urgent counts above the list; the route and the job orders open from one line, closed at first */}
          {(tab === 'All' || tab === 'Import') && inTab && <UrgentCounts testId="mnr-urgent" active={tab === 'Import' ? filter : null} onPick={(key) => pickImport({ filter: key })}
            items={URGENT.map(([key, label]) => ({ id: key, label, n: boxes === null ? undefined : impChip[key], hot: key === 'over' || key === 'notset' }))} />}
          {(tab === 'All' || tab === 'Import') && !inTab && <HeroFigures testId="mnr-urgent" items={URGENT.map(([key, label]) => ({ label, value: boxes === null ? undefined : impChip[key], onClick: () => pickImport({ filter: key }) }))} />}
          {(tab === 'All' || tab === 'Import') && !inTab && (
            <button type="button" className="inline-flex min-h-[40px] items-center gap-2 text-[13px] font-semibold text-white/90 hover:text-white" aria-expanded={routeOpen} onClick={() => setRouteOpen(!routeOpen)} data-testid="mnr-route-toggle">
              <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${routeOpen ? 'rotate-180' : ''}`} />Where the containers are{jobOrders?.rows.length ? ` · ${jobOrders.rows.length} job order${jobOrders.rows.length === 1 ? '' : 's'} to send` : ''}
            </button>
          )}
          {routeOpen && !inTab && (tab === 'All' || tab === 'Import') && (
            <HeroRoute title="Import containers, where they are" note="Bookings at each stop; click to filter" testId="mnr-route"
              aside={jobOrders === null ? undefined : <JobOrdersHero data={jobOrders} />}
              stops={[
                stop('sailed', 'Sailed', 'At sea', 'sailed'),
                stop('port', 'In port', 'POD', 'in port'),
                stop('out', 'Out of port', 'Moving', 'out of port'),
                stop('fpod', 'At FPOD', placeWord(imports.map((b) => (samePlace(b.head.pod, b.head.fpod, b.head.pod_port_id, b.head.fpod_port_id) ? null : b.head.fpod))) === 'ICD' ? 'ICD' : 'Final place', 'at the final place'),
                stop('cfs', 'At CFS', 'CFS', 'at the CFS'),
                stop('cfsout', 'Out of CFS', 'Customer', 'empty not back'),
              ]} />
          )}
          </HeroOrHere>

          {(
            <MnrPanel testId="mnr-tracking"
              top={<>
                <div className="flex items-center gap-2 max-md:flex-wrap">
                  <MnrSearch className="min-w-0 flex-1 max-md:basis-full md:max-w-md" placeholder="Booking, container, HBL or MBL no." value={q} onChange={setQ} />
                  <SaveView />
                  <button type="button" className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-text md:hidden" aria-expanded={moreFilters} onClick={() => setMoreFilters(!moreFilters)}><SlidersHorizontal size={15} aria-hidden="true" />Filters{where || cust || line ? ' ·' : ''}</button>
                </div>
                <div className="flex gap-2 max-md:-mx-5 max-md:overflow-x-auto max-md:px-5 max-md:[scrollbar-width:none] md:flex-wrap" role="group" aria-label="Quick filters">
                  {/* a count shown above the list is not repeated here; once picked it stands here with a cross */}
                  {filters.map((f) => (tab !== 'Export' && URGENT.some(([k]) => k === f.id)
                    ? filter === f.id && <button key={f.id} type="button" className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-accent bg-accent-tint px-3 text-[12.5px] font-semibold text-accent" onClick={() => setFilter('all')} aria-label={`Clear ${f.label}`}>{f.label} {counts[f.id]}<X size={13} aria-hidden="true" /></button>
                    : <MnrChip key={f.id} on={filter === f.id} onClick={() => setFilter(f.id)} label={f.label} count={boxes === null ? undefined : counts[f.id]} />))}
                </div>
                <div className={moreFilters ? '' : 'max-md:hidden'}><MnrFilterBar clear={anyFilter ? () => { setWhere(''); setCust(''); setLine(''); setQ('') } : undefined}>
                  <MnrSelect label="Type" strong value={tab} onChange={(e) => setTab(e.target.value as Tab)}>
                    {TABS.map((t) => <option key={t} value={t}>{t === 'All' ? 'Imports and exports' : `${t}s`} · {nOf[t]}</option>)}
                  </MnrSelect>
                  {tab === 'Import' && <MnrSelect label="Where" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">All</option>{IMPORT_STAGES.filter((s) => whereCounts[s]).map((s) => <option key={s} value={s}>{s} ({whereCounts[s]})</option>)}</MnrSelect>}
                  <MnrSelect label={custLabel} value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All</option>{customers.map((c) => <option key={c} value={c}>{c}</option>)}</MnrSelect>
                  <MnrSelect label="Line" value={line} onChange={(e) => setLine(e.target.value)}><option value="">All</option>{lines.map((c) => <option key={c} value={c}>{c}</option>)}</MnrSelect>
                </MnrFilterBar></div>
              </>}
              footer={<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[11.5px] text-text-muted">
                <MnrLegend items={[[DOT.red, 'Over free days, or not set'], [DOT.amber, '3 days or fewer left'], [DOT.green, 'More than 3 days'], [DOT.grey, 'Not started or done']]} />
                <span role="status">{msg ? `${msg} · ` : ''}Showing {rows.length} of {base.length} booking{base.length === 1 ? '' : 's'} · worst container first; bookings at POL or sailed, then those with no containers, come last{filter === 'emptyback' && <span className="block">Home also counts the empties of closed bookings; those are not in this list</span>}{notYet && <span className="block" data-testid="mnr-not-yet">Not shown yet: {notYet}</span>}</span>
              </div>}>
              {boxes === null ? <MnrLoading /> : !rows.length ? (anyFilter || filter !== 'all' || tab !== 'All' ? <MnrEmpty title="No bookings match" hint="Try another quick filter, or clear the filters and search." /> : <MnrEmpty title="No open bookings on MNR" hint={`Bookings show here from 5 days before sailing until they are closed.${notYet ? ` Not shown yet: ${notYet}.` : ''}`} />) : (
                <MnrTable minWidth={'68rem'}>
                  <thead>{tab === 'All'
                    ? <tr><th>Booking · route</th><th>Customer or shipper · line</th><th>Containers</th><th>Where they are</th><th>DO to customer</th><th>Last day · cut-off</th><th>Left</th></tr>
                    : tab === 'Import'
                    ? <tr><th>Booking · route</th><th>Customer · line</th><th>Containers</th><th>Where they are</th><th>DO to customer</th><th>Free days end</th><th>Left</th></tr>
                    : <tr><th>Booking · route</th><th>Shipper · line</th><th>Containers</th><th>Empty picked up</th><th>Stuffed</th><th>Gated in at POL</th><th>Loaded</th><th>Gate-in cut-off</th><th>POL free days</th></tr>}</thead>
                  <tbody>
                    {rows.map((b) => <BookingRow key={b.ff_id} b={b} dos={dos} mixed={tab === 'All'} onOpen={() => openBooking(b.ff_id)} today={today} q={q} arrow={false} fromPort={ownCo} />)}
                  </tbody>
                </MnrTable>
              )}
              {back2.length > 0 && filter === 'all' && !where && (
                <div className="border-t border-border" data-testid="mnr-all-back">
                  <button type="button" className="flex min-h-[44px] w-full items-center gap-2 px-5 text-left text-[13px] font-semibold text-text hover:bg-surface-head/60" aria-expanded={backOpen || !!q.trim()} onClick={() => setBackOpen(!backOpen)}>
                    <ChevronDown size={16} aria-hidden="true" className={`text-text-muted transition-transform ${backOpen || q.trim() ? 'rotate-180' : ''}`} />All empties back · {back2.length} booking{back2.length === 1 ? '' : 's'}
                    <span className="font-normal text-text-muted max-md:hidden">Only waiting to be closed</span>
                  </button>
                  {(backOpen || q.trim()) && <ul className="divide-y divide-border border-t border-border">{back2.map((b) => (
                    <li key={b.ff_id}><button type="button" className="flex min-h-[44px] w-full flex-wrap items-center gap-x-4 gap-y-0.5 px-5 py-2.5 text-left text-[13px] hover:bg-surface-head/60" onClick={() => openBooking(b.ff_id)}>
                      <b className="font-semibold text-accent">{b.ref}</b><span className="text-text">{b.customer}</span><span className="text-text-muted">{[b.line, b.sizes, `last one back ${bkDate(b.boxes.map((x) => x.empty_return_on as string).sort().pop(), true)}`].filter(Boolean).join(' · ')}</span></button></li>))}</ul>}
                </div>
              )}
            </MnrPanel>)}
          {/* Siddharth, 23 Dec: the empty offloading table on the MNR page itself; 24 Dec (F172): under the list */}
          {(tab === 'All' || tab === 'Import') && <EmptyOffloadHome data={offload} to={isRks ? '/reports?view=mnr&r=empty' : undefined} />}
        </div>
        {daily && <DailyModal bookings={shown} today={today} companyName={companyName} logo={logo} eir={!isRks} onClose={() => setDaily(false)} />}
      </Bk>
    )
  }
  // Kinetic: unchanged (Ameya 19 Dec: the redesign is RKS only)
  return (
    <div className="space-y-4 p-1" data-testid="mnr-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {!inTab && <h1 className="text-xl font-semibold text-heading">MNR</h1>}
          <p className="text-sm text-muted">{tab === 'Repairs' ? 'Container repairs: where each one stands, and the damage cost per line and per customer. Repairs are entered on each booking\'s MNR page.' : tab === 'Pendency' ? 'Import containers that reached the port of discharge but not yet the final place on the booking (for example at Nhava Sheva, not yet at ICD TUMB), with counts as on a date.' : tab === 'Import' ? 'Imports from POL until the empty is returned; the free days clock runs from port in at POD.' : tab === 'Export' ? 'Exports from empty pickup at POL until every box is loaded on board.' : 'Every open import and export booking. Imports run until the empty is returned, exports until every box is loaded.'}{tab === 'Pendency' || tab === 'Repairs' ? '' : ' '}{tab === 'Pendency' || tab === 'Repairs' ? '' : 'Open a booking to see its container dates and change them; they save to the booking, so its Container info tab and Lifecycle show the same.'}</p>
        </div>
        {tab !== 'Pendency' && tab !== 'Repairs' && <div className="flex items-center gap-2">
        {isRks && <span className="text-sm text-muted">Today {bkDate(today)}</span>}
        <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => setDaily(true)} disabled={boxes === null}>Daily list</button>
        <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => void excel()} disabled={!rows.length}><Download size={14} /> Excel</button>
        </div>}
      </div>
      {isRks ? (
        // RKS (Ameya 19 Dec): two sections, Tracking (the open bookings) and Reports (only the reports); All / Import / Export is a filter in Tracking
        <nav className="flex gap-1 border-b border-line text-sm" aria-label="MNR sections">
          {([['Tracking', !isReport, () => setTab(lastTrack)], ['Reports', isReport, () => setTab(lastReport)]] as const).map(([label, on, go]) => (
            <button key={label} onClick={go} aria-current={on ? 'page' : undefined}
              className={`-mb-px border-b-2 px-4 py-2 font-medium ${on ? 'border-brand text-heading' : 'border-transparent text-muted hover:text-heading'}`}>{label}</button>))}
        </nav>
      ) : (
      <div className="inline-flex rounded-md border border-line bg-surface-2 p-0.5 text-sm">
        {tabs.map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded px-3 py-1 ${tab === t ? 'bg-surface font-semibold text-heading shadow-sm' : 'text-muted'}`}>{t === 'Pendency' ? 'Pendency report' : t === 'Repairs' ? 'Repairs report' : `${t} · ${nOf[t]} booking${nOf[t] === 1 ? '' : 's'}`}</button>)}
        <span className="px-3 py-1 text-muted">Today {bkDate(today)}</span>
      </div>)}
      {isRks && isReport && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <select aria-label="Report" className="bk-input !w-auto font-semibold" value={tab} onChange={(e) => setTab(e.target.value as Tab)}>
            <option value="Pendency">Pendency report</option><option value="Repairs">Repairs report</option>
          </select>
          <span className="text-muted">Today {bkDate(today)}</span>
        </div>
      )}
      {tab === 'Repairs' ? <MnrRepairReports today={today} companyName={companyName} logo={logo} /> : tab === 'Pendency' ? (boxes === null ? <p className="bk-caption">Loading</p> : <MnrPendencyReport boxes={boxes} today={today} companyName={companyName} logo={logo} fpodReady={fpodReady} />) : (
      <BkCard>
        <div className="flex flex-wrap gap-2">
          {filters.map((f) => <button key={f.id} onClick={() => setFilter(f.id)} className={`rounded-full border px-3 py-1 text-[13px] ${filter === f.id ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line'}`}>{f.label} <span className="ml-1 text-muted">{counts[f.id]}</span></button>)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          {isRks && <select aria-label="Type" className="bk-input !w-auto font-semibold" value={tab} onChange={(e) => setTab(e.target.value as Tab)}>
            {TABS.map((t) => <option key={t} value={t}>{t === 'All' ? 'Imports and exports' : `${t}s`} · {nOf[t]} booking{nOf[t] === 1 ? '' : 's'}</option>)}</select>}
          {tab === 'Import' && <select aria-label="Where" className="bk-input !w-auto" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">Where: All</option>{IMPORT_STAGES.filter((s) => whereCounts[s]).map((s) => <option key={s} value={s}>{s} ({whereCounts[s]})</option>)}</select>}
          <select aria-label={tab === 'Import' ? 'Customer' : tab === 'Export' ? 'Shipper' : 'Customer or shipper'} className="bk-input !w-auto" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">{tab === 'Import' ? 'Customer' : tab === 'Export' ? 'Shipper' : 'Customer or shipper'}: All</option>{customers.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <select aria-label="Line" className="bk-input !w-auto" value={line} onChange={(e) => setLine(e.target.value)}><option value="">Line: All</option>{lines.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <input aria-label="Search" className="bk-input !w-72" placeholder="Booking, container, HBL or MBL no." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {boxes === null ? <p className="bk-caption mt-4">Loading</p> : !rows.length ? <p className="bk-muted mt-4 text-[13px]">Nothing matches.</p> : (
          <div className="mt-3 overflow-x-auto">
            <table className="bk-table min-w-[56rem]">
              <thead>{tab === 'All'
                ? <tr>{!isRks && <th />}<th>Booking · route</th><th>Customer or shipper · line</th><th>Containers</th><th>Where they are</th><th>DO to customer</th><th>Free days end · cut-off</th><th>Left</th></tr>
                : tab === 'Import'
                ? <tr>{!isRks && <th />}<th>Booking · route</th><th>Customer · line</th><th>Containers</th><th>Where they are</th><th>DO to customer</th><th>Free days end</th><th>Left</th></tr>
                : <tr>{!isRks && <th />}<th>Booking · route</th><th>Shipper · line</th><th>Containers</th><th>Empty picked up</th><th>Stuffed</th><th>Gated in at POL</th><th>Loaded</th><th>Gate-in cut-off</th><th>POL free days</th></tr>}</thead>
              <tbody>
                {rows.map((b) => <BookingRow key={b.ff_id} b={b} dos={dos} mixed={tab === 'All'} onOpen={() => openBooking(b.ff_id)} today={today} q={q} arrow={!isRks} />)}
              </tbody>
            </table>
          </div>
        )}
        {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
        <p className="bk-caption mt-3">One row per booking, worst container first; bookings at POL or sailed come last, then those with no containers added. Red: over · Amber: 3 days or fewer · Green: more · Grey: not started or done. Showing {rows.length} of {base.length}.{notYet && ` Not shown yet: ${notYet}.`}</p>
      </BkCard>)}
      {daily && <DailyModal bookings={shown} today={today} companyName={companyName} logo={logo} onClose={() => setDaily(false)} />}
    </div>
  )
}

/** The daily MNR list: what needs a look today. In the app, with Excel and PDF. No amounts. */
function DailyModal({ bookings, today, companyName, logo, onClose, eir = true }: { eir?: boolean; bookings: MnrBooking[]; today: string; companyName: string; logo: string | null | undefined; onClose: () => void }) {
  const items = useMemo(() => dailyList(bookings, today, eir), [bookings, today, eir])
  const sections = useMemo(() => { const m = new Map<string, typeof items>(); for (const i of items) m.set(i.section, [...(m.get(i.section) ?? []), i]); return [...m] }, [items])
  const [msg, setMsg] = useState('')
  const spec = () => ({ title: 'Daily MNR list', ...sheetBrand(companyName, logo), heading: ['Daily MNR list', `Date: ${bkDate(today)}`], noGroups: true,
    cols: ['Section', 'Booking', 'Customer or shipper', 'What'].map((label) => ({ label, group: 'MNR' })), rows: items.map((i) => [i.section, i.ref, i.party, i.detail]) })
  return (
    <Modal open onClose={onClose} wide title="Daily MNR list" subtitle={`As on ${bkDate(today)} · ${items.length} item${items.length === 1 ? '' : 's'}`}
      footer={<div className="flex w-full items-center justify-between"><span className="bk-caption" role="status">{msg}</span>
        <div className="flex gap-2">
          <button className="rounded-md border border-line px-3 py-1.5 text-sm" disabled={!items.length} onClick={async () => setMsg(await downloadXlsx(spec(), `MNR_daily_${today}.xlsx`))}>Excel</button>
          <button className="rounded-md border border-line px-3 py-1.5 text-sm" disabled={!items.length} onClick={async () => setMsg(await downloadPdf(spec(), `MNR_daily_${today}.pdf`))}>PDF</button>
          <button className="rounded-md bg-brand px-3 py-1.5 text-sm text-white" onClick={onClose}>Done</button></div></div>}>
      {!items.length ? <p className="bk-muted text-[13px]">Nothing needs a look today.</p> : (
        <div className="space-y-4" data-testid="mnr-daily">
          {sections.map(([name, list]) => (
            <section key={name}><h4 className="text-sm font-semibold">{name} <span className="font-normal text-muted">· {list.length}</span></h4>
              <ul className="mt-1 divide-y divide-line text-[13px]">{list.map((i, k) => (
                <li key={name + i.ref + k} className="flex flex-wrap gap-x-3 py-1.5"><Link to={`/freight/${i.ffId}?tab=containers`} className="font-semibold text-brand">{i.ref}</Link><span className="text-muted">{i.party}</span><span>{i.detail}</span></li>
              ))}</ul></section>
          ))}
        </div>
      )}
    </Modal>
  )
}

const D = (v: string | null) => (v ? bkDate(v, true) : '–')

/** RKS (Ameya 19 Dec, "remove the arrows from the Mnr tab"): no arrow column; the whole row still opens the booking. Kinetic keeps its arrow. */
function BookingRow({ b, dos, mixed, onOpen, today, q, arrow, fromPort = false }: { b: MnrBooking; dos: Map<string, MnrDo> | null | undefined; mixed: boolean; onOpen: () => void; today: string; q: string; arrow: boolean; /** Kinetic: the free days of every import start at the port */ fromPort?: boolean }) {
  const imp = b.type === 'Import'
  const w = b.worst
  const rks = !arrow // Kinetic keeps its arrow and its look; RKS gets the 19 Dec styling
  const TONES = rks ? TONE_RKS : TONE
  // RKS motion 61: the days-left pill pops once when the booking moves into a new band (green, amber at 3 days or fewer, red when over)
  const bandPop = useChangeClass(b.tone, 'm-pop', 320)
  const count = (n: number) => <span className={n === b.boxes.length ? `text-emerald-700${rks ? ' dark:text-emerald-300 font-medium' : ''}` : n ? `text-amber-700${rks ? ' dark:text-amber-300 font-medium' : ''}` : 'text-muted'}>{n} of {b.boxes.length}</span>
  // the days-left value; on RKS in a soft pill of its tone
  const left = (v: ReactNode) => (rks && b.tone !== 'grey' ? <span className={`inline-flex rounded-full px-2 py-0.5 ${PILL_RKS[b.tone]} ${bandPop}`}>{v}</span> : v)
  const latest = (f: (x: MnrBox) => string | null) => { const ds = b.boxes.map(f).filter(Boolean) as string[]; return ds.length ? bkDate(ds.sort()[ds.length - 1], true) : '' }
  const cutoff = b.head.cutoff_on
  const cutoffCell = cutoff ? (!b.noBoxes && b.nLoaded === b.boxes.length ? 'Sailed' : <><span className="font-semibold">{bkDate(cutoff, true)}</span><div className="bk-caption">{daysBetween(today, cutoff) < 0 ? 'passed' : daysBetween(today, cutoff) === 0 ? 'today' : `in ${daysBetween(today, cutoff)} day${daysBetween(today, cutoff) === 1 ? '' : 's'}`}</div></>) : <span className="bk-muted">–</span>
  const polCell = b.polStopped ? <>Stopped<div className="bk-caption font-normal">all gated in</div></> : b.polLeft === null ? <span className="bk-muted font-normal">{b.noBoxes ? '–' : 'No clock'}</span> : left(b.polLeft < 0 ? `${-b.polLeft} over` : `${b.polLeft} left`)
  const noBox = <><div className={`font-semibold text-amber-700${rks ? ' dark:text-amber-300' : ''}`}>No containers added</div><div className="bk-caption">{imp ? (b.stage === 'Sailed' ? `sailed ${D(b.head.sailed_on)}` : `ETD ${D(b.head.etd)} · ETA ${D(b.head.eta)}`) : `ETD ${D(b.head.etd)}`}</div></>
  // the HBL or MBL number shows under the route when the search found the booking by it
  const s = q.trim().toLowerCase().replace(/\s+/g, '')
  const hit = (v: string | null | undefined) => !!s && !!v && v.toLowerCase().replace(/\s+/g, '').includes(s)
  const bl = [hit(b.head.hbl_no) ? `HBL ${b.head.hbl_no}` : '', hit(b.head.mbl_no) ? `MBL ${b.head.mbl_no}` : ''].filter(Boolean).join(' · ')
  return (
      <tr className={rks ? 'cursor-pointer' : 'cursor-pointer hover:bg-surface-2/60'} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }} tabIndex={0} aria-label={`Open ${b.ref} on MNR`}>
        {arrow && <td className="w-6 text-muted"><ChevronRight size={14} /></td>}
        <td><div className="flex items-center gap-2"><span className={`inline-block h-2 w-2 rounded-full ${DOT[rks ? rowTone(b) : b.tone]}`} />
          <div><div className="flex items-center gap-1.5"><span className={`font-semibold ${rks ? 'text-accent' : 'text-brand'}`}>{b.ref}</span>
            {mixed && <span className={rks ? `rounded-full px-2 py-px text-[10.5px] font-semibold ${imp ? 'bg-sky-50 text-sky-800 dark:bg-sky-300/10 dark:text-sky-200' : 'bg-violet-50 text-violet-800 dark:bg-violet-300/10 dark:text-violet-200'}` : `rounded px-1.5 text-[11px] font-semibold ${imp ? 'bg-sky-100 text-sky-800' : 'bg-violet-100 text-violet-800'}`}>{imp ? 'Import' : 'Export'}</span>}</div>
            <div className="bk-caption">{b.route}</div>{/* a phone shows the first column only: the days left stand in it */}{rks && imp && (b.nNotSet > 0 || w) && <div className={`mt-0.5 text-[12.5px] font-semibold md:hidden ${b.nNotSet && !w ? 'text-red-700 dark:text-red-300' : TONES[b.tone]}`}>{w ? `${leftText(w)} · ${D(w.free_ends_on)}` : 'Free days not set'}</div>}{bl && <div className="bk-caption bk-mono text-brand">{bl}</div>}</div></div></td>
        <td><div className={rks ? 'font-medium text-text' : ''}>{b.customer}</div><div className="bk-caption">{b.line}</div></td>
        <td><div>{b.sizes || <span className="bk-muted">–</span>}</div>{b.noBoxes && b.sizes && <div className="bk-caption">as booked</div>}</td>
        {imp ? (<>
          <td>{b.noBoxes ? noBox : <><div className={b.notStarted ? 'font-semibold' : ''}>{b.stageText}</div>
            {b.datesMissing.length > 0 && <div className={`bk-caption text-amber-700${rks ? ' dark:text-amber-300' : ''}`}>⚠ {b.datesMissing.length} date{b.datesMissing.length > 1 ? 's' : ''} missing</div>}
            {b.notStarted && <div className="bk-caption">{b.stage === 'Sailed' ? `sailed ${D(b.head.sailed_on)}` : `ETD ${D(b.head.etd)}`}</div>}</>}</td>
          <td><DoCell d={dos?.get(b.ff_id)} failed={dos === null} out={b.boxes.some((x) => outWithDo(x))} /></td>
          <td>{w ? <><div>{D(w.free_ends_on)}</div><div className="bk-caption">from {rks ? (fromPort || samePlace(b.head.pod, b.head.fpod, b.head.pod_port_id, b.head.fpod_port_id) ? 'port in' : `${(b.head.fpod ?? '').trim()} in`) : 'port in'} {D(w.clock_from)}</div></> : rks && b.nNotSet ? <span className="font-semibold text-red-700 dark:text-red-300">Free days not set<span className="bk-caption block font-normal">here since {D(b.boxes.find((x) => x.clock_from)?.clock_from ?? null)}</span></span> : <span className="bk-muted">{b.notStarted ? <>Starts at port in<div className="bk-caption">ETA {D(b.head.eta)}</div></> : '–'}</span>}</td>
          <td className={`font-semibold ${TONES[b.tone]}`}>{w ? left(leftText(w)) : '–'}</td>
        </>) : mixed ? (<>
          <td>{b.noBoxes ? noBox : <><div className={b.nLoaded === b.boxes.length ? 'font-semibold' : ''}>{b.exportText}</div><div className="bk-caption">ETD {D(b.head.etd)}</div></>}</td>
          <td><span className="bk-muted">–</span></td>
          <td>{cutoff ? <><div className="bk-caption">Gate-in cut-off</div>{cutoffCell}</> : <span className="bk-muted">–</span>}</td>
          <td className={`font-semibold ${TONES[b.tone]}`}>{b.polLeft !== null || b.polStopped ? <>{polCell}<div className="bk-caption font-normal">POL free days</div></> : <span className="bk-muted font-normal">–</span>}</td>
        </>) : b.noBoxes ? (<>
          <td colSpan={4}>{noBox}</td>
          <td>{cutoffCell}</td>
          <td className="text-muted">–</td>
        </>) : (<>
          <td>{count(b.nPickup)}<div className="bk-caption">{latest((x) => x.empty_pickup_on)}</div></td>
          <td>{count(b.nStuffed)}<div className="bk-caption">{latest((x) => x.stuffed_on)}</div></td>
          <td>{count(b.nGated)}<div className="bk-caption">{latest((x) => x.gate_in_on)}</div></td>
          <td>{count(b.nLoaded)}<div className="bk-caption">{latest((x) => x.loaded_on)}</div></td>
          <td>{cutoffCell}</td>
          <td className={`font-semibold ${TONES[b.tone]}`}>{polCell}</td>
        </>)}
      </tr>
  )
}

/** Glass design (20 Dec): the MNR title row goes into the hero, except inside another page's tab, where it stays in place. */
function HeroOrHere({ inTab, children }: { inTab: boolean; children: ReactNode }) {
  return inTab ? <>{children}</> : <InHero>{children}</InHero>
}
