import { AllDoneShip } from '../ui/doneMotion'
import { CompanySummary } from '../figures/CompanySummary'
import { DocDropCard } from '../home/DocDropCard'
import { LinkSuggestionsCard, useLinkSuggestions } from '../finance/LinkSuggestions'
import { Siren } from 'lucide-react'
import { boxesOf, type Report } from '../../lib/companyReport'
import { UrgentList } from './UrgentList'
import { useCompanyReport } from './useCompanyReport'
import { withWish } from '../../lib/season'
import { useFreightRights } from '../../lib/access'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, type NavigateFunction } from 'react-router-dom'
import { QuickButton } from '../quick/QuickParts'
import { InHero } from '../ui/heroSlot'
import { ActionList, CountList, HeroFigures, Meters, MoreRows, SplitBar, WeekStrip } from '../ui/rksCards'
import { Card, OpsPage, AdminOnly } from './ui'
import { ZohoLateNote } from './ZohoLateNote'
import { AwaitingApprovalCard, MyApprovalsCard, useAwaitingApprovals } from './AwaitingApprovalCard'
import { addDays, arrivalWords, inr, isoDay, plural, todayIso, usd } from './format'
import { KlDestBoxes } from '../kinetic/KlDestBoxes'
import type { NvDest } from '../../lib/klDestBoxes'
import { AHEAD_DAYS, arrivingNextDays, arrivingThisWeek, chipOf, lineBookingPending, sailingThisWeek, type FreeRow, type OpsBooking } from './data'
import { loadReleaseHold, releaseHoldCounts } from '../../lib/releaseHold'
import { exportBlReleaseCounts, loadExportBlRelease } from '../../lib/exportBlRelease'
import { OPEN_BELL_APPROVALS } from '../layout/RksNotifications'
import { useZohoLate, ZohoNotBookedCard } from '../finance/ZohoNotBooked'
import { MnrChip } from '../rks-booking/mnrUi'
import { type AttentionRow, type Base } from './OpsHome'
import { useMonthFigures } from './monthFigures'
import { type HomePart, HomeSection } from './HomeSections'
import { FreightNotRaisedCard, useFreightNotRaised } from '../finance/FreightNotRaised'
import { OdexFilingCard, useOdexFiling } from './OdexFiling'
import { BlNotInCard, blLeftOut, useBlNotIn } from './BlNotIn'
import { JobOrdersCard, useJobOrders } from './JobOrders'
import { SalesYetToMakeCard, useSalesYetToMake } from '../finance/SalesYetToMake'
import { EmptyOffloadCard, useEmptyOffload } from './EmptyOffload'
import { IcdPendencyCard, useIcdPendency } from './IcdPendency'
import type { HomeCards } from './homeCards'
import { HeldLine, OwedParts } from './OwedParts'
import { istDay } from '../../lib/dates'
import { RatesMissingCard } from './RatesMissingCard'
import { useRatesMissing } from '../../lib/ratesMissing'
import { focusLink, noHbl, noMbl, noVessel } from './bookingFocus'
import type { CustomersOwe } from '../../lib/customersOwe'
import { useSimpleView } from '../../lib/simpleView'
import { useInvoicesToApprove } from '../../lib/simpleHome'
import { simpleTodo } from '../../lib/simpleTodo'
import { usePasses } from './useDeliveryOrders'
import { PassLine } from '../rks-booking/PassTo'
import { useCallsDue } from '../../lib/enquiryCalls'

const TONE_RANK = { danger: 0, warn: 1, accent: 2 } as const
/** Kinetic: a card holding both businesses opens the list of each. */
const LinkPair = ({ nv, ff }: { nv: string; ff: string }) => <span className="inline-flex gap-3"><Link className="ops-link" to={nv}>NVOCC</Link><Link className="ops-link" to={ff}>Freight</Link></span>
/** An NVOCC booking in the 15 days, drawn as the freight ones beside it. */
const nvWeekItem = (b: KlWeekLine, list: 'arriving' | 'sailing', today: string) => {
  const iso = isoDay(list === 'arriving' ? b.eta : b.etd) ?? today, late = iso < today
  return {
    key: `nv-${b.id}`, iso, title: `${b.ref} · NVOCC`, to: `/nvocc/${encodeURIComponent(b.ref)}`,
    sub: list === 'arriving' ? `${b.customer} · arrives ${b.pod || 'POD'} from ${b.pol || 'POL'}` : `${b.customer} · ${b.vessel || 'vessel not set'} sails ${b.pol || 'POL'} to ${b.pod || 'POD'}`,
    chip: list === 'arriving' ? <span className={`rkc-pill rkc-pill-${late ? 'warn' : 'ok'}`}>{arrivalWords(iso, today)}</span>
      : b.sailed ? <span className="rkc-pill rkc-pill-ok">Sailed</span> : late ? <span className="rkc-pill rkc-pill-warn">ETD passed</span> : <span className="rkc-pill">Sails</span>,
  }
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** Today and the next 15 days as the strip's days: the same window Bookings > Arriving and Sailing count (Siddharth, 22 Dec). */
function weekDays(): { iso: string; dow: string; day: string }[] {
  const t = todayIso()
  return Array.from({ length: AHEAD_DAYS + 1 }, (_, i) => { const iso = addDays(t, i); return { iso, dow: DOW[(new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7], day: String(Number(iso.slice(8, 10))) } })
}

/** The one line a due-date card becomes when nothing is due; bookings that could not be checked are still named. */
const allDone = (d: { rows: unknown[]; noEta: number } | undefined, text: string, one: string) =>
  d && !d.rows.length ? { text, note: d.noEta ? `${plural(d.noEta, one)} with no ETA at POD not checked yet` : undefined } : null

/** Bookings waiting in a due-date card, for the folded heading on a phone. */
const pendingOf = (d: { rows: unknown[] } | null | undefined) => d?.rows.length

type Owed = { inr: number; usd: number; n: number; customers: number; pf: { n: number; inr: number; usd: number }; parts?: CustomersOwe['parts']; agents?: CustomersOwe['agents']; held?: CustomersOwe['held'] } | null | undefined
type Collected = { inr: number; usd: number; n: number } | null | undefined

/** One line of "Needs you today" or of the 15 days, as the Kinetic NVOCC side hands it over. */
export interface KlTodoLine { key: string; title: string; mark?: string; sub?: string; count: number; tone: 'danger' | 'warn' | 'accent'; to?: string }
export interface KlWeekLine { id: string; ref: string; customer: string; pol: string; pod: string; vessel: string; etd: string | null; eta: string | null; sailed: boolean }
export interface KlHomeParts {
  hero: ReactNode; actions: ReactNode; lead: ReactNode
  /** Siddharth, 2 Jan 2027 ("Add NVOCC boxes"): our NVOCC boxes at destination, beside the freight containers in the same card. undefined while it loads; null for a login that may not read them, which keeps the freight card of before. */
  dest: NvDest | null | undefined
  /** The one Kinetic Home (switch one_home): the NVOCC side joins the RKS Home's own cards, so there is one "Needs you today", one card for the next 15 days and nothing twice. */
  one?: { todo: KlTodoLine[] | undefined; note: ReactNode; arriving: KlWeekLine[] | undefined; sailing: KlWeekLine[] | undefined; cards: ReactNode
    noHbl: { n: number; of: number } | undefined; unbilled: { nvocc: number; freight: number } | null; /** IGM to be filed on NVOCC imports (Siddharth, 28 Dec) */ igm?: HomePart | false; /** deposits still with us after the empty return (kr/140) */ deposits?: HomePart | false }
}

export function RksAdminHome(p: {
  first: string; nav: NavigateFunction; err: string; ready: boolean; live: OpsBooking[] | undefined; base: Base | undefined
  free: FreeRow[] | undefined; ending: FreeRow[] | undefined; endingBookings: number; underDetention: number | undefined; approvals: number | undefined
  bl: { n: number; red: number } | null | undefined; owed: Owed; collected: Collected; unbilled: number | undefined
  attention: AttentionRow[] | undefined;
  /** Ameya, 21 Dec (SQL 2430): which cards this login sees; an Admin sees all. */
  cards: HomeCards; canBook: boolean
  /** Kinetic (Siddharth, 21 Dec: "make Kinetic match RKS in full"): its own hero figures, buttons and NVOCC cards on the same Home.
      The NVOCC cards come first: NVOCC is Kinetic's main business. RKS passes none of these. */
  kl?: KlHomeParts
}) {
  // 22 Dec (Siddharth): on the simple view the staff-work cards are off (ODeX filing, job orders, Zoho, missing details); figures stay
  const simple = useSimpleView()
  const freightList = useFreightRights().list // F73: no link to a list this login may not open
  const show = (c: Parameters<HomeCards['has']>[0]) => p.cards.has(c) && !(simple && ['odex', 'joborders', 'zoho', 'missing'].includes(c))
  const { live } = p, one = p.kl?.one, ready = p.ready && (!one || (!!one.arriving && !!one.sailing))
  const [rel, setRel] = useState<{ n: number; hold: number } | null | undefined>(undefined)
  useEffect(() => {
    let on = true
    void loadReleaseHold().then((r) => { if (on) setRel(r.error ? null : releaseHoldCounts(r.rows)) })
    return () => { on = false }
  }, [])
  // Siddharth, 21 Dec (SQL 2432): open exports the customer has not released the BL for
  const [expRel, setExpRel] = useState<{ n: number; sailed: number } | null | undefined>(undefined)
  useEffect(() => {
    let on = true
    void loadExportBlRelease().then((r) => { if (on) setExpRel(r.error ? null : exportBlReleaseCounts(r.rows)) })
    return () => { on = false }
  }, [])
  const zoho = useZohoLate(show('zoho'))
  // F125: the reminder for the people who enter rates; the database refuses anyone who is not an Admin
  const rates = useRatesMissing(p.cards.admin && (!p.kl || !!one))
  const freightDue = useFreightNotRaised(show('freight'))
  // on the simple view "Needs you today" holds only invoices (lib/simpleTodo.ts)
  const toApprove = useInvoicesToApprove(simple)
  // Siddharth, 22 Dec: invoices sent for approval that still wait on someone else (not the MD's simple view); null hides the card.
  // 23 Dec: the maker (Sudarshan) has them at the top, not under Money at the bottom of the page
  const awaiting = useAwaitingApprovals(!simple, !!p.kl && p.cards.admin)
  const mineSent = !p.cards.admin && !!awaiting?.some((r) => r.sent_by_me)
  // Siddharth, 23 Dec: line and vendor invoices uploaded with no sales invoice yet; the database gives it only to people who may see purchases
  const toMake = useSalesYetToMake()
  // Siddharth, 23 Dec: Capt. Khurana's Home reads his Company report: ongoing (sailed) bookings, and what is due in 5 days or late
  const report = useCompanyReport(simple && !p.kl)
  const links = useLinkSuggestions(!p.cards.admin && !p.kl)
  const invoiceTodo = freightDue === undefined || toApprove === undefined ? undefined : simpleTodo(toApprove ?? 0, []) // late freight invoices stand in their own card below
  const odexDue = useOdexFiling(show('odex'))
  const jobOrders = useJobOrders(show('joborders'))
  const noBl = useBlNotIn(p.base?.bookings, !simple) // Siddharth, 28 Dec
  const pendency = useIcdPendency(show('pendency'))
  // Siddharth, 23 Dec: on everyone's RKS Home, Capt. Khurana's too, so no card tick
  const offload = useEmptyOffload(!p.kl)
  // audit F190, F192: jobs a colleague passed to this Admin, and enquiries whose call is due (RKS, not the MD view)
  const rksAdmin = p.cards.admin && !simple && !p.kl
  const passes = usePasses(rksAdmin)
  const calls = useCallsDue(rksAdmin)
  const today = todayIso()
  const days = weekDays()

  const arriving = live?.filter((b) => arrivingThisWeek(b, today))
  const sailing = live?.filter((b) => sailingThisWeek(b, today))
  // Siddharth, 22 Dec: Capt. Khurana's card lists only imports arriving in the next 15 days, nothing about sailing
  const arrivingSoon = live?.filter((b) => arrivingNextDays(b, today)).sort((a, b) => (isoDay(a.eta) ?? '').localeCompare(isoDay(b.eta) ?? ''))
  // Ameya, 21 Dec ("let me switch between arrival and sailing list in the card itself"): one list at a time. Until he picks,
  // the card opens on Arriving, or on Sailing when nothing arrives this week.
  const [weekPick, setWeekPick] = useState<'arriving' | 'sailing' | null>(null)
  const weekList = weekPick ?? (ready && !(arriving!.length + (one?.arriving?.length ?? 0)) && sailing!.length + (one?.sailing?.length ?? 0) ? 'sailing' : 'arriving')
  const linePending = live?.filter(lineBookingPending).length

  // Access plan (Siddharth, 22 Dec): "Needs you today" is split by job. Admin sees every row. Staff see their own lane, read from their
  // Home card ticks: BL and documents (Chitra: the "missing" card), containers (Dhananjay: "containers at destination"), freight invoices
  // not raised in the 15 days before ETA (Sudarshan: the "freight" card), and job orders not sent 15 days before ETA (the "job orders" card).
  const admin = p.cards.admin
  const lane = { docs: admin || p.cards.has('missing'), box: admin || p.cards.has('containers') }
  // Siddharth, 23 Dec: "a small card for needs you today, not details", and freight, Odex and job orders each in a card with details. Those
  // three are counted in their cards only, so they are no longer lines here.
  // the to-do list: only what needs someone today
  const freightTodo = !p.ready || p.bl === undefined || rel === undefined || expRel === undefined ? undefined : [
    ...(rel && rel.n ? [{ key: 'release', title: 'Release BL not received', tag: 'Imports', sub: rel.hold ? `${rel.hold} on hold by agent` : 'Arrived imports waiting for the release BL', count: rel.n, tone: 'danger' as const, to: '/freight?view=release', button: 'Open' }] : []),
    ...(expRel && expRel.n ? [{ key: 'exprelease', title: 'Export BL: awaiting customer release', tag: 'Exports', sub: expRel.sailed ? `${expRel.sailed} sailed, customer has not released the BL` : 'Customer has not released the BL', count: expRel.n, tone: (expRel.sailed ? 'danger' : 'warn') as 'danger' | 'warn', to: '/freight?view=exprelease', button: 'Open' }] : []),
    ...(p.bl && p.bl.n ? [{ key: 'bl', title: 'BL pending', sub: p.bl.red ? `${p.bl.red} red: not surrendered, released or handed in` : 'Not surrendered, released or handed in', count: p.bl.n, tone: (p.bl.red ? 'danger' : 'warn') as 'danger' | 'warn', to: '/freight?view=bl', button: 'Open' }] : []),
    ...(linePending ? [{ key: 'line', title: 'Line booking no. missing', sub: 'Booking pending with the line', count: linePending, tone: 'warn' as const, to: '/freight?view=line', button: 'Fix' }] : []),
    ...(p.base && p.base.docsIncomplete.size ? [{ key: 'docs', title: 'Documents pending', sub: p.kl ? 'Mandatory documents not all uploaded' : 'A document that should be in by now is missing', count: p.base.docsIncomplete.size, tone: 'warn' as const, to: '/freight?view=docs', button: 'Open' }] : []),
    // free days ending is not a line here: the Containers card counts it ("Ending in 3 days") on every login that would get the line
    ...(calls ? [{ key: 'calls', title: 'Enquiries to call today', sub: 'The day you set has come', count: calls, tone: 'accent' as const, to: '/enquiries', button: 'Open' }] : []),
    ...(p.approvals ? [{ key: 'close', title: 'Close requests', sub: 'Waiting for your decision', count: p.approvals, tone: 'accent' as const, onClick: () => window.dispatchEvent(new Event(OPEN_BELL_APPROVALS)), button: 'Decide' }] : []),
    ...(p.attention ?? []).filter((a) => a.key !== 'free').map((a) => ({ key: a.key, title: a.title, sub: a.line, tone: a.tone, to: a.to, button: 'Open' })),
  ]
  const mine = freightTodo === undefined ? undefined : [
    ...freightTodo.filter((r) => admin || (r.key !== 'close' && lane.docs)),
  ]
  // one Kinetic Home: both businesses in one list, each line marked, the red ones first
  const todo: (KlTodoLine | NonNullable<typeof mine>[number])[] | undefined = !one ? mine : mine === undefined || one.todo === undefined ? undefined
    : [...one.todo, ...mine.map((r) => (r.key === 'close' ? r : { ...r, mark: 'Freight' }))].map((r, i) => ({ r, i })).sort((a, b) => TONE_RANK[a.r.tone] - TONE_RANK[b.r.tone] || a.i - b.i).map((x) => x.r)
  // staff whose only job has its own card get no empty "Nothing needs you today" above them
  const todoOn = show('todo') && (simple || admin || lane.docs || lane.box || !todo || todo.length > 0)

  // containers at destination, from the free-days board
  const free = p.free
  const out = free?.filter((r) => !r.returned && r.discharged)
  const box = (r: string, kl: string) => (one ? kl : r)
  const parts = free === undefined ? undefined : [
    { key: 'in', label: 'Inside free days', value: out!.filter((r) => r.left !== null && r.left > 3).length, tone: 'a' as const, to: box('/mnr-tracking', '/free-days?tab=tracking&which=freight') },
    { key: 'soon', label: 'Ending in 3 days', value: out!.filter((r) => !(r.over > 0) && r.left !== null && r.left <= 3).length, tone: 'b' as const, to: box('/detention?max=3', '/free-days?tab=tracking&which=freight&f=soon') },
    { key: 'over', label: 'Over free days', value: out!.filter((r) => r.over > 0).length, tone: 'danger' as const, to: box('/detention?view=over', '/free-days?tab=tracking&which=freight&f=over') },
    { key: 'back', label: 'Empty returned', value: free.filter((r) => !!r.returned).length, tone: 'muted' as const, to: box('/mnr-tracking', '/free-days?tab=tracking&which=freight') },
  ]
  const noFree = free?.filter((r) => !r.returned && r.discharged && r.left === null).length ?? 0

  // what is missing on open bookings
  const sea = live?.filter((b) => b.mode !== 'Air' && b.mode !== 'Road')
  // F168: at Kinetic with one_home; the word nohbl is an address of its own there (list and figure from one function)
  const only = (k: string) => (one ? (k === 'nohbl' ? '/freight?view=nohbl' : focusLink(k)) : p.kl ? '/freight?view=open' : focusLink(k))
  const f = one ? 'Freight: ' : '', lab = (t: string) => (f ? `${f}${t[0].toLowerCase()}${t.slice(1)}` : t)
  const meters = !ready || !sea ? undefined : [
    ...(one?.noHbl ? [{ key: 'nvhbl', label: 'NVOCC: no House BL no.', n: one.noHbl.n, of: one.noHbl.of, to: '/nvocc?show=nohbl', action: 'Open' }] : []),
    { key: 'hbl', label: lab('No HBL no.'), n: sea.filter(noHbl).length, of: sea.length, to: only('nohbl'), action: 'Open' },
    { key: 'mbl', label: lab('No MBL no.'), n: sea.filter(noMbl).length, of: sea.length, to: only('nombl'), action: 'Open' },
    ...(todoOn && lane.docs && !simple ? [] : [{ key: 'line', label: lab('No line booking no.'), n: linePending ?? 0, of: sea.length, to: '/freight?view=line', action: 'Fix' }]),
    { key: 'vessel', label: lab('No vessel or voyage'), n: sea.filter(noVessel).length, of: sea.length, to: only('novessel'), action: 'Open' },
  ]

  // the freight card; a login with no to-do list and no other due-date card (Sudarshan) gets it at the top beside the arrivals
  const freightTop = !todoOn && show('week') && show('freight') && !!freightDue && freightDue.rows.length > 0 && !show('odex') && !show('joborders')
  const freightCard = <FreightNotRaisedCard data={freightDue} compact allTo={simple ? '/freight?view=freightdue' : undefined} />
  const [allArriving, setAllArriving] = useState(false)

  const owed = p.owed, approvalsNow = !mineSent && !!awaiting?.length
  return (
    <OpsPage title={`${greetingNow()}${p.first ? `, ${p.first}` : ''}`} sub={todayLongNow()}
      actions={p.kl ? p.kl.actions : <>
        {p.cards.admin && !simple && <button type="button" className="ops-btn" onClick={() => p.nav('/enquiries?new=1')} data-testid="home-add-enquiry">Add enquiry</button>}
        {p.canBook && <QuickButton />}
        {p.canBook && <button type="button" className="ops-btn ops-btn-primary" onClick={() => p.nav('/freight?new=1')}>New booking</button>}
      </>}>
      {p.err && <p className="ops-err">{p.err}</p>}
      <InHero>
        {p.kl ? p.kl.hero : <RksHeroStrip ongoing={simple ? report : null} all={p.base?.bookings} live={live} ready={ready} underDetention={p.underDetention} below={{ arriving: show('week'), freeDays: show('containers') }} />}
      </InHero>
      <DocDropCard />
      {/* siddharth, 30 Dec: the four profit cards, Admins only */}
      {p.cards.admin && <CompanySummary />}
      {!!passes.rows?.some((x) => x.status === 'Open') && <Card title="Passed between colleagues"><div className="space-y-2 px-5 pb-4" data-testid="home-passes">{passes.rows.filter((x) => x.status === 'Open').map((x) => <PassLine key={x.id} p={x} withRef />)}</div></Card>}
      {/* at Kinetic too with the one Home: it is silent while Kinetic has no Zoho connection */}
      {!simple && (!p.kl || !!one) && <ZohoLateNote />}
      {mineSent && <MyApprovalsCard rows={awaiting!} />}
      {/* Siddharth, 23 Dec: for Sudarshan, himself, Capt. Khurana and Seema, at the top while a line or vendor invoice has no sales invoice */}
      {/* Siddharth, 24 Dec: bank payments and Zoho bills to link, on Sudarshan's Home; the database gives it only to people who may link */}
      {links.rows !== null && <LinkSuggestionsCard rows={links.rows} reload={links.load} />}
      {p.kl?.lead}

      {(todoOn || show('week')) && <div className={`m-stagger grid grid-cols-1 gap-4 ${!show('week') ? '' : todoOn ? 'g12-48' : freightTop ? 'g12-66' : ''}`}>
        {todoOn && <div className="flex min-w-0 flex-col gap-4">
        <Card className="flex-auto" title={p.kl && !one ? 'Freight forwarding: needs you today' : 'Needs you today'} right={simple || !freightList ? undefined : one ? <LinkPair nv="/nvocc?show=open" ff="/freight?view=open" /> : <a className="ops-link" href="/freight">All bookings</a>}>
          <div data-testid="home-todo">{simple
            ? <CountList rows={invoiceTodo} empty={toApprove === null ? 'The invoices could not be checked just now. Reload to try again.' : 'No invoice waits for you.'} />
            : todo && !todo.length ? <AllDoneShip still words="Nothing needs you today" />
            : <CountList rows={todo} empty="Nothing needs you today." />}</div>
          {one?.note && <div className="px-5 pb-3">{one.note}</div>}
          {!!report?.urgent.length && <div className="border-t border-border"><p className="flex items-center gap-1.5 bg-ers px-5 py-2 text-[13px] font-bold text-er"><Siren size={16} aria-hidden="true" />Urgent: due in 5 days or late</p><UrgentList urgent={report.urgent} /></div>}
        </Card>
        {/* Siddharth, 22 Dec: "add a card after needs you today showing no. of bookings in which line booking no. is pending".
            Same rule as Bookings > Booking pending (lineBookingPending), so the number and the list it opens always match.
            Capt. Khurana only (the simple view); every other role and Kinetic do not get this card. */}
        {simple && !p.kl && <Card title="Bookings yet to be received" right={<a className="ops-link" href="/freight?view=line">Open list</a>}>
          <div className="rkc-pad" data-testid="home-line-pending">
            <p className="text-[28px] font-bold leading-tight text-text">{linePending === undefined ? '–' : linePending}</p>
            <p className="text-[12.5px] text-text-muted">{linePending === undefined ? '' : linePending === 0 ? 'All line bookings received' : `${plural(linePending, 'booking')} waiting for the line's booking no.`}</p>
          </div>
        </Card>}
        </div>}
        {freightTop && freightCard}
        {/* Ameya, 21 Dec: imports arriving (POD ETA) or sailing (POL ETD) this week, with a switch in the card to show one list at a time */}
        {show('week') && simple && <Card title="Arriving in the next 15 days">
          <div className="rkc-pad" data-testid="arriving-soon">
            {!ready ? <span className="shimmer block h-10 rounded-chip" aria-busy="true" />
              : !arrivingSoon!.length ? <p className="rkc-muted m-empty">No import is due in the next 15 days.</p>
              : <><ul className="rkc-week-list">{(allArriving ? arrivingSoon! : arrivingSoon!.slice(0, 3)).map((b) => {
                const iso = isoDay(b.eta) ?? today
                const d = new Date(iso + 'T00:00:00Z')
                return <li key={b.id}><Link to={`/freight/${b.id}`} className="rkc-week-row">
                  <span className="rkc-week-when">{`${DOW[(d.getUTCDay() + 6) % 7]} ${d.getUTCDate()}`}</span>
                  <span className="min-w-0"><span className="rkc-week-title">{b.ref}</span><span className="rkc-action-sub">{`${b.customer} · arrives ${b.pod || 'POD'} from ${b.pol || 'POL'}`}</span></span>
                  <span className={`rkc-pill rkc-pill-${iso < today ? 'warn' : 'ok'}`}>{arrivalWords(iso, today)}</span>
                </Link></li>
              })}</ul><MoreRows n={arrivingSoon!.length} max={3} all={allArriving} onToggle={() => setAllArriving((v) => !v)} /></>}
          </div>
        </Card>}
        {show('week') && !simple && <Card title={`${p.kl && !one ? 'Freight: ' : ''}${weekList === 'sailing' ? 'Sailing, next 15 days' : 'Arriving, next 15 days'}`} right={<span className="inline-flex flex-wrap items-center gap-2">
          <span className="seg inline-flex gap-1.5" role="group" aria-label="Show arriving or sailing" data-testid="week-switch">
            <MnrChip on={weekList === 'arriving'} onClick={() => setWeekPick('arriving')} label="Arriving" count={ready ? arriving!.length + (one?.arriving?.length ?? 0) : undefined} />
            <MnrChip on={weekList === 'sailing'} onClick={() => setWeekPick('sailing')} label="Sailing" count={ready ? sailing!.length + (one?.sailing?.length ?? 0) : undefined} />
          </span>
          {one ? <LinkPair nv={`/nvocc?show=${weekList}15`} ff={`/freight?view=${weekList}`} /> : freightList && <a className="ops-link" href={`/freight?view=${weekList}`}>Open list</a>}</span>}>
          <div data-testid="arriving-7">
            <WeekStrip key={weekList} max={todoOn ? 3 : 5} days={days} empty={one ? (weekList === 'sailing' ? 'Nothing sails in the next 15 days.' : 'Nothing is due in the next 15 days.') : weekList === 'sailing' ? 'No import sails in the next 15 days.' : 'No import is due in the next 15 days.'} items={!ready ? undefined : (weekList === 'arriving'
              ? arriving!.map((b) => ({
                key: `a-${b.id}`, iso: isoDay(b.eta) ?? today, title: b.ref, sub: `${b.customer} · arrives ${b.pod || 'POD'} from ${b.pol || 'POL'}`,
                chip: <span className={`rkc-pill rkc-pill-${(isoDay(b.eta) ?? today) < today ? 'warn' : 'ok'}`}>{arrivalWords(b.eta, today)}</span>, to: `/freight/${b.id}`,
              }))
              : sailing!.map((b) => ({
                key: `s-${b.id}`, iso: isoDay(b.etd) ?? today, title: b.ref, sub: `${b.customer} · ${b.vessel || 'vessel not set'} sails ${b.pol || 'POL'} to ${b.pod || 'POD'} · ${arrivalWords(b.eta, today)}`,
                chip: chipOf(b).kind === 'transit' ? <span className="rkc-pill rkc-pill-ok">Sailed</span>
                  : b.onHold ? <span className="rkc-pill rkc-pill-warn">On hold</span>
                  : (isoDay(b.etd) ?? today) < today ? <span className="rkc-pill rkc-pill-warn">ETD passed</span> : <span className="rkc-pill">Sails</span>,
                to: `/freight/${b.id}`,
              }))
            ).concat(!one ? [] : (weekList === 'arriving' ? one.arriving! : one.sailing!).map((b) => nvWeekItem(b, weekList, today)) as never[]).sort((a, b) => a.iso.localeCompare(b.iso))} />
          </div>
        </Card>}
      </div>}

      {/* Siddharth, 22 Dec: the MD's customer summary (TEUs, lanes, bookings with invoices pending); simple view only */}
      {/* Access plan 22 Dec: the Customer summary moved to its own page (/customer-summary) on Capt. Khurana's menu */}

      {/* Ameya (21 Dec): freight invoices due 15 days before (23 Dec; was 11) ETA at POD and not raised yet; the five most overdue, the rest on Invoicing.
          Beside it (Ameya, 21 Dec: the freight card "doesnt need so much space"): imports to be filed on Odex, 11 days before, until
          "Filed on Odex" is ticked in Lifecycle. Then (Ameya, 21 Dec) job orders to be sent for CFS imports, 15 days before, until
          "Job order sent to CFS" is ticked. Hidden cards drop out and the rest share the row. */}
      {/* Siddharth, 22 Dec ("the cards are very messed up", for everyone): the cards sit by job under a heading, the same order on every login.
          What a login may not see drops out, an empty block is not drawn, and a card with nothing pending becomes one line (HomeSections). */}
      <HomeSection id="money" title="Money" parts={[
        // Siddharth, 30 Dec: "also need a Sell/buy not put in yet card for admins at home": the first card under the to-do list
        rates !== null && { key: 'rates', n: rates?.length, done: rates && !rates.length ? { text: 'Buy, sell and freight terms: all entered' } : null, node: <RatesMissingCard rows={rates} to={simple ? '/freight' : undefined} /> },
        show('money') && { key: 'money', node: <Card title={<span className="inline-flex items-center gap-2">Customers owe us {p.cards.admin && <AdminOnly />}</span>} right={<a className="ops-link" href={simple ? '/finance/receivables' : '/accounts?tab=reports&iview=outstanding'}>Receivables</a>}>
          <div className="rkc-pad" data-testid="home-money-cards">
            <p className="text-[28px] font-bold leading-tight text-text">{owed === undefined ? '–' : owed === null ? '—' : inr(owed.inr)}</p>
            <p className="text-[12.5px] text-text-muted">{owed ? `${plural(owed.n, 'invoice')} · ${plural(owed.customers, 'customer')}${owed.usd ? ` · ${usd(owed.usd)}` : ''}` : ''}</p>
            {owed?.parts && <OwedParts parts={owed.parts} links={simple ? {} : { tax: '/accounts?tab=reports&iview=outstanding', proforma: '/accounts?type=Proforma', zoho: '/finance/receivables?view=invoice' }} />}
            <HeldLine held={owed?.held} to={simple ? undefined : '/accounts?tab=reports'} />
            {/* Kinetic (SQL 3645): open statements of agents, a line of its own, never in the figure above */}
            {!!owed?.agents?.n && <p className="mt-3 border-t border-border pt-2 text-[13px] text-text" data-testid="home-agents-owe"><Link className="text-link hover:underline" to="/soa/nvocc">Agents owe {inr(Number(owed.agents.inr))}</Link> on {plural(owed.agents.n, 'statement')}, not in the figure above.</p>}
          </div>
          <ActionList rows={owed === undefined || p.collected === undefined || p.unbilled === undefined ? undefined : [
            ...(owed && owed.pf.n && !simple && !owed.parts ? [{ key: 'pf', title: 'Proformas not invoiced', sub: inr(owed.pf.inr), count: owed.pf.n, tone: 'warn' as const, to: '/accounts?type=Proforma', button: 'Open' }] : []),
            ...(one?.unbilled?.nvocc ? [{ key: 'nvunbilled', title: 'NVOCC bookings to invoice', sub: 'Sailed or arrived, with an invoice still to make', count: one.unbilled.nvocc, tone: 'warn' as const, to: '/nvocc?show=unbilled', button: 'Open' }] : []),
            ...(one?.unbilled?.freight ? [{ key: 'unbilled', title: 'Freight bookings not invoiced', sub: 'Sailed, arrived or delivered, no tax invoice', count: one.unbilled.freight, tone: 'warn' as const, to: '/freight?view=unbilled', button: 'Open' }] : []),
            ...(p.unbilled && !simple && !one ? [{ key: 'unbilled', title: 'Unbilled shipments', sub: p.kl ? 'Moving or delivered, no tax invoice' : 'Sailed, arrived or delivered, no tax invoice', count: p.unbilled, tone: 'warn' as const, to: '/accounts?tile=unbilled', button: 'Open' }] : []),
            ...(p.collected ? [{ key: 'in', title: 'Collected this month', sub: `${plural(p.collected.n, 'payment')}, without the TDS`, count: p.collected.usd ? `${inr(p.collected.inr)} + $${Math.round(p.collected.usd).toLocaleString('en-US')}` : inr(p.collected.inr), tone: 'ok' as const, to: simple ? '/finance/reports/payments-received' : `/accounts?tab=reports&iview=received&from=${istDay(new Date()).slice(0, 7)}-01`, button: 'Open' }] : []),
          ]} empty="Nothing open." />
        </Card> },
        // Siddharth, 23 Dec: no exchange rate card on any Home; the $ button in the top bar has it (layout/FxButton)
        // two short cards stand under each other, beside the two long ones
        approvalsNow && show('zoho') && zoho !== null ? { key: 'short', n: awaiting!.length, node: <div className="flex flex-col gap-4 [&>*:last-child]:grow"><AwaitingApprovalCard rows={awaiting!} /><ZohoNotBookedCard rows={zoho} compact /></div> }
          : show('zoho') && zoho !== null && { key: 'zoho', node: <ZohoNotBookedCard rows={zoho} compact /> },
        !(approvalsNow && show('zoho') && zoho !== null) && awaiting !== null && !mineSent && { key: 'awaiting', n: awaiting?.length, done: awaiting && !awaiting.length ? { text: 'Invoices for approval: none waiting' } : null, node: <AwaitingApprovalCard rows={awaiting} /> },
      ]} />
      {one?.cards}
      <HomeSection id="due" title="Due before sailing and arrival" lay="pairs" parts={[
        noBl !== null && { key: 'nobl', n: noBl?.rows.length, done: noBl && !noBl.rows.length ? { text: 'HBL and MBL: all received', note: blLeftOut(noBl) || undefined } : null, node: (row) => <BlNotInCard data={noBl} wide={row} /> },
        show('freight') && !freightTop && freightDue !== null && { key: 'freight', n: pendingOf(freightDue), done: allDone(freightDue, 'Freight invoices: all raised', 'booking'), node: freightCard },
        one?.igm,
        one?.deposits,
        // Siddharth, 29 Dec: "show this card, in due before arrival section in home"
        toMake !== null && { key: 'tomake', n: toMake?.length, done: toMake && !toMake.length ? { text: 'Sales invoices: made for every purchase' } : null, node: <SalesYetToMakeCard rows={toMake} /> },
        show('odex') && odexDue !== null && { key: 'odex', n: pendingOf(odexDue), done: allDone(odexDue, 'Odex filing: all filed', 'sea import'), node: <OdexFilingCard data={odexDue} /> },
        show('joborders') && jobOrders !== null && { key: 'jo', n: pendingOf(jobOrders), done: allDone(jobOrders, 'Job orders: all sent', 'Nhava Sheva import'), node: <JobOrdersCard data={jobOrders} /> },
      ]} />
      <HomeSection id="boxes" title="Containers" lay="side" parts={[
        offload !== null && { key: 'offload', wide: true, n: offload?.rows.length, done: offload && !offload.rows.length && !offload.noDates.length ? { text: 'Empty offloading: none waiting' } : null,
          node: <EmptyOffloadCard data={offload} to={simple ? '/mnr-tracking' : '/reports?view=mnr&r=empty'} /> },
        show('containers') && { key: 'containers', node: p.kl && p.kl.dest !== null
          ? <Card title="Containers at destination" right={<a className="ops-link" href="/free-days?tab=tracking">MNR</a>}>
            <KlDestBoxes nv={p.kl.dest} freight={parts} note={noFree ? `${plural(noFree, 'freight container')} here with free days not set, so their last day cannot be counted.` : undefined} />
          </Card>
          : <Card title={one ? 'Freight containers at destination' : 'Containers at destination'} right={<a className="ops-link" href={one ? '/free-days?tab=tracking&which=freight' : '/mnr-tracking'}>MNR</a>}>
          <SplitBar parts={parts} note={noFree ? `${plural(noFree, 'container')} here with free days not set, so their last day cannot be counted.` : undefined} />
        </Card> },
        show('pendency') && pendency !== null && { key: 'pendency', done: pendency && !pendency.atPort && !pendency.routes.length ? { text: 'ICD and port pendency: none', to: '/reports?view=mnr' } : null, node: <IcdPendencyCard data={pendency} /> },
      ]} />
      <HomeSection id="data" title="Fix the data" parts={[
        show('missing') && { key: 'missing', done: meters && meters.every((m) => !m.n) ? { text: 'Open bookings: nothing missing' } : null, node: <Card title="Missing on open bookings" right={freightList ? <a className="ops-link" href="/freight?view=open">Bookings</a> : undefined}>
          <div data-testid="home-missing" className="md:[&_.rkc-meters]:grid md:[&_.rkc-meters]:grid-cols-3 xl:[&_.rkc-meters:has(>li:nth-child(4):last-child)]:grid-cols-4 md:[&_.rkc-meters]:gap-x-8 md:[&_.rkc-meters>li]:!border-t-0"><Meters rows={meters} /></div>
        </Card> },
      ]} />
    </OpsPage>
  )
}

/**
 * The Home top strip: open bookings, arriving in the next 15 days, on hold and over free days. Ameya, 21 Dec ("make sure all staff
 * gets this"): the same strip on every RKS Home, Admin and staff, so Arriving counts the same days everywhere.
 */
export function RksHeroStrip({ ongoing = null, live, all, ready, underDetention, below }: { /** the MD's Home: bookings that have sailed, in place of Open bookings ("makes no sense to him") and no last-month count */ ongoing?: Report | null; /** every booking, closed ones too, for the month's figures */ all: OpsBooking[] | undefined; live: OpsBooking[] | undefined; ready: boolean; underDetention: number | undefined
  /** Siddharth, 22 Dec: what already stands in a card under the strip on this login; the strip leaves it out, so no figure shows twice. */
  below: { arriving: boolean; freeDays: boolean } }) {
  const today = todayIso()
  const list = useFreightRights().list, simple = useSimpleView()
  const imports = live?.filter((b) => b.type === 'Import').length ?? 0
  const exports = live?.filter((b) => b.type === 'Export').length ?? 0
  const arriving = live?.filter((b) => arrivingThisWeek(b, today)).length
  const hold = live?.filter((b) => b.onHold).length
  const on = ready && !!live
  const month = useMonthFigures(all)
  return (
    <HeroFigures testId="home-ops-cards" items={[
      ongoing !== null ? { label: 'Ongoing, sailed', value: ongoing?.ships.filter((s) => s.stage === 'ongoing').length, note: ongoing ? `${boxesOf(ongoing.ships.filter((s) => s.stage === 'ongoing'))} containers on the way` : undefined, to: '/company?tab=ships&stage=ongoing' }
        : { label: 'Open bookings', value: on ? live!.length : undefined, note: on ? `${imports} imports · ${exports} exports` : undefined, to: list ? '/freight?view=open' : undefined },
      ...(below.arriving ? [] : [{ label: 'Arriving, next 15 days', value: on ? arriving : undefined, note: 'imports, by POD ETA', to: list ? '/freight?view=arriving' : undefined }]),
      // Siddharth, 23 Dec: volume and new business this month, each with last month beside it
      ...(month === null ? [] : [
        { label: 'New bookings this month', value: month?.n, note: ongoing === null && month ? `${month.lastN} in ${month.lastMonth}` : undefined, to: list && !simple ? focusLink('month') : undefined },
        { label: 'TEU this month', value: month?.teu, note: month ? [month.split, `${month.lastTeu} in ${month.lastMonth}`].filter(Boolean).join(' · ') : undefined, to: list && !simple ? focusLink('month') : undefined },
      ]),
      { label: 'On hold', value: on ? hold : undefined, note: 'paused bookings', to: list ? '/freight?view=hold' : undefined },
      ...(below.freeDays ? [] : [{ label: 'Over free days', value: underDetention, note: underDetention ? 'containers in detention' : 'no container in detention', tone: underDetention ? 'danger' as const : undefined, to: underDetention ? '/detention?view=over' : '/detention?max=3' }]),
    ]} />
  )
}

const greetingNow = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const todayLongNow = () => withWish(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()))
