import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Card, Skel, Stat } from '../../components/ops/ui'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { klRpc } from './klRelease'
import { loadDndBoard, type DndRow } from './klDnd'
import { loadMnrBoard } from './klMnr'
import { loadBookingStatuses } from './klBookings'
import { daysInState, lastMoveGroup, lastMoveState, loadFleet } from './klFleet'
import { daysLeft, loadAgents, loadAgreements, type Agreement } from './klAgency'
import { NotSwitchedOn } from './KlState'
import {
  arrivingCard, boxCounts, boxesOutTooLong, dueBadge, expiredCros, fleetByPort, fmtMoney, freeDaysEndingSoon, hazNoMsds, nvIsOpen,
  nvoccCounts, plural, refList, shortPorts, stepCounts, todayList,
  type HomeBox, type HomeCro, type HomeNvBooking, type HomeStep,
} from './klHome'

/**
 * Kinetic Home, NVOCC section (audit rows 006 and 007, 17 Dec). It comes first on Home, the same as the menu, and counts only NVOCC
 * bookings (never test bookings). Box counts come from each box's last move, read through the Fleet page's own loader (loadFleet with
 * lastMoveGroup), so Home and Fleet count the same boxes. "Needs you today" lists NVOCC work only; approvals stay in the bell and on
 * Approvals. Every number waits behind a grey placeholder until its data is in. Money sits in the Admin-only Money section below.
 */
type Load<T> = { rows: T; missing: boolean; error: string | null }
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
const TONE = { bad: 'bg-chip-hold-bg text-chip-hold-fg', warn: 'bg-chip-customs-bg text-chip-customs-fg', muted: 'bg-surface-head text-text-2' } as const

interface NeedRow { key: string; title: string; line: string; tone: 'danger' | 'warn'; to: string }
type RawBooking = {
  id: string; booking_ref: string | null; direction: string | null; etd: string | null; eta: string | null; created_at: string | null; booking_date: string | null
  cancelled: boolean | null; voided: boolean | null; workflow_status: string | null; hazmat_status: string | null; msds_path: string | null
}

export function KlNvoccSection() {
  const nav = useNavigate()
  const admin = useIsAdminView()
  const access = useAccess()
  const sight = useKlMoney()
  const company = useAuthStore((s) => s.activeCompanyId)
  const ready = admin || access.loaded
  const nvOk = admin || access.can('kbookings.nvocc_list.view')
  const fleetOk = admin || access.can('kl.fleet.view')
  const dndOk = admin || access.can('kl.dnd.view') || sight.seesAmounts
  const mnrOk = admin || access.can('mnr.jobs.view')
  const canNew = admin || access.can('kbookings.nvocc_new.use')

  const [bookings, setBookings] = useState<Load<HomeNvBooking[]> | null>(null)
  const [cros, setCros] = useState<string[] | null>(null)
  const [boxes, setBoxes] = useState<Load<HomeBox[]> | null>(null)
  const [need, setNeed] = useState<{ port: string; need: number }[] | null>(null)
  const [dnd, setDnd] = useState<Load<DndRow[]> | null>(null)
  const [mnrWaiting, setMnrWaiting] = useState<number | null>(null)
  const [steps, setSteps] = useState<Load<HomeStep[]> | null>(null)
  const [agreements, setAgreements] = useState<Agreement[] | null>(null)

  useEffect(() => {
    if (!ready) return
    let live = true
    const today = todayIso()
    if (nvOk) void (async () => {
      let q = supabase.from('bookings').select('id, booking_ref, direction, etd, eta, created_at, booking_date, cancelled, voided, workflow_status, hazmat_status, msds_path')
        .eq('module', 'nvocc').eq('is_test', false).order('created_at', { ascending: false }).limit(5000)
      if (company) q = q.eq('tenant_id', company)
      const { data, error } = await q
      const raw = (data ?? []) as RawBooking[]
      const st = await loadBookingStatuses(raw.map((r) => r.id))
      const rows: HomeNvBooking[] = raw.map((r) => {
        const hz = String(r.hazmat_status ?? '').trim()
        return {
          id: r.id, ref: r.booking_ref ?? '', direction: r.direction ?? '', status: st.map.get(r.id)?.status ?? r.workflow_status ?? 'Booked',
          etd: r.etd, eta: r.eta, created: r.booking_date ?? r.created_at, // sweep 18 Dec: the booking's own date, so bookings loaded from the old software count in their month, not today's cancelled: !!r.cancelled || !!r.voided,
          haz: /^haz/i.test(hz), hasMsds: !!r.msds_path,
        }
      })
      // 007b: CROs past their valid-till date with no box picked up on them
      const openIds = new Set(rows.filter(nvIsOpen).map((b) => b.id))
      let cq = supabase.from('cro_documents').select('id, booking_id, status, valid_until, voided_at').limit(5000)
      if (company) cq = cq.eq('tenant_id', company)
      const c = await cq
      const croRows = ((c.data ?? []) as { id: string; booking_id: string; status: string | null; valid_until: string | null; voided_at: string | null }[])
        .map((x): HomeCro => ({ id: x.id, bookingId: x.booking_id, status: x.status ?? '', validUntil: x.valid_until, voided: !!x.voided_at }))
      let picked = new Set<string>()
      const late = croRows.filter((x) => !x.voided && x.status === 'Issued' && !!x.validUntil && x.validUntil.slice(0, 10) < today).map((x) => x.id)
      if (late.length) {
        const p = await supabase.from('booking_containers').select('cro_id').in('cro_id', late).not('picked_at', 'is', null)
        picked = new Set(((p.data ?? []) as { cro_id: string }[]).map((x) => x.cro_id))
      }
      const refs = new Map(rows.map((b) => [b.id, b.ref]))
      if (!live) return
      setBookings({ rows, missing: false, error: error?.message ?? null })
      setCros(c.error ? [] : expiredCros(croRows, picked, openIds, today).map((id) => refs.get(id) ?? '').filter(Boolean))
    })()
    if (fleetOk) {
      void loadFleet().then((f) => {
        const now = Date.now()
        if (live) setBoxes({ rows: f.boxes.map((b) => ({ containerNo: b.containerNo, group: lastMoveGroup(b), fleetStatus: lastMoveState(b), port: b.port, freeDays: b.freeDays, daysInState: daysInState(b, now) })), missing: false, error: f.error })
      })
      // boxes that export bookings need in the next 14 days, per port (1012); the box counts themselves come from loadFleet above
      void klRpc('kl_home_fleet', { p_days: 14 }).then((r) => { if (live) setNeed(((r.data ?? []) as { port: string; need: number }[]).map((x) => ({ port: x.port, need: Number(x.need) || 0 }))) })
    }
    if (dndOk) void loadDndBoard(false).then((r) => { if (live) setDnd(r) })
    if (mnrOk) void loadMnrBoard().then((r) => { if (live) setMnrWaiting(r.missing || r.error ? 0 : r.jobs.filter((j) => j.stage === 'estimate_received' || j.stage === 'waiting_approval').length) })
    if (nvOk) void klRpc('kl_home_steps', {}).then((r) => {
      if (!live) return
      setSteps({
        rows: ((r.data ?? []) as { booking_id: string; booking_ref: string; direction: string; customer: string | null; status: string; step: string; step_label: string; due_on: string | null; detail: string | null }[])
          .map((x) => ({ bookingId: x.booking_id, bookingRef: x.booking_ref, direction: x.direction, customer: x.customer, status: x.status, step: x.step, stepLabel: x.step_label, dueOn: x.due_on, detail: x.detail })),
        missing: r.missing, error: r.error,
      })
    })
    if (admin) void loadAgents().then((a) => loadAgreements(a)).then((r) => { if (live) setAgreements(r.rows) }).catch(() => { if (live) setAgreements([]) })
    return () => { live = false }
  }, [ready, nvOk, fleetOk, dndOk, mnrOk, admin, company])

  const today = todayIso()
  const nv = useMemo(() => (bookings ? nvoccCounts(bookings.rows, today) : null), [bookings, today])
  const arr = nv ? arrivingCard(nv.arriving, nv.etaMissing) : null
  const bc = useMemo(() => (boxes ? boxCounts(boxes.rows) : null), [boxes])
  const ports = useMemo(() => (boxes && need ? fleetByPort(boxes.rows, need) : null), [boxes, need])
  const dndRows = useMemo(() => (dnd?.rows ?? []).map((r) => ({ containerNo: r.containerNo, clockEnd: r.clockEnd, freeLeft: r.freeLeft, over: r.over })), [dnd])
  const running = useMemo(() => (dnd?.rows ?? []).filter((r) => !r.clockEnd && r.over > 0), [dnd])
  const unbilled = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of running) if (r.unbilled != null) m.set(r.currency ?? 'USD', (m.get(r.currency ?? 'USD') ?? 0) + r.unbilled)
    return [...m.entries()]
  }, [running])
  const ending = useMemo(() => freeDaysEndingSoon(dndRows, 3), [dndRows])
  // sweep item 20: a finished booking (closed or cancelled) has no step to do, so it never shows here (it showed "Send CRO")
  const openSteps = useMemo(() => {
    if (!steps) return []
    if (!bookings) return steps.rows
    const open = new Set(bookings.rows.filter(nvIsOpen).map((b) => b.id))
    return steps.rows.filter((x) => open.has(x.bookingId))
  }, [steps, bookings])
  const list = useMemo(() => todayList(openSteps, today), [openSteps, today])
  const counts = useMemo(() => stepCounts(openSteps), [openSteps])

  // 007b: what waits on someone today. Each list is read only for people who may see it; a row shows only when it has something.
  const needRows: NeedRow[] | undefined = useMemo(() => {
    const waiting = [nvOk && (!bookings || cros === null), fleetOk && (!boxes || !need), dndOk && !dnd, mnrOk && mnrWaiting === null, admin && agreements === null]
    if (waiting.some(Boolean)) return undefined
    const rows: NeedRow[] = []
    const outLong = boxesOutTooLong(boxes?.rows ?? [], dndRows)
    if (outLong.length) rows.push({ key: 'out', title: 'Boxes out too long', line: `${plural(outLong.length, 'box', 'boxes')} still with the customer after free days ran out`, tone: 'danger', to: dndOk ? '/dnd' : '/fleet' })
    if (ending.length) rows.push({ key: 'ending', title: 'Free days ending soon', line: `${plural(ending.length, 'box', 'boxes')} within 3 days`, tone: 'warn', to: '/dnd' })
    if (mnrWaiting) rows.push({ key: 'mnr', title: 'M&R estimates waiting', line: `${plural(mnrWaiting, 'estimate')} to check or approve`, tone: 'warn', to: '/mnr' })
    if (cros?.length) rows.push({ key: 'cro', title: 'CRO expired, no box picked up', line: `${refList(cros)}: re-issue the CRO or cancel the booking`, tone: 'danger', to: '/nvocc' })
    const haz = hazNoMsds(bookings?.rows ?? [])
    if (haz.length) rows.push({ key: 'msds', title: 'Hazardous cargo without MSDS', line: `${refList(haz.map((b) => b.ref))}: attach the MSDS`, tone: 'danger', to: haz.length === 1 ? `/nvocc/${encodeURIComponent(haz[0].ref)}` : '/nvocc?show=open' })
    for (const s of shortPorts(ports ?? [])) rows.push({ key: `short-${s.port}`, title: `${s.port} is short of ${plural(s.short, 'box', 'boxes')}`, line: 'Export bookings in the next 14 days need more boxes than are available', tone: 'warn', to: admin ? '/fleet/balance' : '/fleet' })
    for (const a of agreements ?? []) {
      if (a.status !== 'active') continue
      const d = daysLeft(a)
      if (d !== null && d >= 0 && d <= 30) rows.push({ key: `agr-${a.id}`, title: `Agency agreement ends in ${plural(d, 'day')}`, line: `${a.agentName || 'Agent'} · ${a.port}`, tone: 'warn', to: '/agreements' })
    }
    return rows
  }, [nvOk, fleetOk, dndOk, mnrOk, admin, bookings, cros, boxes, need, dnd, dndRows, ending, mnrWaiting, ports, agreements])

  if (!ready) return <SectionSkeleton title="NVOCC" />
  if (!nvOk && !fleetOk && !dndOk) return null

  return (
    <section className="space-y-3" data-testid="kl-home-nvocc" aria-labelledby="kl-home-nvocc">
      <SectionHead id="kl-home-nvocc" title="NVOCC" sub="NVOCC bookings, own boxes, free days and D&D"
        action={canNew ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => nav('/nvocc?new=1')}>New NVOCC booking</button> : undefined} />

      {nvOk && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Stat label="Open NVOCC bookings" value={nv ? nv.open : undefined} note={nv ? `${nv.madeThisMonth} made this month` : ''} to="/nvocc?show=open" />
          <Stat label="On the water" value={nv ? nv.onWater : undefined} note="Sailed, not yet arrived" to="/nvocc?show=water" />
          <Stat label="Arriving in 7 days" value={arr ? (arr.value ?? 'Not set') : undefined} tone={arr && arr.value === null ? 'warn' : undefined} note={arr?.note ?? ''} to="/nvocc?show=arriving" />
          <Stat label="Free days ending" value={!dndOk ? '—' : dnd ? (dnd.missing ? '—' : ending.length) : undefined} tone={ending.length ? 'warn' : undefined}
            note={!dndOk ? 'Opens with the Free days tick' : dnd?.missing ? 'Free days & D&D not switched on yet' : 'Boxes, within 3 days'} to={dndOk ? '/dnd' : undefined} />
        </div>
      )}

      {fleetOk || dndOk ? (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {fleetOk ? <>
            <Stat label="Boxes available" value={bc ? bc.available : undefined} to="/fleet"
              note={bc ? `of ${bc.total} in the fleet${bc.unknown ? ` · ${bc.unknown} with no move recorded` : ''}` : ''} />
            <Stat label="With customers or on water" value={bc ? bc.outWithCustomer + bc.ladenAtPort + bc.onWater : undefined} to="/fleet"
              note={bc ? `${bc.outWithCustomer} with customers · ${bc.ladenAtPort} laden at port · ${bc.onWater} on water` : ''} />
            <Stat label="In M&R" value={bc ? bc.mnr : undefined} tone={bc && bc.mnr > 0 ? 'warn' : undefined} to="/fleet"
              note={bc ? `${bc.awaitingSurvey} empty back, survey due · ${bc.damaged} damaged or in repair` : ''} />
          </> : <Stat label="Fleet" value="—" note="The fleet counts open with the Fleet tick." />}
          <Stat label="Detention running" tone={running.length > 0 ? 'danger' : undefined} to={dndOk ? '/dnd' : undefined}
            value={!dndOk ? '—' : dnd ? (dnd.missing ? '—' : plural(running.length, 'box', 'boxes')) : undefined}
            note={!dndOk ? 'Opens with the Free days tick' : dnd?.missing ? 'Free days & D&D not switched on yet'
              : sight.seesAmounts ? (unbilled.length ? `${unbilled.map(([c, v]) => fmtMoney(c, v)).join(' · ')} accrued, not yet billed` : 'Nothing accrued and unbilled')
                : 'Past free days · amounts hidden'} />
        </div>
      ) : null}
      {boxes?.error && <p className="ops-err">Could not read the fleet: {boxes.error}</p>}
      {bookings?.error && <p className="ops-err">Could not read the NVOCC bookings: {bookings.error}</p>}

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1.4fr_1fr]">
        <Card title="Needs you today" right={needRows ? <span className="ops-cap">{plural(needRows.length, 'item')}</span> : undefined}>
          {!needRows ? <div className="space-y-3 p-4"><Skel h={28} /><Skel h={28} /><Skel h={28} /></div>
            : needRows.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Nothing in NVOCC needs you today.</p>
              : needRows.map((a) => (
                <button key={a.key} type="button" onClick={() => nav(a.to)} className="ops-row w-full text-left">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: a.tone === 'danger' ? 'var(--danger, var(--er))' : 'var(--warning, var(--wa))' }} />
                  <span className="min-w-0 flex-1"><span className="block font-medium">{a.title}</span><span className="ops-cap block truncate">{a.line}</span></span>
                  <span className="ops-link text-[12px]">Open</span>
                </button>
              ))}
        </Card>

        <Card title="Fleet by port" right={fleetOk ? <Link to="/fleet" className="ops-link text-[12px]">Open fleet</Link> : undefined}>
          {!fleetOk ? <p className="ops-muted px-4 py-6 text-center">Fleet by port opens with the Fleet tick.</p>
            : !ports ? <div className="space-y-3 p-4"><Skel h={22} /><Skel h={22} /><Skel h={22} /></div>
              : ports.length === 0 ? <p className="ops-muted px-4 py-6 text-center">No box has a port recorded yet.</p>
                : (
                  // 007c: overflow-y stays hidden, so this box never becomes a second up-and-down scroller that catches Page Down
                  <div className="overflow-x-auto overflow-y-hidden">
                    <table className="w-full text-fs-body">
                      <thead className="text-fs-caption uppercase tracking-wide text-text-muted">
                        <tr><th className="px-4 py-2 text-left font-medium">Port</th><th className="px-3 py-2 text-right font-medium">Available</th><th className="px-3 py-2 text-right font-medium">Out or loaded</th><th className="px-3 py-2 text-right font-medium">M&amp;R</th><th className="px-4 py-2 text-right font-medium">Need in 14 days</th></tr>
                      </thead>
                      <tbody>
                        {ports.map((p) => (
                          <tr key={p.port} className="border-t border-border">
                            <td className="px-4 py-2 text-text">{p.port}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-text">{p.available}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-text">{p.outOrLoaded}</td>
                            <td className="px-3 py-2 text-right tabular-nums text-text">{p.mnr}</td>
                            <td className={`px-4 py-2 text-right tabular-nums ${p.need > p.available ? 'font-semibold text-chip-hold-fg' : 'text-text'}`}>{p.need}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
        </Card>
      </div>

      {nvOk && (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          <Card title="Bookings by step" right={<span className="ops-cap">Counts only</span>}>
            {steps?.missing ? <div className="p-4"><NotSwitchedOn what="Bookings by step" file="1012" /></div>
              : !steps ? <div className="space-y-3 p-4"><Skel h={20} /><Skel h={20} /><Skel h={20} /></div>
                : counts.map((c) => (
                  <div key={c.key} className="ops-row"><span className="min-w-0 flex-1">{c.label}</span><span className="font-medium tabular-nums">{c.n}</span></div>
                ))}
          </Card>
          <Card title="Your list today" right={steps && !steps.missing ? <span className="ops-cap">{plural(list.length, 'step')}</span> : undefined}>
            {steps?.missing ? <div className="p-4"><NotSwitchedOn what="Your list" file="1012" /></div>
              : !steps ? <div className="space-y-3 p-4"><Skel h={26} /><Skel h={26} /><Skel h={26} /></div>
                : list.length === 0 ? <p className="ops-muted px-4 py-6 text-center">Nothing due. Every open NVOCC booking is moving.</p>
                  : list.map((s) => {
                    const b = dueBadge(s.dueOn, today)
                    return (
                      <button key={s.bookingId + s.step} type="button" className="ops-row w-full text-left" onClick={() => nav(`/nvocc/${encodeURIComponent(s.bookingRef || s.bookingId)}`)}>
                        <span className="min-w-0 flex-1"><span className="block font-medium">{s.stepLabel} · {s.bookingRef}</span><span className="ops-cap block truncate">{[s.customer, s.detail].filter(Boolean).join(' · ')}</span></span>
                        <span className={`whitespace-nowrap rounded-btn px-2.5 py-1 text-fs-caption font-semibold ${TONE[b.tone]}`}>{b.text}</span>
                      </button>
                    )
                  })}
            {steps?.error && <p className="ops-err px-4 pb-3">{steps.error}</p>}
          </Card>
        </div>
      )}
    </section>
  )
}

/** A section heading with its own button, the size of the RKS Home's card titles. */
export function SectionHead({ id, title, sub, action }: { id: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-2 pt-3">
      <div>
        <h2 id={id} className="text-fs-section font-semibold text-text">{title}</h2>
        {sub && <p className="ops-cap mt-0.5">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

/** While the person's ticks are read: the section's place, in grey, at its usual height. */
export function SectionSkeleton({ title }: { title: string }) {
  return (
    <section className="space-y-3" aria-busy="true">
      <h2 className="border-b border-border pb-2 pt-3 text-fs-section font-semibold text-text">{title}</h2>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Stat key={i} label="" value={undefined} note="" />)}</div>
    </section>
  )
}
