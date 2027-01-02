import { useDepositsPart } from '../deposits/DepositsHome'
import { QuickButton } from '../quick/QuickParts'
import { DocDropCard } from './DocDropCard'
import { withWish } from '../../lib/season'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { firstName } from '../../lib/firstName'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useBlApprovalCount, useBlApprovalsOn } from '../../lib/blApprovals'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { Card, OpsPage, Skel, Stat } from '../ops/ui'
import { useOpsRole } from '../ops/role'
import { freeEnding, loadAdminMoney, loadBase, MyDay, type AdminMoney, type Base } from '../ops/OpsHome'
import { chipOf, isLive, loadFreeDays, type FreeRow } from '../ops/data'
import { addDays, arrivalWords, fmtDay, isoDay, plural, todayIso } from '../ops/format'
import { AgentDueNote } from '../kinetic/AgentDueNote'
import { CutoffsCard, FleetByPortCard, NvStepsCard, useKlNvoccHome, type KlNvoccHome } from '../../pages/kinetic/KlHome'
import { fmtMoney, homeApprovals, type HomeNvBooking } from '../../pages/kinetic/klHome'
import { nvArriving15, nvNoHbl, nvOpen, nvPick, nvSailing15 } from '../../lib/klFigures'
import { useNvLists } from '../../lib/nvLists'
import { loadUnbilled, type Unbilled } from '../../lib/unbilled'
import type { KlHomeParts, KlWeekLine } from '../ops/RksAdminHome'
import { useKlBlPending } from '../kinetic/KlBlPending'
import { OpsHome } from '../ops/OpsHome'
import { useHomeCards } from '../ops/homeCards'
import { StaffWorkHome } from '../ops/StaffWorkHome'
import { MdHomeKl } from '../md/MdHomeKl'
import { useMdView } from '../../lib/simpleView'
import { useMyLanes } from '../ops/useDeliveryOrders'
import { useFeature, useFeaturesRead } from '../../lib/features'
import { ActionList, HeroFigures } from '../ui/rksCards'
import { PhoneFold } from '../ops/HomeSections'
import { igmPart, useIgmDue } from '../ops/IgmToFile'
import { supabase } from '../../lib/supabaseClient'
import { loadNvBookings } from '../../pages/kinetic/klHomeData'
import { klBookings, type KlBooking } from '../../lib/klBoxes'
import { readKlBoxesTogether } from '../../lib/klBoxesTogether'
import { useNvDest } from '../kinetic/KlDestBoxes'
import type { NvDest } from '../../lib/klDestBoxes'
import { NoEtaNote } from '../ops/NoEtaNote'
import { useAuthStore } from '../../store/useAuthStore'

/**
 * Kinetic Home (18 Dec, RKS-style). Kinetic only: RKS keeps OpsHome as it is. Built from the RKS Home's own pieces (Stat, Card,
 * ByStage, MyDay, the money loader) and laid out like it: one row of tiles for the bookings, one for the boxes, the
 * Admin-only money row, then a few cards. Tiles cover NVOCC and freight forwarding together; each opens its own list.
 * The NVOCC warnings (boxes out too long, free days ending, expired CROs, MSDS, M&R estimates, short ports, agreements ending) are
 * in the morning summary. Staff get one "My day" list (the RKS My day items and the NVOCC steps) and never a money
 * tile. Every number waits behind a grey placeholder, never a "0" flash.
 */
const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const todayLong = () => withWish(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()))

/** The freight forwarding half: the RKS Home's own loaders. Staff read the free-days list without any money column (0611). */
function useFfHome(admin: boolean) {
  const access = useAccess()
  const ready = admin || access.loaded
  const ffOk = admin || access.any((k) => k === 'bookings.list.view' || k === 'kbookings.ff_list.view' || k === 'rb.shipment.view')
  const ffNew = admin || access.can('kbookings.ff_new.use') || access.can('bookings.list.view')
  const [base, setBase] = useState<Base | undefined>(undefined)
  const [free, setFree] = useState<FreeRow[] | null | undefined>(undefined)
  const [money, setMoney] = useState<AdminMoney | undefined>(undefined)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!ready || !ffOk) return
    let live = true
    void (async () => {
      try {
        const [b, f] = await Promise.all([loadBase(), loadFreeDays(admin)])
        // no invoice, SOA or profit query is sent for staff
        const m = admin ? await loadAdminMoney(b.bookings, f.rows) : undefined
        if (!live) return
        setBase(b); setFree(f.error ? null : f.rows); setMoney(m)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [ready, ffOk, admin])
  const today = todayIso()
  const loaded = !!base && free !== undefined && (!admin || !!money)
  const liveB = useMemo(() => (base?.bookings ?? []).filter(isLive), [base])
  const arriving = useMemo(() => liveB.filter((b) => { const d = isoDay(b.eta); return !!d && d >= today && d <= addDays(today, 7) }), [liveB, today])
  // K-F59: a live booking not yet arrived with no port ETA can never count as arriving
  const etaMissing = liveB.filter((b) => ['booked', 'transit'].includes(chipOf(b).kind) && !isoDay(b.eta)).length
  const ending = free ? freeEnding(free, today) : []
  const underDetention = free ? free.filter((r) => !r.returned && r.over > 0).length : 0
  const madeThisMonth = (base?.bookings ?? []).filter((b) => (isoDay(b.created) ?? '').startsWith(today.slice(0, 7))).length
  return { ready, ffOk, ffNew, base, free, money, err, loaded, liveB, arriving, etaMissing, ending, underDetention, madeThisMonth }
}
type FfHome = ReturnType<typeof useFfHome>

/**
 * Which Home a Kinetic login opens on. Staff with a job of their own (documents, containers, accounts) get the one work list, as at RKS (switch my_work); every other
 * login, and every login while the switch is off, keeps the Home below.
 */
export function KlHomePage() {
  const { admin } = useOpsRole()
  const cards = useHomeCards(), lanes = useMyLanes(), read = useFeaturesRead(), work = useFeature('my_work'), md = useMdView()
  if (!cards.loaded || !lanes.loaded || !read) return null
  if (md) return <MdHomeKl />
  return !admin && work && (lanes.documents || lanes.containers || lanes.accounts) ? <StaffWorkHome cards={cards} kl={{ actions: <NewButtons /> }} /> : <KlCardHome />
}

function NewButtons() {
  const access = useAccess(), nav = useNavigate()
  const nv = access.can('kbookings.nvocc_new.use'), ff = access.can('kbookings.ff_new.use') || access.can('bookings.list.view')
  if (!nv && !ff) return null
  return <div className="flex flex-wrap gap-2">
    {nv && <button type="button" className="ops-btn ops-btn-primary min-h-10" onClick={() => nav('/nvocc?new=1')}>New NVOCC booking</button>}
    {ff && <button type="button" className={`ops-btn min-h-10 ${nv ? '' : 'ops-btn-primary'}`} onClick={() => nav('/freight?new=1')}>New freight booking</button>}
  </div>
}

const LANES_ALL = { docs: true, box: true, money: false }
const weekLine = (b: HomeNvBooking): KlWeekLine => ({ id: b.id, ref: b.ref, customer: b.customer ?? '', pol: b.pol ?? '', pod: b.pod ?? '', vessel: b.vessel ?? '', etd: b.etd, eta: b.eta, sailed: ['Sailed', 'BL released'].includes(b.status) })

/** The one Kinetic Home of an Admin: the RKS Home with the NVOCC lines in its own cards, each figure opening exactly what it counts (lib/klFigures.ts). */
function KlOneHome({ nv, ff, actions, dest }: { nv: KlNvoccHome; ff: FfHome; actions: ReactNode; dest: NvDest | null | undefined }) {
  const t = useKlTodo(nv, LANES_ALL, true), igm = useIgmDue('read', true), deposits = useDepositsPart(true)
  const [bills, setBills] = useState<Unbilled[] | null | undefined>(undefined)
  useEffect(() => { let live = true; void loadUnbilled().then((r) => { if (live) setBills(r) }, () => { if (live) setBills(null) }); return () => { live = false } }, [])
  const lists = useNvLists(), rows = lists && nv.bookings?.rows, today = nv.today, cut = !!nv.cutoffs?.alerts.length || !!nv.cutoffs?.error
  const unbilled = bills ? { nvocc: bills.filter((r) => r.kind === 'nvocc').length, freight: bills.filter((r) => r.kind !== 'nvocc').length } : null
  const one: NonNullable<KlHomeParts['one']> = {
    // the cut-offs stand in their own card below, so they are not a line here
    todo: t.rows?.filter((r) => r.key !== 'cutoff').map((r) => ({ key: `nv:${r.key}`, title: r.title.replace(/^NVOCC (.)/, (_, c: string) => c.toUpperCase()), mark: r.key === 'appr' ? undefined : 'NVOCC', sub: r.sub, count: r.count, tone: r.tone, to: r.to })),
    note: t.noEta.length ? <NoEtaNote ships={t.noEta} one="NVOCC booking" to={(s) => `/nvocc/${encodeURIComponent(s.ref)}?tab=shipment`} /> : null,
    arriving: rows && nvPick(rows, lists.arriving15, (b) => nvArriving15(b, today)).map(weekLine), sailing: rows && nvPick(rows, lists.sailing15, (b) => nvSailing15(b, today)).map(weekLine),
    noHbl: rows ? { n: nvPick(rows, lists.nohbl, nvNoHbl).length, of: rows.filter(nvOpen).length } : undefined,
    unbilled, igm: igmPart(igm), deposits,
    cards: <PhoneFold id="nvocc" title="NVOCC steps, fleet and cut-offs"><div className={`m-stagger sd-home-grid grid grid-cols-1 gap-4 md:grid-cols-2 ${cut ? 'xl:grid-cols-3' : ''}`}><NvStepsCard h={nv} /><FleetByPortCard h={nv} />{cut && <CutoffsCard h={nv} />}</div></PhoneFold>,
  }
  return <OpsHome kl={{ hero: <KlHeroFigures nv={nv} ff={ff} open={nv.bookings ? nv.bookings.rows.filter(nvOpen).length : undefined} />, actions, dest, lead: <><AgentDueNote compact />{nv.bookings?.error && <p className="ops-err" role="alert">Could not read the NVOCC bookings: {nv.bookings.error}</p>}</>, one }} />
}

function KlCardHome() {
  const one = useFeature('one_home')
  const { admin } = useOpsRole()
  const user = useCurrentUser()
  const nav = useNavigate()
  const nv = useKlNvoccHome()
  const cards = useHomeCards()
  const ff = useFfHome(admin)
  // Siddharth, 2 Jan 2027 ("Add NVOCC boxes"): the NVOCC boxes at destination, for the Homes that show the containers card
  const dest = useNvDest(cards.has('containers'))
  const first = firstName(user?.name)
  const actions = (nv.canNew || ff.ffNew) ? (
    <div className="flex flex-wrap gap-2">
      <QuickButton />
      {nv.canNew && <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/nvocc?new=1')}>New NVOCC booking</button>}
      {ff.ffNew && <button type="button" className={`ops-btn ${nv.canNew ? '' : 'ops-btn-primary'}`} onClick={() => nav('/freight?new=1')}>New freight booking</button>}
    </div>
  ) : undefined
  // Siddharth, 21 Dec ("make Kinetic match RKS in full"): Admins get the RKS Home (hero figures, to-do, the week, containers, money,
  // Zoho, what is missing) with Kinetic's NVOCC figures in the hero and its NVOCC cards first. Staff keep the layout below.
  // Access plan (Siddharth, 22 Dec: Kinetic Home "same split as RKS"): a staff login with Home card ticks at Kinetic (SQL 2805) gets
  // this same Home, showing only its ticked cards, as at RKS.
  if (!admin && !cards.loaded) return null
  // E3 (switch one_home): Admins get ONE Home, the NVOCC side inside the same cards; everyone else, and the switch off, the two halves of before
  if (admin && one) return <KlOneHome nv={nv} ff={ff} actions={actions} dest={dest} />
  if (admin || cards.any) return <OpsHome kl={{ hero: <KlHeroFigures nv={nv} ff={ff} />, actions, dest, lead: <><AgentDueNote compact /><KlNvoccLead nv={nv} ff={ff} /></> }} />
  return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={todayLong()} actions={actions}>
      {ff.err && <p className="ops-err">{ff.err}</p>}
      {nv.bookings?.error && <p className="ops-err">Could not read the NVOCC bookings: {nv.bookings.error}</p>}
      <DocDropCard />
      <StaffHome nv={nv} ff={ff} />
    </OpsPage>
  )
}

/* ── Kinetic on the RKS Home (21 Dec) ───────────────────────── */

/** The hero figures: NVOCC first (Kinetic's main business), then freight, then the boxes. Each opens the list it counts. */
function KlHeroFigures({ nv, ff, open = nv.nv?.open }: { nv: KlNvoccHome; ff: FfHome; /** the one Home counts as the list it opens does; the Home of before keeps its own count */ open?: number }) {
  // Siddharth, 22 Dec: a figure that already stands in a card below on this login is left out here, so nothing shows twice
  const cards = useHomeCards()
  const boxLane = cards.has('containers')
  const arrivingBelow = nv.nvOk || nv.fleetOk || nv.dndOk || cards.has('freight') || cards.has('week')
  const nvN = nv.nvOk ? nv.nv?.arriving ?? 0 : 0
  const ffN = ff.ffOk ? ff.arriving.length : 0
  const read = (!nv.nvOk || !!nv.nv) && (!ff.ffOk || ff.loaded)
  const dndOn = nv.dndOk && !!nv.dnd && !nv.dnd.missing
  const running = (dndOn ? nv.running.length : 0) + (ff.ffOk && ff.free ? ff.underDetention : 0)
  const runRead = (!nv.dndOk || !!nv.dnd) && (!ff.ffOk || ff.loaded)
  const items = [
    ...(nv.nvOk ? [{ label: 'Open NVOCC bookings', value: open, note: nv.nv ? `${nv.nv.madeThisMonth} made this month · ${nv.nv.onWater} on board` : undefined, to: '/nvocc?show=open' }] : []),
    ...(ff.ffOk ? [{ label: 'Open freight bookings', value: ff.loaded ? ff.liveB.length : undefined, note: ff.loaded ? `${ff.madeThisMonth} made this month` : undefined, to: '/freight?view=open' }] : []),
    ...((nv.nvOk || ff.ffOk) && !arrivingBelow ? [{ label: 'Arriving in 7 days', value: read ? nvN + ffN : undefined, note: read ? `${nvN} NVOCC · ${ffN} freight` : undefined, to: nvN || !ff.ffOk ? '/nvocc?show=arriving' : '/freight?view=arriving' }] : []),
    ...(nv.fleetOk && !boxLane ? [{ label: 'Boxes available', value: nv.bc ? nv.bc.available : undefined, note: nv.bc ? `of ${nv.bc.total} · ${nv.bc.mnr} in M&R` : undefined, to: '/fleet' }] : []),
    ...((nv.dndOk || ff.ffOk) && !boxLane ? [{ label: 'Detention running', value: runRead ? running : undefined, note: running ? 'boxes and containers over free days' : 'nothing over free days', tone: running ? 'danger' as const : undefined, to: dndOn && nv.running.length ? '/free-days?tab=dnd' : '/free-days?tab=tracking&which=freight&f=over' }] : []),
  ]
  return <HeroFigures testId="kl-home-figures" items={items} />
}

/** NVOCC cards above the freight ones: what needs someone today, the bookings by step, and the fleet by port. */
/**
 * Access plan (Siddharth, 22 Dec): Sudarshan's NVOCC lane. NVOCC bookings that have sailed (or are past ETD) with no invoice issued, and
 * issued invoices past their due date and not paid. Read only for people with the "freight not raised" Home card (and Admins).
 */
function useNvInvoiceDue(enabled: boolean, given: { id: string; etd: string | null; status: string; cancelled: boolean }[] | undefined, haveList: boolean, today: string) {
  // without the NVOCC list tick (Sudarshan) the bookings are read here for this card only
  const company = useAuthStore((s) => s.activeCompanyId)
  const [own, setOwn] = useState<typeof given>(undefined)
  useEffect(() => {
    if (!enabled || haveList) return
    let live = true
    void loadNvBookings(company).then((r) => { if (live) setOwn(r.bookings.rows) }, () => { if (live) setOwn([]) })
    return () => { live = false }
  }, [enabled, haveList, company])
  const rows = haveList ? given : own
  const [inv, setInv] = useState<{ booking_id: string; status: string | null; paid_at: string | null; due_date: string | null }[] | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setInv(null); return }
    let live = true
    void Promise.resolve(supabase.from('invoices').select('booking_id, status, paid_at, due_date').not('booking_id', 'is', null).is('deleted_at', null).limit(5000))
      .then(({ data, error }) => { if (live) setInv(error ? null : ((data ?? []) as typeof inv)) }, () => { if (live) setInv(null) })
    return () => { live = false }
  }, [enabled])
  return useMemo(() => {
    if (!enabled || inv === null) return null
    if (inv === undefined || !rows) return undefined
    const issued = inv.filter((i) => !['Draft', 'Cancelled', 'Void'].includes(i.status ?? ''))
    const has = new Set(issued.map((i) => i.booking_id))
    const notRaised = rows.filter((b) => !b.cancelled && !['Closed', 'Cancelled', 'Void', 'Voided'].includes(b.status) && !!b.etd && b.etd.slice(0, 10) <= today && !has.has(b.id)).length
    const unpaid = issued.filter((i) => !i.paid_at && i.status !== 'Paid' && !!i.due_date && i.due_date.slice(0, 10) < today).length
    return { notRaised, unpaid }
  }, [enabled, inv, rows, today])
}

/** Open NVOCC bookings with their containers (SQL 3565): what somebody has to enter or decide. */
function useNvContainers(enabled: boolean): KlBooking[] | null | undefined {
  const [rows, setRows] = useState<KlBooking[] | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void readKlBoxesTogether().then((r) => { if (live) setRows(r.rows ? klBookings(r.rows) : null) }, () => { if (live) setRows(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? rows : null
}

/** NVOCC bookings with nothing open any more, for an Admin (the list under All empties back, SQL 3564). */
function useReadyToClose(on: boolean): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!on) return
    let live = true
    void Promise.resolve(supabase.rpc('kl_close_list')).then(({ data }) => { if (live) setN(((data ?? []) as { kind: string; would_close: boolean }[]).filter((r) => r.kind === 'NVOCC' && r.would_close).length) }, () => undefined)
    return () => { live = false }
  }, [on])
  return n
}

type Lanes = { docs: boolean; box: boolean; money: boolean }
/** What needs someone on the NVOCC side, one line per kind, and the bookings with no arrival date. */
function useKlTodo(nv: KlNvoccHome, lane: Lanes, admin: boolean) {
  // Access plan (22 Dec): split by job, as RKS. Chitra (the "missing" card): BL, cut-offs and VGM. Dhananjay ("containers"): free days,
  // detention, boxes. Sudarshan ("freight"): NVOCC invoices not raised or unpaid. Admin: every row.
  const invDue = useNvInvoiceDue(lane.money, nv.bookings?.rows, nv.nvOk, nv.today)
  const cutoffN = nv.cutoffs?.alerts.length ?? 0
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const forMe = useApprovalsForMe()
  const [read, setRead] = useState(false)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setRead(true) }); return () => { live = false } }, [fetchApprovals])
  const blOn = useBlApprovalsOn(), bls = useBlApprovalCount()
  const important = useMemo(() => homeApprovals(blOn ? forMe.filter((a) => a.entityType !== 'bl_draft_to_real') : forMe), [forMe, blOn])
  const bl = useKlBlPending()
  const cont = useNvContainers(nv.nvOk || lane.box || lane.docs)
  const live = (cont ?? []).filter((b) => !b.allBack)
  const toEnter = live.filter((b) => b.head.ask || b.missing.length).length, unchecked = live.filter((b) => b.notChecked).length, holds = live.filter((b) => b.boxes.some((x) => x.customs?.status === 'waiting')).length
  // F143: open bookings not yet arrived with no arrival date; the voyage brings it to every booking on that ship
  const noEta = live.filter((b) => !b.head.eta && b.head.stage_no < 5).map((b) => ({ id: b.id, ref: b.ref }))
  const dndOn = nv.dndOk && !!nv.dnd && !nv.dnd.missing
  const done = useReadyToClose(admin)
  const rowsAll = !read || (bl.count === undefined && !bl.error) || (nv.dndOk && !nv.dnd) || invDue === undefined || cont === undefined ? undefined : [
    ...(holds ? [{ key: 'customs', title: 'Customs holds to approve', sub: 'Days to leave out of the detention', count: holds, tone: 'accent' as const, to: '/free-days?tab=tracking&nf=customs', button: 'Decide' }] : []),
    ...(unchecked ? [{ key: 'check', title: 'NVOCC free days to check', sub: 'A container is running on free days that are not set or not checked', count: unchecked, tone: 'danger' as const, to: '/free-days?tab=tracking&nf=check', button: 'Check' }] : []),
    ...(toEnter ? [{ key: 'dates', title: 'NVOCC dates to enter', sub: 'The planned day has passed, or a date is missing', count: toEnter, tone: 'warn' as const, to: '/free-days?tab=tracking&nf=ask', button: 'Enter' }] : []),
    ...(done ? [{ key: 'close', title: 'NVOCC bookings ready to close', sub: 'Every empty is back, paid and settled', count: done, tone: 'accent' as const, to: '/free-days?tab=tracking&nf=back', button: 'Close' }] : []),
    ...(cutoffN ? [{ key: 'cutoff', title: 'Cut-offs and VGM', sub: 'Documents, VGM or cut-off due', count: cutoffN, tone: 'warn' as const, to: '/nvocc', button: 'Open' }] : []),
    ...(invDue && invDue.notRaised ? [{ key: 'invraise', title: 'NVOCC invoices not raised', sub: 'Sailed with no invoice issued', count: invDue.notRaised, tone: 'warn' as const, to: '/accounts', button: 'Open' }] : []),
    ...(invDue && invDue.unpaid ? [{ key: 'invunpaid', title: 'NVOCC invoices unpaid', sub: 'Past the due date', count: invDue.unpaid, tone: 'danger' as const, to: '/accounts', button: 'Open' }] : []),
    ...(bl.count && bl.count.n ? [{ key: 'bl', title: 'NVOCC BL pending', sub: bl.count.red ? `${bl.count.red} red · ${bl.count.export} export, ${bl.count.import} import` : `${bl.count.export} export, ${bl.count.import} import`, count: bl.count.n, tone: (bl.count.red ? 'danger' : 'warn') as 'danger' | 'warn', to: '/nvocc?show=bl', button: 'Open' }] : []),
    ...(bls ? [{ key: 'blappr', title: 'BLs to approve', sub: 'Your yes puts our signature on', count: bls, tone: 'accent' as const, to: '/bl-approvals', button: 'Open' }] : []),
    ...(important.length ? [{ key: 'appr', title: 'Waiting for your approval', sub: 'Important requests only', count: important.length, tone: 'accent' as const, to: '/approvals', button: 'Decide' }] : []),
    ...(dndOn && nv.ending.length ? [{ key: 'free', title: 'NVOCC free days ending', sub: 'Within 3 days', count: nv.ending.length, tone: 'warn' as const, to: '/free-days?tab=dnd', button: 'Open' }] : []),
    ...(dndOn && nv.running.length ? [{ key: 'dnd', title: 'NVOCC detention running', sub: nv.seesAmounts && nv.unbilled.length ? `${nv.unbilled.map(([c, v]) => fmtMoney(c, v)).join(' · ')} not billed` : 'Boxes over their free days', count: nv.running.length, tone: 'danger' as const, to: '/free-days?tab=dnd', button: 'Open' }] : []),
    ...(nv.fleetOk && nv.bc && nv.bc.unknown ? [{ key: 'moves', title: 'Boxes with no move recorded', sub: 'Fleet', count: nv.bc.unknown, tone: 'warn' as const, to: '/fleet', button: 'Fix' }] : []),
  ]
  return { rows: rowsAll, noEta }
}

function KlNvoccLead({ nv, ff }: { nv: KlNvoccHome; ff: FfHome }) {
  const cards = useHomeCards()
  const lane = { docs: cards.admin || cards.has('missing'), box: cards.admin || cards.has('containers'), money: cards.admin || cards.has('freight') }
  const { rows: rowsAll, noEta } = useKlTodo(nv, lane, cards.admin)
  const LANE: Record<string, keyof typeof lane | 'admin'> = { cutoff: 'docs', bl: 'docs', invraise: 'money', invunpaid: 'money', appr: 'admin', close: 'admin', free: 'box', dnd: 'box', moves: 'box', customs: 'admin', check: 'box', dates: 'box' }
  const rows = rowsAll?.filter((r) => cards.admin || (LANE[r.key] !== 'admin' && lane[LANE[r.key] as keyof typeof lane]))
  if (!nv.nvOk && !nv.fleetOk && !nv.dndOk && !lane.money) return null
  return (
    <>
      <div className="m-stagger g12-66 grid grid-cols-1">
        <Card title="NVOCC: needs you today" right={<a className="ops-link" href="/nvocc">NVOCC bookings</a>}>
          <div data-testid="kl-home-todo"><ActionList rows={rows} empty="Nothing on the NVOCC side needs you today." /></div>
          {(lane.docs || lane.box) && noEta.length > 0 && <div className="px-4 pb-3"><NoEtaNote ships={noEta} one="NVOCC booking" to={(s) => `/nvocc/${encodeURIComponent(s.ref)}?tab=shipment`} /></div>}
        </Card>
        <Arriving nv={nv} ff={ff} />
      </div>
      {((nv.nvOk && lane.docs) || (nv.fleetOk && lane.box)) && <PhoneFold id="nvocc" title="NVOCC steps, fleet and cut-offs">
      <div className={`m-stagger sd-home-grid grid grid-cols-1 gap-4 ${[nv.nvOk && lane.docs, nv.fleetOk && lane.box, nv.nvOk && lane.docs].filter(Boolean).length === 3 ? 'md:grid-cols-2 xl:grid-cols-3' : 'xl:grid-cols-2'}`}>
        {nv.nvOk && lane.docs && <NvStepsCard h={nv} />}
        {nv.fleetOk && lane.box && <FleetByPortCard h={nv} />}
        {nv.nvOk && lane.docs && <CutoffsCard h={nv} />}
      </div>
      </PhoneFold>}
    </>
  )
}

/* ── tiles shared by both layouts ───────────────────────────── */

/** Open NVOCC bookings, open freight bookings and arriving in 7 days (both kinds), each only for people with that list's tick. */
function BookingTiles({ nv, ff }: { nv: KlNvoccHome; ff: FfHome }) {
  const read = (!nv.nvOk || !!nv.nv) && (!ff.ffOk || ff.loaded)
  const nvN = nv.nvOk ? nv.nv?.arriving ?? 0 : 0
  const ffN = ff.ffOk ? ff.arriving.length : 0
  const missing = (nv.nvOk ? nv.nv?.etaMissing ?? 0 : 0) + (ff.ffOk && ff.loaded ? ff.etaMissing : 0)
  const none = nvN + ffN === 0 && missing > 0 // K-F59: with ETAs not set, "0" would be wrong
  const note = [nv.nvOk ? `${nvN} NVOCC` : '', ff.ffOk ? `${ffN} freight` : '', missing ? `ETA not set on ${missing}` : ''].filter(Boolean).join(' · ')
  return (
    <>
      {nv.nvOk && <Stat label="Open NVOCC bookings" value={nv.nv ? nv.nv.open : undefined} note={nv.nv ? `${nv.nv.madeThisMonth} made this month · ${nv.nv.onWater} on board` : ''} to="/nvocc?show=open" />}
      {ff.ffOk && <Stat label="Open freight bookings" value={ff.loaded ? ff.liveB.length : undefined} note={ff.loaded ? `${ff.madeThisMonth} made this month` : ''} to="/freight?view=open" />}
      {(nv.nvOk || ff.ffOk) && (
        <Stat label="Arriving in 7 days" value={read ? (none ? 'Not set' : nvN + ffN) : undefined} tone={read && none ? 'warn' : undefined} note={read ? note : ''}
          to={nv.nvOk && (nvN > 0 || !ff.ffOk || ffN === 0) ? '/nvocc?show=arriving' : '/freight?view=arriving'} />
      )}
    </>
  )
}

/** Boxes available, boxes out, free days ending and detention running (NVOCC boxes and freight containers together). */
function BoxTiles({ nv, ff }: { nv: KlNvoccHome; ff: FfHome }) {
  const bc = nv.bc
  const read = (!nv.dndOk || !!nv.dnd) && (!ff.ffOk || ff.loaded)
  const dndOn = nv.dndOk && !!nv.dnd && !nv.dnd.missing
  const nvEnding = dndOn ? nv.ending.length : 0
  const ffEnding = ff.ffOk && ff.free ? ff.ending.length : 0
  const nvRunning = dndOn ? nv.running.length : 0
  const ffOver = ff.ffOk && ff.free ? ff.underDetention : 0
  const showFree = nv.dndOk || ff.ffOk
  // each tile opens the list it counts; with both lists it opens the one that has something, NVOCC first
  const to = (nvN: number, ffN: number, ffLink: string) => (nv.dndOk && (nvN > 0 || !ff.ffOk || ffN === 0) ? '/free-days?tab=dnd' : ffLink)
  const parts = (nvN: number, ffN: number) => [
    nv.dndOk ? (dndOn ? plural(nvN, 'NVOCC box', 'NVOCC boxes') : 'NVOCC free days not switched on') : '',
    ff.ffOk ? (ff.free === null ? 'freight list not ready' : plural(ffN, 'freight container')) : '',
  ].filter(Boolean)
  return (
    <>
      {nv.fleetOk && (
        <Stat label="Boxes available" value={bc ? bc.available : undefined} to="/fleet"
          note={bc ? `of ${bc.total} in the fleet · ${bc.mnr} in M&R${bc.unknown ? ` · ${bc.unknown} with no move recorded` : ''}` : ''} />
      )}
      {nv.fleetOk && (
        <Stat label="Boxes out" value={bc ? bc.outWithCustomer + bc.ladenAtPort + bc.onWater : undefined} to="/fleet"
          note={bc ? `${bc.outWithCustomer} with customers · ${bc.ladenAtPort} laden at port · ${bc.onWater} on board` : ''} />
      )}
      {showFree && (
        <Stat label="Free days ending" value={read ? nvEnding + ffEnding : undefined} tone={read && nvEnding + ffEnding ? 'warn' : undefined}
          note={read ? `${parts(nvEnding, ffEnding).join(' · ')}, within 3 days` : ''} to={to(nvEnding, ffEnding, '/free-days?tab=tracking&which=freight&f=soon')} />
      )}
      {showFree && (
        <Stat label="Detention running" value={read ? nvRunning + ffOver : undefined} tone={read && nvRunning + ffOver ? 'danger' : undefined}
          note={read ? [...parts(nvRunning, ffOver), nv.seesAmounts && nv.unbilled.length ? `${nv.unbilled.map(([c, v]) => fmtMoney(c, v)).join(' · ')} not billed` : ''].filter(Boolean).join(' · ') : ''}
          to={to(nvRunning, ffOver, '/free-days?tab=tracking&which=freight&f=over')} />
      )}
    </>
  )
}

/* ── Staff ──────────────────────────────────────────────────── */

function StaffHome({ nv, ff }: { nv: KlNvoccHome; ff: FfHome }) {
  const user = useCurrentUser()
  const approvals = useDataStore((s) => s.approvals)
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const [read, setRead] = useState(false)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setRead(true) }); return () => { live = false } }, [fetchApprovals])
  const mine = useMemo(() => approvals.filter((a) => a.status === 'Pending' && !!user?.name && a.requestedBy === user.name).length, [approvals, user?.name])
  return (
    <>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <BookingTiles nv={nv} ff={ff} />
        <Stat label="My requests" value={read ? mine : undefined} note="Waiting for an Admin" to="/my-requests" />
      </div>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <BoxTiles nv={nv} ff={ff} />
      </div>

      <div className="g12-84 grid grid-cols-1">
        {/* one list: the RKS My day items and, with the NVOCC tick, each open NVOCC booking's next step */}
        <MyDay extra={nv.ready ? nv.myDay : null} />
        <div className="space-y-4">
          <Arriving nv={nv} ff={ff} />
          {/* Access plan 22 Dec: "Recently opened" removed from Kinetic Home */}
        </div>
      </div>
    </>
  )
}

/* ── Arriving in the next 7 days: NVOCC and freight bookings in one list ── */

function Arriving({ nv, ff }: { nv: KlNvoccHome; ff: FfHome }) {
  const nav = useNavigate()
  if (!nv.nvOk && !ff.ffOk) return null
  const read = (!nv.nvOk || !!nv.arriving) && (!ff.ffOk || ff.loaded)
  const rows = !read ? undefined : [
    ...(nv.nvOk ? nv.arriving ?? [] : []).map((b) => ({ key: `nv:${b.id}`, kind: 'NVOCC', ref: b.ref, pod: b.pod ?? '', eta: b.eta, to: `/nvocc/${encodeURIComponent(b.ref || b.id)}` })),
    ...(ff.ffOk ? ff.arriving : []).map((b) => ({ key: `ff:${b.id}`, kind: 'Freight', ref: b.ref, pod: b.pod ?? '', eta: b.eta, to: `/freight/${b.id}` })),
  ].sort((a, b) => String(isoDay(a.eta)).localeCompare(String(isoDay(b.eta))))
  const missing = (nv.nvOk ? nv.nv?.etaMissing ?? 0 : 0) + (ff.ffOk && ff.loaded ? ff.etaMissing : 0)
  if (rows && rows.length === 0) return (
    <Card title="Arriving in the next 7 days" right={<span className="ops-cap">{missing ? `Nothing yet · ETA not set on ${plural(missing, 'booking')}` : 'Nothing arrives in the next 7 days'}</span>}>{null}</Card>
  )
  return (
    <Card title="Arriving in the next 7 days" right={rows ? <span className="ops-cap">{plural(rows.length, 'booking')}{missing ? ` · ETA not set on ${missing}` : ''}</span> : undefined}>
      {!rows ? <div className="space-y-3 p-4"><Skel h={24} /><Skel h={24} /><Skel h={24} /></div> : (
        <div data-testid="arriving-7">
          <div className="ops-row ops-cap"><span className="w-36 shrink-0">Booking</span><span className="w-16 shrink-0">Type</span><span className="min-w-0 flex-1 max-sm:hidden">POD</span><span className="w-28 text-right max-sm:ml-auto">ETA</span></div>
          {rows.slice(0, 12).map((r) => (
            <button key={r.key} type="button" className="ops-row w-full text-left" onClick={() => nav(r.to)}>
              <span className="w-36 shrink-0 font-medium">{r.ref}</span>
              <span className="ops-cap w-16 shrink-0">{r.kind}</span>
              <span className="min-w-0 flex-1 truncate max-sm:hidden">{r.pod || '—'}</span>
              <span className="w-28 whitespace-nowrap text-right max-sm:ml-auto">{fmtDay(r.eta, true)}<span className="ops-cap block">{arrivalWords(r.eta)}</span></span>
            </button>
          ))}
          {rows.length > 12 && (
            <button type="button" className="ops-row ops-link w-full text-left" onClick={() => nav(nv.nvOk ? '/nvocc?show=arriving' : '/freight?view=arriving')}>{plural(rows.length - 12, 'more booking')}: open the list</button>
          )}
        </div>
      )}
    </Card>
  )
}
