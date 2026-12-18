import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { firstName } from '../../lib/firstName'
import { profitTone } from '../../lib/profitTone'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { AdminOnly, Card, OpsPage, Skel, Stat } from '../ops/ui'
import { useOpsRole } from '../ops/role'
import { ByStage, freeEnding, loadAdminMoney, loadBase, MyDay, RateTile, TeuRing, useFx, type AdminMoney, type Base } from '../ops/OpsHome'
import { chipOf, isLive, loadFreeDays, type FreeRow, type OpsBooking } from '../ops/data'
import { addDays, fmtDay, inr, isoDay, plural, todayIso, usd } from '../ops/format'
import { readRecent } from '../ops/recent'
import { KlNvoccSection, SectionHead, SectionSkeleton } from '../../pages/kinetic/KlHome'
import { klRpc } from '../../pages/kinetic/klRelease'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import { arrivingCard, fmtMoney, homeApprovals, type MoneyRow } from '../../pages/kinetic/klHome'

/**
 * Kinetic Home (audit rows 006 and 007, 17 Dec). Kinetic only: RKS keeps OpsHome as it is. Built from the RKS Home's own pieces
 * (OpsHome, ops/data), laid out in the menu's order: what waits for an approval, then NVOCC, then Freight forwarding, each with its own
 * counts and its own New button, then the Admin-only money. Every number waits behind a grey placeholder, never a "0" flash.
 */
const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const todayLong = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())

export function KlHomePage() {
  const user = useCurrentUser()
  const first = firstName(user?.name)
  return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={todayLong()}>
      <TopStrip />
      <KlNvoccSection />
      <KlFfSection />
    </OpsPage>
  )
}

/** 006b: "Waiting for your approval" (important kinds only, test logins left out) and today's USD rate. */
function TopStrip() {
  const { admin } = useOpsRole()
  const access = useAccess()
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const forMe = useApprovalsForMe()
  const [read, setRead] = useState(false)
  const [fxTick, setFxTick] = useState(0)
  const fx = useFx(fxTick)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setRead(true) }); return () => { live = false } }, [fetchApprovals])
  const mayApprove = admin || access.can('appr.page.view')
  const important = useMemo(() => homeApprovals(forMe), [forMe])
  const all = forMe.length
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {mayApprove && (
        <Stat label="Waiting for your approval" value={read ? important.length : undefined} tone={read && important.length ? 'accent' : undefined} to="/approvals"
          note={read ? (all > important.length ? `Important requests only · ${plural(all - important.length, 'other')} on Approvals` : 'Important requests only') : ''} />
      )}
      <RateTile fx={fx} rks onSaved={() => setFxTick((n) => n + 1)} />
    </div>
  )
}

/* ── Freight forwarding ─────────────────────────────────────── */

/** The FF half: the RKS Home's counts for Kinetic's freight forwarding bookings, under their own heading and New button. */
function KlFfSection() {
  const nav = useNavigate()
  const { admin } = useOpsRole()
  const access = useAccess()
  const user = useCurrentUser()
  const approvals = useDataStore((s) => s.approvals)
  const ready = admin || access.loaded
  const canSee = admin || access.any((k) => k === 'bookings.list.view' || k === 'kbookings.ff_list.view' || k === 'rb.shipment.view')
  const canNew = admin || access.can('kbookings.ff_new.use') || access.can('bookings.list.view')
  const [base, setBase] = useState<Base | undefined>(undefined)
  const [free, setFree] = useState<FreeRow[] | null | undefined>(undefined)
  const [transit, setTransit] = useState<number | undefined>(undefined)
  const [money, setMoney] = useState<AdminMoney | undefined>(undefined)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!ready || !canSee) return
    let live = true
    void (async () => {
      try {
        // staff read the free-days list without any money column (0611); no invoice, SOA or profit query is sent for them
        const [b, f, t] = await Promise.all([
          loadBase(), loadFreeDays(admin),
          Promise.resolve(supabase.rpc('rks_in_transit')).then(({ data }) => ((data as unknown[]) ?? []).length, () => 0),
        ])
        const m = admin ? await loadAdminMoney(b.bookings, f.rows) : undefined
        if (!live) return
        setBase(b); setFree(f.error ? null : f.rows); setTransit(t); setMoney(m)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [ready, canSee, admin])

  const today = todayIso()
  const loaded = !!base && free !== undefined && transit !== undefined && (!admin || !!money)
  const liveB = useMemo(() => (base?.bookings ?? []).filter(isLive), [base])
  const ending = free ? freeEnding(free, today) : []
  const inWeek = (b: OpsBooking) => { const d = isoDay(b.eta); return !!d && d >= today && d <= addDays(today, 7) }
  const arrivingRows = useMemo(() => liveB.filter(inWeek).sort((a, b) => String(isoDay(a.eta)).localeCompare(String(isoDay(b.eta)))), [liveB, today]) // eslint-disable-line react-hooks/exhaustive-deps
  // K-F59: a live booking not yet arrived with no port ETA can never count as arriving, so the card says how many have none
  const etaMissing = liveB.filter((b) => ['booked', 'transit'].includes(chipOf(b).kind) && !isoDay(b.eta)).length
  const arr = arrivingCard(arrivingRows.length, etaMissing)
  const mine = useMemo(() => approvals.filter((a) => a.status === 'Pending' && !!user?.name && a.requestedBy === user.name).length, [approvals, user?.name])
  const underDetention = free ? free.filter((r) => !r.returned && r.over > 0).length : 0

  if (!ready) return <SectionSkeleton title="Freight forwarding" />
  if (!canSee) return null

  const head = (
    <SectionHead id="kl-home-ff" title="Freight forwarding" sub="Freight forwarding bookings, the same counts as the bookings list"
      action={canNew ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/freight?new=1')}>New freight booking</button> : undefined} />
  )

  return (
    <>
      <section className="space-y-3" data-testid="kl-home-ff" aria-labelledby="kl-home-ff">
        {head}
        {err && <p className="ops-err">{err}</p>}
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Stat label="Open bookings" value={loaded ? liveB.length : undefined} to="/freight?view=open"
            note={loaded ? `${base!.bookings.filter((b) => (isoDay(b.created) ?? '').startsWith(today.slice(0, 7))).length} made this month` : ''} />
          <Stat label="On the water" value={loaded ? transit : undefined} note="On board, not yet discharged" to="/freight?view=all&stage=transit" />
          <Stat label="Arriving in 7 days" value={loaded ? (arr.value ?? 'Not set') : undefined} tone={loaded && arr.value === null ? 'warn' : undefined} note={loaded ? arr.note : ''} to="/freight?view=arriving" />
          <Stat label="Free days ending" value={loaded ? (free === null ? '—' : new Set(ending.map((r) => r.ffId)).size) : undefined} tone={loaded && ending.length ? 'warn' : undefined}
            note={loaded ? (free === null ? 'List not ready yet' : `${plural(ending.length, 'container')} within 3 days`) : ''} to="/free-days?tab=tracking&which=freight&f=soon" />
        </div>

        {admin ? (
          <ArrivingAndStage rows={loaded ? arrivingRows : undefined} etaMissing={etaMissing} bookings={loaded ? base!.bookings : undefined} />
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]">
            <MyDay />
            <div className="space-y-3">
              <Arriving rows={loaded ? arrivingRows : undefined} etaMissing={etaMissing} />
              <RecentlyOpened />
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Stat label="Documents pending" value={loaded ? base!.docsIncomplete.size : undefined} note="Checklist incomplete" tone={loaded && base!.docsIncomplete.size ? 'warn' : undefined} to="/freight?view=docs" />
          <TeuRing teu={loaded ? base!.teu : undefined} one />
          {!admin && <Stat label="My requests" value={loaded ? mine : undefined} note="Waiting for an Admin" to="/my-requests" />}
        </div>
      </section>

      {admin && (
        <section className="space-y-3" data-testid="kl-home-money" aria-labelledby="kl-home-money">
          <div className="flex items-center gap-2 border-b border-border pb-2 pt-3"><h2 id="kl-home-money" className="text-fs-section font-semibold text-text">Money</h2><AdminOnly /></div>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label="Overdue receivables" value={money ? inr(money.overdueInr) : undefined} tone={money && money.overdueN ? 'danger' : undefined}
              note={money ? `${plural(money.overdueN, 'invoice')}${money.overdueUsd ? ` · ${usd(money.overdueUsd)}` : ''}` : ''} to="/accounts?tab=ageing" />
            <Stat label="Unbilled shipments" value={money ? money.unbilled : undefined} tone={money && money.unbilled ? 'warn' : undefined} note="Freight forwarding: moving or delivered, no tax invoice" to="/accounts" />
            <Stat label="Containers under detention" value={money ? underDetention : undefined} tone={money && underDetention ? 'danger' : undefined} note="Freight forwarding: still in the CFS after free days ran out" to="/free-days?tab=tracking&which=freight&f=over" />
            <Stat label="Agent SOA open" value={money ? money.soaOpen : undefined} note="Draft or reopened months" to="/soa" />
          </div>
          <NvoccMoney />
        </section>
      )}
    </>
  )
}

/** Admin: the arriving list beside the stage bars. With nothing arriving, the arriving card is one line and the stage bars take the row. */
function ArrivingAndStage({ rows, etaMissing, bookings }: { rows: OpsBooking[] | undefined; etaMissing: number; bookings: OpsBooking[] | undefined }) {
  if (rows && rows.length === 0) return (
    <div className="space-y-3">
      <Arriving rows={rows} etaMissing={etaMissing} />
      <ByStage bookings={bookings} rks />
    </div>
  )
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]">
      <Arriving rows={rows} etaMissing={etaMissing} />
      <ByStage bookings={bookings} rks />
    </div>
  )
}

/** 006c: the bookings arriving in the next 7 days. Empty, it is a single line that says why (nothing due, or ETAs not set). */
function Arriving({ rows, etaMissing }: { rows: OpsBooking[] | undefined; etaMissing: number }) {
  const nav = useNavigate()
  if (rows && rows.length === 0) return (
    <Card title="Arriving in the next 7 days" right={<span className="ops-cap">{etaMissing ? `Nothing yet · ETA not set on ${plural(etaMissing, 'booking')}` : 'Nothing arrives in the next 7 days'}</span>}>{null}</Card>
  )
  return (
    <Card title="Arriving in the next 7 days" right={rows ? <span className="ops-cap">{plural(rows.length, 'booking')}{etaMissing ? ` · ETA not set on ${etaMissing}` : ''}</span> : undefined}>
      {!rows ? <div className="space-y-3 p-4"><Skel h={24} /><Skel h={24} /><Skel h={24} /></div> : (
        <div data-testid="arriving-7">
          <div className="ops-row ops-cap"><span className="w-36 shrink-0">Booking</span><span className="min-w-0 flex-1">POD</span><span className="w-24 text-right">ETA</span></div>
          {rows.slice(0, 12).map((b) => (
            <button key={b.id} type="button" className="ops-row w-full text-left" onClick={() => nav(`/freight/${b.id}`)}>
              <span className="w-36 shrink-0 font-medium">{b.ref}</span>
              <span className="min-w-0 flex-1 truncate">{b.pod || '—'}</span>
              <span className="w-24 whitespace-nowrap text-right">{fmtDay(b.eta, true)}</span>
            </button>
          ))}
          {rows.length > 12 && <button type="button" className="ops-row ops-link w-full text-left" onClick={() => nav('/freight?view=arriving')}>{plural(rows.length - 12, 'more booking')}: open the list</button>}
        </div>
      )}
    </Card>
  )
}

function RecentlyOpened() {
  const nav = useNavigate()
  const recent = readRecent()
  return (
    <Card title="Recently opened">
      {recent.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Bookings you open show here.</p>
        : recent.slice(0, 6).map((r) => (
          <button key={r.id} type="button" className="ops-row w-full text-left" onClick={() => nav(`/freight/${r.id}`)}>
            <span className="font-medium">{r.ref}</span><span className="ops-cap min-w-0 flex-1 truncate">{r.customer}</span>
          </button>
        ))}
    </Card>
  )
}

/* ── NVOCC money (Admin only, 1012 kl_home_money) ─────────────── */

function NvoccMoney() {
  const [rows, setRows] = useState<{ rows: MoneyRow[]; missing: boolean; error: string | null } | null>(null)
  useEffect(() => {
    let live = true
    void klRpc('kl_home_money', {}).then((r) => {
      if (live) setRows({ rows: ((r.data ?? []) as MoneyRow[]).map((x) => ({ ...x, amount: x.amount == null ? null : Number(x.amount) })), missing: r.missing, error: r.error })
    })
    return () => { live = false }
  }, [])
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      {/* 007c: kl_home_money adds each currency up on its own; nothing is converted at the USD rate, so the card says exactly that */}
      <MoneyCard title="NVOCC this month" sub="NVOCC bookings sailing this month · each currency totalled on its own, not converted" rows={rows} section="month" />
      <MoneyCard title="D&D and M&R money" sub="This month" rows={rows} section="dnd" />
    </div>
  )
}

function MoneyCard({ title, sub, rows, section }: { title: string; sub: string; rows: { rows: MoneyRow[]; missing: boolean; error: string | null } | null; section: 'month' | 'dnd' }) {
  const mine = (rows?.rows ?? []).filter((r) => r.section === section)
  return (
    <Card title={title} right={<AdminOnly />}>
      <p className="ops-cap px-4 pt-2">{sub}</p>
      {rows?.missing ? <div className="p-4"><NotSwitchedOn what={title} file="1012" /></div>
        : !rows ? <div className="space-y-3 p-4"><Skel h={20} /><Skel h={20} /><Skel h={20} /></div>
          : mine.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Nothing recorded this month yet.</p>
            : (
              <div className="px-4 pb-3 pt-1">
                {mine.map((r, i) => {
                  const profit = r.line === 'Profit'
                  return (
                    <div key={`${r.line}-${r.currency}-${i}`} className={`flex items-baseline justify-between gap-3 py-1.5 ${profit ? 'mt-1 border-t border-border pt-2.5' : ''}`}>
                      <span className="text-text-2">{r.line}{r.note ? <span className="text-text-muted"> · {r.note}</span> : null}</span>
                      <span className={`tabular-nums ${profit ? `text-[15px] font-semibold ${profitTone(r.amount)}` : 'text-text'}`}>{fmtMoney(r.currency, r.amount)}</span>
                    </div>
                  )
                })}
              </div>
            )}
      {rows?.error && <p className="ops-err px-4 pb-3">{rows.error}</p>}
    </Card>
  )
}
