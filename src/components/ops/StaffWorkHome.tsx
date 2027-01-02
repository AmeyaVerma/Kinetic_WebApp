import { useDepositsPart } from '../deposits/DepositsHome'
import { QuickOpenCard } from '../quick/QuickParts'
import { DocDropCard } from '../home/DocDropCard'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess, useFreightRights } from '../../lib/access'
import { firstName } from '../../lib/firstName'
import { withWish } from '../../lib/season'
import { myWork, isUrgent, proformaLines, shortDate, waitingOnOthers, whenChip, type CountLine, type WorkFacts, type WorkRow } from '../../lib/myWork'
import { useFeature } from '../../lib/features'
import { klWaiting, klWork, oneList } from '../../lib/klWork'
import { useKlBlPending } from '../kinetic/KlBlPending'
import { useKlWork } from './useKlWork'
import { KlDestBoxes } from '../kinetic/KlDestBoxes'
import { useNvDest } from '../kinetic/useNvDest'
import { finishPass, markFiled, markLinePaid, releaseDo, setFreeDays } from '../../lib/quickSteps'
import { loadReleaseHold, type ReleaseHoldRow } from '../../lib/releaseHold'
import { exportBlReleaseCounts, loadExportBlRelease } from '../../lib/exportBlRelease'
import { loadBlPending } from '../../lib/blPending'
import { LinkSuggestionsCard, useLinkSuggestions } from '../finance/LinkSuggestions'
import { useFreightNotRaised } from '../finance/FreightNotRaised'
import { useSalesYetToMake } from '../finance/SalesYetToMake'
import { useZohoLate } from '../finance/ZohoNotBooked'
import { useOpenProformas } from './openProformas'
import { LEAVE_MS, rksMotion } from '../../lib/doneMotion'
import { AllDoneShip, useSlide } from '../ui/doneMotion'
import { MoreRows, SplitBar } from '../ui/rksCards'
import { useAwaitingApprovals } from './AwaitingApprovalCard'
import { AHEAD_DAYS, arrivingThisWeek, isLive, weekOf, lineBookingPending, loadBookings, loadDocsIncomplete, loadFreeDays, type FreeRow, type OpsBooking } from './data'
import { EmptyOffloadCard, useEmptyOffload } from './EmptyOffload'
import { addDays, daysBetween, inr, isoDay, plural, todayIso, usd } from './format'
import type { HomeCards } from './homeCards'
import { HomeSection } from './HomeSections'
import { IcdPendencyCard, useIcdPendency } from './IcdPendency'
import { BlNotInCard, blLeftOut, useBlNotIn } from './BlNotIn'
import { igmPart, useIgmDue } from './IgmToFile'
import { useJobOrders } from './JobOrders'
import { useOdexFiling } from './OdexFiling'
import { loadRksOutstanding } from './OpsHome'
import { Card, OpsPage } from './ui'
import { HeldLine } from './OwedParts'
import { useDeliveryOrders, useMyLanes, usePasses } from './useDeliveryOrders'
import { WorkButton, WorkPill } from './WorkPills'

/**
 * The staff Home at RKS (audit F167, F182, F190; mockup 3): one list, "My work today", most urgent first, in place of many cards. Each line says what to do
 * and has the button that does it; it leaves by itself once done. Beside it what waits on somebody else and what arrives. Everybody gets only their own
 * job: documents, containers, or accounts (lib/myWork.ts). Admins keep RksAdminHome, the MD view its own Home.
 * Kinetic (switch my_work) passes `kl`: the NVOCC work (lib/klWork.ts, SQL 3700) stands in the same list, and its own New booking buttons.
 */
const FIRST = 10

export function StaffWorkHome({ cards, kl }: { cards: HomeCards; kl?: { actions: ReactNode } }) {
  const nav = useNavigate()
  const me = useCurrentUser()
  const access = useAccess()
  const lanes = useMyLanes()
  const rights = useFreightRights()
  const today = todayIso()
  const docs = lanes.documents, box = lanes.containers, money = lanes.accounts

  const oneOwed = useFeature('owed_one_figure')
  const nv = useKlWork(!!kl, lanes)
  const nvBl = useKlBlPending(!!kl && docs)
  const nvDest = useNvDest(!!kl && cards.has('containers'))
  const igm = useIgmDue(nv.data?.jobs, !!kl && docs && !nv.err) // Siddharth, 28 Dec: for whoever does the documents
  const deposits = useDepositsPart(!!kl && access.can('acc.receipts.use'))
  const doOn = useFeature('delivery_orders') && access.can('rb.lifecycle.view')
  const dos = useDeliveryOrders(doOn)
  const passes = usePasses()
  const odex = useOdexFiling(docs && cards.has('odex'))
  const jobs = useJobOrders(cards.has('joborders'))
  const freight = useFreightNotRaised(money && cards.has('freight'))
  const toMake = useSalesYetToMake(money)
  const awaiting = useAwaitingApprovals(money)
  const links = useLinkSuggestions(money && !kl)
  const zoho = useZohoLate(money && cards.has('zoho'))
  const pfs = useOpenProformas(money && !kl)
  const pendency = useIcdPendency(cards.has('pendency'))
  const offload = useEmptyOffload(true)

  const [books, setBooks] = useState<OpsBooking[] | undefined>(undefined)
  const noBl = useBlNotIn(books, docs) // Siddharth, 28 Dec: for whoever does the documents
  const [free, setFree] = useState<FreeRow[] | undefined>(undefined)
  const [usual, setUsual] = useState<Map<string, number>>(new Map())
  const [release, setRelease] = useState<ReleaseHoldRow[] | undefined>(undefined)
  const [counts, setCounts] = useState<CountLine[] | undefined>(undefined)
  const [owed, setOwed] = useState<Awaited<ReturnType<typeof loadRksOutstanding>> | undefined>(undefined)
  const [err, setErr] = useState('')
  // one list that does not answer must not hide the rest of the day's work
  const [waited, setWaited] = useState(false)
  // which of this page's own reads all came back without a fault, and for which job; only then may an empty list be called "All done"
  const [clean, setClean] = useState('')
  const lane = `${docs}${box}${money}`
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [leaving, setLeaving] = useState<Set<string>>(new Set()) // finished here: sliding out
  const [all, setAll] = useState(false)
  const [allWaiting, setAllWaiting] = useState(false), [allComing, setAllComing] = useState(false)
  const [said, setSaid] = useState<{ key: string; text: string } | null>(null)

  useEffect(() => {
    let live = true
    const fail = (e: unknown) => { if (live) { setErr(e instanceof Error ? e.message : String(e)); setWaited(true) } }
    let reads = 1 + (docs || box ? 1 : 0) + (docs ? 1 : 0)
    const read = (ok: boolean) => { if (live && ok && --reads === 0) setClean(lane) }
    setClean('')
    const slow = setTimeout(() => { if (live) setWaited(true) }, 10_000)
    void loadBookings().then(async (b) => {
      if (!live) return
      setBooks(b)
      if (!docs) { setCounts([]); read(true); return }
      const open = b.filter(isLive), sea = open.filter((x) => x.mode !== 'Air' && x.mode !== 'Road')
      const [bl, exp, incomplete] = await Promise.all([loadBlPending(), loadExportBlRelease(), loadDocsIncomplete(open)])
      if (!live) return
      read(!bl.error && !exp.error)
      const ex = exp.error ? { n: 0, sailed: 0 } : exportBlReleaseCounts(exp.rows)
      setCounts([
        { key: 'bl', title: 'BL pending: not surrendered, released or handed in', n: bl.error ? 0 : bl.rows.length, one: 'booking', to: '/freight?view=bl' },
        { key: 'exp', title: 'Export BL: customer has not released it', n: ex.n, one: 'booking', to: '/freight?view=exprelease' },
        { key: 'line', title: 'Line booking no. missing', n: open.filter(lineBookingPending).length, one: 'booking', to: '/freight?view=line' },
        { key: 'docs', title: 'Documents still to upload', n: incomplete.size, one: 'booking', to: '/freight?view=docs' },
        { key: 'nos', title: 'HBL, MBL, vessel or voyage missing', n: sea.filter((x) => !x.hbl.trim() || !x.mbl.trim() || !x.vessel.trim() || !x.voyage.trim()).length, one: 'open booking', to: '/freight?view=open' },
      ])
    }).catch(fail)
    if (docs || box) {
      void loadFreeDays(false).then((f) => { if (live) { setFree(f.rows); if (f.error) setErr(f.error); read(!f.error) } }).catch(fail)
      void Promise.resolve(supabase.from('lines').select('name, free_days').not('free_days', 'is', null)).then(({ data }) => {
        if (live) setUsual(new Map(((data as { name: string; free_days: number }[] | null) ?? []).map((l) => [l.name.trim().toLowerCase(), Number(l.free_days)])))
      }, () => undefined)
    } else setFree([])
    if (docs) void loadReleaseHold().then((r) => { if (live) { setRelease(r.rows); read(!r.error) } }).catch(fail); else setRelease([])
    if (money && cards.has('money')) void loadRksOutstanding(!kl || oneOwed).then((r) => { if (live) setOwed(r) }); else setOwed(null)
    return () => { live = false; clearTimeout(slow) }
  }, [docs, box, money]) // eslint-disable-line react-hooks/exhaustive-deps

  const facts = useMemo<WorkFacts>(() => ({
    kl: !!kl, today, me: lanes, people: dos.data?.people ?? {}, dos: (dos.data?.rows ?? []).filter((r) => !kl || !!r.arrived_on || r.started || !!r.eta && r.eta <= addDays(today, 10)), odex: odex?.rows ?? [], jobs: jobs?.rows ?? [], releaseBl: release ?? [], freight: freight?.rows ?? [], toMake: toMake ?? [],
    sentBack: (awaiting ?? []).filter((r) => r.status === 'Rejected' || r.status === 'Changed'),
    boxes: free ?? [], usual, passes: passes.rows ?? [],
    counts: [...(counts ?? []), ...proformaLines(pfs), ...(zoho ? [{ key: 'zoho', title: 'Not booked in Zoho yet', n: zoho.length, one: 'document', to: '/finance', urgent: zoho.some((z) => z.state === 'late') }] : [])],
  }), [kl, today, lanes, dos.data, odex, jobs, release, freight, toMake, awaiting, free, usual, passes.rows, counts, pfs, zoho])
  // everything arrives together, then draws once: a list that grows under the finger is pressed wrong
  const whole = [dos.data, passes.rows, odex, jobs, freight, toMake, awaiting, zoho, pfs, free, release, counts].every((x) => x !== undefined) && (!kl || !!nv.data && (!docs || !!nvBl.count || !!nvBl.error))
  const ready = lanes.loaded && (whole || waited)
  const customerAnswers = useFeature('portal_rules')
  const nvData = nv.data, nvBlN = nvBl.count?.n ?? 0, nvBlRed = nvBl.count?.red ?? 0
  const nvFacts = useMemo(() => (nvData ? { ...nvData, today: nvData.today || today, me: lanes, customerAnswers, billed: new Set((toMake ?? []).flatMap((r) => (r.ff_id ? [r.ref] : [r.booking_ref ?? r.ref]))) } : null), [nvData, lanes, today, toMake, customerAnswers])
  const rows = useMemo(() => {
    const own = myWork(facts)
    const all = !nvFacts ? own : oneList(own, klWork(nvFacts), nvBlN ? [{ key: 'n:nvbl', days: nvBlRed ? 0 : null, title: 'NVOCC BL pending: not surrendered, released or handed in', sub: `${plural(nvBlN, 'BL')}${nvBlRed ? `, ${nvBlRed} urgent` : ''}`, button: 'Open', act: { kind: 'go', to: '/nvocc?show=bl' } }] : [])
    return all.filter((r) => !gone.has(r.key))
  }, [facts, nvFacts, nvBlN, nvBlRed, gone])
  const waiting = useMemo(() => [...(nvFacts ? klWaiting(nvFacts) : []), ...waitingOnOthers(facts, (awaiting ?? []).filter((r) => r.status === 'Waiting').map((r) => ({ id: r.id, ff_id: r.ff_id, invoice_id: r.invoice_id, ref: r.ref, party: r.party, sent: `Sent ${shortDate(isoDay(r.sent_at) ?? today)}`, comments: (r.comments ?? []).length })))], [facts, awaiting, nvFacts])
  const staying = rows.filter((r) => !leaving.has(r.key)), urgent = staying.filter(isUrgent).length
  // a list that could not be read (null) may hide work, so then the plain words stay
  const lost = (on: boolean, x: unknown) => on && x === null
  const allRead = whole && clean === lane && !err && !dos.err && !passes.failed && (!kl || !nv.failed && !nvBl.error) && !lost(doOn, dos.data) && !lost(docs && cards.has('odex'), odex) && !lost(cards.has('joborders'), jobs)
    && !lost(money && cards.has('freight'), freight) && !lost(money, toMake) && !lost(money, awaiting) && !lost(money && cards.has('zoho'), zoho) && !lost(money && !kl, pfs)

  const calm = ready && !rows.length && allRead, sail = useRef({ on: true, was: false }) // the ship crosses on opening and after a line finished here; when a later read brings the empty list back it is simply there
  useEffect(() => { if (!calm && sail.current.was) sail.current.on = false; sail.current.was = calm }, [calm])

  const slide = useSlide<HTMLUListElement>(), arm = slide.arm
  const timers = useRef(new Map<string, number>())
  useEffect(() => { const t = timers.current; return () => t.forEach((x) => window.clearTimeout(x)) }, [])
  const reloadDos = dos.reload, reloadPasses = passes.reload
  const run = useCallback(async (r: WorkRow) => {
    setSaid(null)
    const back = () => { window.clearTimeout(timers.current.get(r.key)); setLeaving((g) => { const n = new Set(g); n.delete(r.key); return n }); setGone((g) => { const n = new Set(g); n.delete(r.key); return n }); void reloadDos() }
    const ref = r.sub.split(' · ')[0]
    const why = r.act.kind === 'release' ? await releaseDo(r.act.id, ref, back) : r.act.kind === 'filed' ? await markFiled(r.act.id, ref, back) : r.act.kind === 'line_paid' ? await markLinePaid(r.act.id, ref, back)
      : r.act.kind === 'free_days' ? await setFreeDays(r.act.id, r.act.days) : r.act.kind === 'done' ? await finishPass(r.act.passId) : ''
    if (why) { setSaid({ key: r.key, text: why }); return }
    const leave = () => {
      arm(); sail.current.on = true
      setGone((g) => new Set(g).add(r.key)); setLeaving((g) => { const n = new Set(g); n.delete(r.key); return n })
      if (r.act.kind === 'done') void reloadPasses()
      else if (r.act.kind === 'free_days') void loadFreeDays(false).then((f) => { if (!f.error) setFree(f.rows) })
    }
    // it is saved: the line slides out, then the next ones move up (25 Dec)
    if (!rksMotion()) { leave(); return }
    setLeaving((g) => new Set(g).add(r.key))
    timers.current.set(r.key, window.setTimeout(leave, LEAVE_MS))
  }, [reloadDos, reloadPasses, arm])

  const nvComing = nvData?.jobs.filter((j) => j.dir === 'Import' && !j.held && !j.arrived && j.stage < 5 && !!j.eta && j.eta >= weekOf(today).from && j.eta <= addDays(today, AHEAD_DAYS))
    .map((j) => ({ id: j.id, ref: j.ref, containers: j.boxes || j.qty, pod: j.pod ?? '', customer: j.customer ?? '', eta: j.eta, to: `/nvocc/${encodeURIComponent(j.ref)}` }))
  const arriving = cards.has('week') || docs ? (books && (!kl || nvComing) ? [...books.filter((b) => arrivingThisWeek(b, today)).map((b) => ({ ...b, to: `/freight/${b.id}` })), ...(nvComing ?? [])].sort((a, b) => (isoDay(a.eta) ?? '').localeCompare(isoDay(b.eta) ?? '')) : undefined) : null
  const people = kl ? nvData?.people : dos.data?.people
  const called = [people?.documents, people?.accounts, people?.containers].find((p) => p?.id && p.id === me?.id)?.known_as
  const name = called || firstName(me?.name)
  const shown = all ? rows : rows.slice(0, FIRST)
  const out = free?.filter((r) => !r.returned && r.discharged) ?? []

  const ffParts = free === undefined ? undefined : [
            { key: 'in', label: 'Inside free days', value: out.filter((r) => r.left !== null && r.left > 3).length, tone: 'a' as const, to: kl ? '/free-days?tab=tracking&which=freight' : '/mnr-tracking?tab=Import&f=inside' },
            { key: 'soon', label: 'Ending in 3 days', value: out.filter((r) => !(r.over > 0) && r.left !== null && r.left <= 3).length, tone: 'b' as const, to: kl ? '/free-days?tab=tracking&which=freight&f=soon' : '/detention?max=3' },
            { key: 'over', label: 'Over free days', value: out.filter((r) => r.over > 0).length, tone: 'danger' as const, to: kl ? '/free-days?tab=tracking&which=freight&f=over' : '/detention?view=over' },
            { key: 'back', label: 'Empty returned', value: free.filter((r) => !!r.returned).length, tone: 'muted' as const, to: kl ? '/free-days?tab=tracking&which=freight' : '/mnr-tracking?tab=Import&f=emptyback' }]
  // Siddharth, 2 Jan 2027 ("Add NVOCC boxes"): at Kinetic the card counts our NVOCC boxes beside the freight containers, for a login that may read them
  const boxCard = kl && nvDest !== null
    ? <Card title="Containers at destination" right={<Link className="ops-link" to="/free-days?tab=tracking">MNR</Link>}><KlDestBoxes nv={nvDest} freight={ffParts} /></Card>
    : <Card title={kl ? 'Freight containers at destination' : 'Containers at destination'} right={<Link className="ops-link" to={kl ? '/free-days?tab=tracking&which=freight' : '/mnr-tracking'}>MNR</Link>}>
          <SplitBar parts={ffParts} />
        </Card>
  // someone who works on containers only has them beside the work, not under an empty column
  const beside = box && !docs && !money && cards.has('containers')
  return (
    <OpsPage title={`${greeting()}${name ? `, ${name}` : ''}`} sub={`${dayLong()}${!ready ? '' : staying.length ? ` · ${plural(staying.length, 'thing')} today${urgent ? `, ${urgent} urgent` : ''}` : whole ? ' · nothing waits for you' : ''}`}
      actions={kl ? kl.actions : rights.book ? <button type="button" className="ops-btn ops-btn-primary min-h-10" onClick={() => nav('/freight?new=1')}>New booking</button> : undefined}>
      {(err || dos.err || nv.err) && <p className="ops-err" role="alert">{err || dos.err || nv.err}</p>}
      <DocDropCard />
      {ready && !whole && <p className="px-1 text-[13px] text-text-muted" role="status">Some of the work could not be read yet, so this list may be short. Reload to try again.</p>}
      <div className="g12-84 grid grid-cols-1 items-start">
        <Card title={<span className="inline-flex items-center gap-2.5">My work today, most urgent first{ready && <span className="rkc-pill rkc-count">{staying.length}</span>}</span>}>
          {!ready ? <div className="space-y-3 border-t border-border p-5" aria-busy="true">{[1, 2, 3, 4, 5].map((i) => <span key={i} className="shimmer block h-12 rounded-chip" />)}</div>
            : calm ? <AllDoneShip still={!sail.current.on} />
            : !rows.length ? <p className="border-t border-border px-5 py-10 text-center text-[13.5px] text-text-muted">{whole ? 'Nothing needs you today.' : 'Nothing found so far.'}</p>
            : <ul ref={slide.box} className="m-stagger divide-y divide-border border-t border-border" data-testid="my-work">
              {shown.map((r) => {
                const chip = whenChip(r.days)
                return (
                  <li key={r.key} data-slide={r.key} className={`${leaving.has(r.key) ? 'dm-leave ' : ''}grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 ${kl ? 'sm:grid-cols-[122px_minmax(0,1fr)_auto]' : 'sm:grid-cols-[104px_minmax(0,1fr)_auto]'} sm:px-5`}>
                    <span className="max-sm:col-span-2"><WorkPill tone={chip.tone}>{chip.label}</WorkPill></span>
                    <span className="min-w-0">
                      {r.to ? <Link to={r.to} className="block text-[14px] font-semibold text-text hover:underline">{r.title}</Link> : <span className="block text-[14px] font-semibold text-text">{r.title}</span>}
                      <span className="block break-words text-[13px] text-text-muted">{r.sub}</span>
                      {said?.key === r.key && <span role="alert" className="mt-1 block text-[13px] font-medium text-er">{said.text} {r.to && <Link to={r.to} className="font-semibold underline">Open the booking</Link>}</span>}
                    </span>
                    {r.act.kind === 'go' ? <WorkButton to={r.act.to} main={chip.tone === 'danger'} label={`${r.button}: ${r.sub.split(' · ')[0]}`}>{r.button}</WorkButton>
                      : <WorkButton main={chip.tone === 'danger'} onClick={() => run(r)} label={`${r.button}: ${r.sub.split(' · ')[0]}`}>{r.button}</WorkButton>}
                  </li>
                )
              })}
            </ul>}
          {ready && rows.length > FIRST && <div className="border-t border-border px-3 py-1"><MoreRows n={rows.length} max={FIRST} all={all} onToggle={() => setAll((v) => !v)} /></div>}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          {(!ready || waiting.length > 0) && <Card title="Waiting on someone else" right={waiting.length > 5 && !kl ? <Link className="ops-link" to="/delivery-orders">All {waiting.length}</Link> : undefined}>
            {!ready ? <div className="border-t border-border p-5" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /></div>
              : <ul className="m-stagger divide-y divide-border border-t border-border" data-testid="waiting-others">{(allWaiting ? waiting : waiting.slice(0, 5)).map((w) => (
                <li key={w.key}><Link to={w.to} className="flex min-h-12 items-center justify-between gap-3 px-5 py-2.5 hover:bg-accent-tint">
                  <span className="min-w-0"><span className="block text-[14px] font-semibold text-text">{w.title}</span><span className="block text-[13px] text-text-muted">{w.sub}</span></span>
                  <span className="shrink-0"><WorkPill tone={w.who === 'Customer' || w.who === 'Line' ? 'muted' : 'accent'}>{w.who}</WorkPill></span>
                </Link></li>))}</ul>}
            {!!kl && ready && waiting.length > 5 && <div className="border-t border-border px-3 py-1"><MoreRows n={waiting.length} max={5} all={allWaiting} onToggle={() => setAllWaiting((v) => !v)} /></div>}
          </Card>}
          {arriving !== null && <Card title="Arriving in the next 15 days" right={arriving && arriving.length > 4 && !kl && rights.list ? <Link className="ops-link" to="/freight?view=arriving">All {arriving.length}</Link> : undefined}>
            {!arriving ? <div className="border-t border-border p-5" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /></div>
              : !arriving.length ? <p className="border-t border-border px-5 py-6 text-[13px] text-text-muted">No import is due in the next 15 days.</p>
              : <ul className="m-stagger divide-y divide-border border-t border-border" data-testid="arriving-next">{(allComing ? arriving : arriving.slice(0, 4)).map((b, i) => {
                const n = daysBetween(today, isoDay(b.eta) ?? today)
                return <li key={b.id}><Link to={b.to} className="flex min-h-12 items-center justify-between gap-3 px-5 py-2.5 hover:bg-accent-tint">
                  <span className="min-w-0"><span className="block text-[14px] font-semibold text-text">{b.ref}{b.containers ? ` · ${b.containers} ${b.containers === 1 ? 'container' : 'containers'}` : ''}</span><span className="block text-[13px] text-text-muted">{[b.pod, b.customer].filter(Boolean).join(' · ')}</span></span>
                  <span className="dm-day shrink-0" style={{ '--dm-i': i } as CSSProperties}><WorkPill tone={n < 0 ? 'warn' : 'accent'}>{n < 0 ? `${plural(-n, 'day')} ago` : n === 0 ? 'Today' : plural(n, 'day')}</WorkPill></span>
                </Link></li>
              })}</ul>}
            {!!kl && !!arriving && arriving.length > 4 && <div className="border-t border-border px-3 py-1"><MoreRows n={arriving.length} max={4} all={allComing} onToggle={() => setAllComing((v) => !v)} /></div>}
          </Card>}
          {beside && boxCard}
          {beside && pendency !== null && <IcdPendencyCard data={pendency} />}
          {owed && <Card title="Customers owe us" right={<Link className="ops-link" to="/accounts?tab=reports&iview=outstanding">Receivables</Link>}>
            <div className="rkc-pad"><p className="text-[26px] font-bold leading-tight tabular-nums text-text">{inr(owed.inr)}</p><p className="text-[13px] text-text-muted">{`${plural(owed.n, 'invoice')} · ${plural(owed.customers, 'customer')}${owed.usd ? ` · ${usd(owed.usd)}` : ''}`}</p><HeldLine held={owed.held} to="/accounts?tab=reports" /></div>
          </Card>}
        </div>
      </div>

      {!!links.rows?.length && <LinkSuggestionsCard rows={links.rows} reload={links.load} />}
      <QuickOpenCard />
      <HomeSection id="due" title="Due before sailing and arrival" lay="pairs" parts={[
        noBl !== null && { key: 'nobl', n: noBl?.rows.length, done: noBl && !noBl.rows.length ? { text: 'HBL and MBL: all received', note: blLeftOut(noBl) || undefined } : null, node: (row) => <BlNotInCard data={noBl} wide={row} /> },
        igmPart(igm),
        deposits,
      ]} />
      <HomeSection id="boxes" title="Containers" lay="side" parts={[
        offload !== null && (docs || box) && { key: 'offload', wide: true, n: offload?.rows.length, done: offload && !offload.rows.length && !offload.noDates.length ? { text: 'Empty offloading: none waiting' } : null, node: <EmptyOffloadCard data={offload} to="/reports?view=mnr&r=empty" /> },
        !beside && cards.has('containers') && { key: 'containers', node: boxCard },
        !beside && cards.has('pendency') && pendency !== null && { key: 'pendency', done: pendency && !pendency.atPort && !pendency.routes.length ? { text: 'ICD and port pendency: none', to: '/reports?view=mnr' } : null, node: <IcdPendencyCard data={pendency} /> },
      ]} />
    </OpsPage>
  )
}

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const dayLong = () => withWish(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()))
