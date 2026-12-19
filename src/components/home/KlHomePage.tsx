import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { firstName } from '../../lib/firstName'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { AdminOnly, Card, OpsPage, Skel, Stat } from '../ops/ui'
import { useOpsRole } from '../ops/role'
import { ByStage, freeEnding, loadAdminMoney, loadBase, MyDay, RateTile, useFx, type AdminMoney, type Base } from '../ops/OpsHome'
import { chipOf, isLive, loadFreeDays, type FreeRow } from '../ops/data'
import { addDays, fmtDay, inr, isoDay, plural, todayIso, usd } from '../ops/format'
import { readRecent } from '../ops/recent'
import { FleetByPortCard, NvStepsCard, useKlNvoccHome, type KlNvoccHome } from '../../pages/kinetic/KlHome'
import { fmtMoney, homeApprovals } from '../../pages/kinetic/klHome'
import { useKlBlPending } from '../kinetic/KlBlPending'

/**
 * Kinetic Home (18 Dec, RKS-style). Kinetic only: RKS keeps OpsHome as it is. Built from the RKS Home's own pieces (Stat, Card,
 * ByStage, MyDay, RateTile, the money loader) and laid out like it: one row of tiles for the bookings, one for the boxes, the
 * Admin-only money row, then a few cards. Tiles cover NVOCC and freight forwarding together; each opens its own list.
 * The NVOCC warnings (boxes out too long, free days ending, expired CROs, MSDS, M&R estimates, short ports, agreements ending) are
 * in the warnings bell in the top bar. Staff get one "My day" list (the RKS My day items and the NVOCC steps) and never a money
 * tile. Every number waits behind a grey placeholder, never a "0" flash.
 */
const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const todayLong = () => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())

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

export function KlHomePage() {
  const { admin } = useOpsRole()
  const user = useCurrentUser()
  const nav = useNavigate()
  const nv = useKlNvoccHome()
  const ff = useFfHome(admin)
  const [fxTick, setFxTick] = useState(0)
  const fx = useFx(fxTick)
  const first = firstName(user?.name)
  const rate = <RateTile fx={fx} rks onSaved={() => setFxTick((n) => n + 1)} />
  const actions = (nv.canNew || ff.ffNew) ? (
    <div className="flex flex-wrap gap-2">
      {nv.canNew && <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/nvocc?new=1')}>New NVOCC booking</button>}
      {ff.ffNew && <button type="button" className={`ops-btn ${nv.canNew ? '' : 'ops-btn-primary'}`} onClick={() => nav('/freight?new=1')}>New freight booking</button>}
    </div>
  ) : undefined
  return (
    <OpsPage title={`${greeting()}${first ? `, ${first}` : ''}`} sub={todayLong()} actions={actions}>
      {ff.err && <p className="ops-err">{ff.err}</p>}
      {nv.bookings?.error && <p className="ops-err">Could not read the NVOCC bookings: {nv.bookings.error}</p>}
      {admin ? <AdminHome nv={nv} ff={ff} rate={rate} /> : <StaffHome nv={nv} ff={ff} rate={rate} />}
    </OpsPage>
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

/* ── Admin ──────────────────────────────────────────────────── */

function AdminHome({ nv, ff, rate }: { nv: KlNvoccHome; ff: FfHome; rate: ReactNode }) {
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const forMe = useApprovalsForMe()
  const [read, setRead] = useState(false)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setRead(true) }); return () => { live = false } }, [fetchApprovals])
  const important = useMemo(() => homeApprovals(forMe), [forMe])
  const all = forMe.length
  const m = ff.money
  // change 11 (19 Dec): NVOCC BLs still to chase (export not surrendered or released, import OBL or line MBL not in); red counted
  const bl = useKlBlPending()
  const blN = bl.error ? 'Not read' : bl.count?.n
  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <BookingTiles nv={nv} ff={ff} />
        <Stat label="BL pending" value={blN} tone={bl.count?.red ? 'danger' : bl.count?.n ? 'warn' : undefined} to="/nvocc?show=bl"
          note={bl.error ? 'Could not read the BL list' : bl.count ? `${bl.count.red} red · NVOCC, ${bl.count.export} export and ${bl.count.import} import` : ''} />
        {/* 006b: important kinds only, test logins left out */}
        <Stat label="Waiting for your approval" value={read ? important.length : undefined} tone={read && important.length ? 'accent' : undefined} to="/approvals"
          note={read ? (all > important.length ? `Important requests only · ${plural(all - important.length, 'other')} on Approvals` : 'Important requests only') : ''} />
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <BoxTiles nv={nv} ff={ff} />
      </div>

      <section>
        <div className="mb-2 flex items-center gap-2"><h2 className="ops-h2">Money</h2><AdminOnly /></div>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          <Stat label="Overdue receivables" value={m ? inr(m.overdueInr) : undefined} tone={m && m.overdueN ? 'danger' : undefined}
            note={m ? `${plural(m.overdueN, 'invoice')}${m.overdueUsd ? ` · ${usd(m.overdueUsd)}` : ''}` : ''} to="/accounts?tab=ageing" />
          <Stat label="Unbilled shipments" value={m ? m.unbilled : undefined} tone={m && m.unbilled ? 'warn' : undefined} note="Freight forwarding: moving or delivered, no tax invoice" to="/accounts" />
          {rate}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]">
        <Arriving nv={nv} ff={ff} />
        <NvStepsCard h={nv} />
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <ByStage bookings={ff.loaded ? ff.base!.bookings : undefined} rks />
        <FleetByPortCard h={nv} />
      </div>
    </>
  )
}

/* ── Staff ──────────────────────────────────────────────────── */

function StaffHome({ nv, ff, rate }: { nv: KlNvoccHome; ff: FfHome; rate: ReactNode }) {
  const nav = useNavigate()
  const user = useCurrentUser()
  const approvals = useDataStore((s) => s.approvals)
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const [read, setRead] = useState(false)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setRead(true) }); return () => { live = false } }, [fetchApprovals])
  const mine = useMemo(() => approvals.filter((a) => a.status === 'Pending' && !!user?.name && a.requestedBy === user.name).length, [approvals, user?.name])
  const recent = readRecent()
  return (
    <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <BookingTiles nv={nv} ff={ff} />
        <Stat label="My requests" value={read ? mine : undefined} note="Waiting for an Admin" to="/my-requests" />
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <BoxTiles nv={nv} ff={ff} />
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]">
        {/* one list: the RKS My day items and, with the NVOCC tick, each open NVOCC booking's next step */}
        <MyDay extra={nv.ready ? nv.myDay : null} />
        <div className="space-y-3">
          <Arriving nv={nv} ff={ff} />
          {ff.ffOk && (
            <Card title="Recently opened">
              {recent.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Bookings you open show here.</p>
                : recent.slice(0, 6).map((r) => (
                  <button key={r.id} type="button" className="ops-row w-full text-left" onClick={() => nav(`/freight/${r.id}`)}>
                    <span className="font-medium">{r.ref}</span><span className="ops-cap min-w-0 flex-1 truncate">{r.customer}</span>
                  </button>
                ))}
            </Card>
          )}
          {rate}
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
          <div className="ops-row ops-cap"><span className="w-36 shrink-0">Booking</span><span className="w-16 shrink-0">Type</span><span className="min-w-0 flex-1">POD</span><span className="w-24 text-right">ETA</span></div>
          {rows.slice(0, 12).map((r) => (
            <button key={r.key} type="button" className="ops-row w-full text-left" onClick={() => nav(r.to)}>
              <span className="w-36 shrink-0 font-medium">{r.ref}</span>
              <span className="ops-cap w-16 shrink-0">{r.kind}</span>
              <span className="min-w-0 flex-1 truncate">{r.pod || '—'}</span>
              <span className="w-24 whitespace-nowrap text-right">{fmtDay(r.eta, true)}</span>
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
