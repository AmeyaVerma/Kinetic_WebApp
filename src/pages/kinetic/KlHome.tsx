import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardHeader } from '../../components/ui/Card'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { displayContainerNo } from '../../lib/klDomain'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { approvalSummary } from '../../lib/approvalText'
import { klRpc } from './klRelease'
import { loadDndBoard, type DndRow } from './klDnd'
import { daysLeft, loadAgents, loadAgreements, type Agreement } from './klAgency'
import { NotSwitchedOn } from './KlState'
import { Kpi } from './portal/PortalBits'
import {
  dueBadge, fmtMoney, greeting, pastFreeDays, shortPorts, stepCounts, todayList,
  type FleetPortRow, type HomeStep, type MoneyRow,
} from './klHome'
import { firstName } from '../../lib/firstName'
import { profitTone } from '../../lib/profitTone'

/**
 * P11 K01 Home for Kinetic Line. Admin: "Needs you today", fleet by port, this month's money and D&D / M&R money.
 * Staff: "Your list today", bookings by step (counts only), boxes past free days (days only, never amounts).
 * Every number is read through the 1002 / 1005 / 1012 functions, which refuse what the person may not see; each card
 * shows its own "not switched on yet" state until its SQL file is applied.
 */
type Load<T> = { rows: T; missing: boolean; error: string | null } | null
const todayIso = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
const TONE = { bad: 'bg-chip-hold-bg text-chip-hold-fg', warn: 'bg-chip-customs-bg text-chip-customs-fg', muted: 'bg-surface-head text-text-2' } as const

/** embedded (KR1): shown as the NVOCC section under the RKS Home, so it does not greet a second time. */
export function KlHome({ klf = false, embedded = false }: { klf?: boolean; embedded?: boolean }) {
  const admin = useIsAdminView()
  const access = useAccess()
  const sight = useKlMoney()
  const me = useCurrentUser()
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const pending = useApprovalsForMe()
  const fleetOk = admin || access.can('kl.fleet.view')
  const dndOk = admin || access.can('kl.dnd.view') || sight.seesAmounts
  const canNew = admin || access.can('kbookings.nvocc_new.use')

  const [summary, setSummary] = useState<Load<{ group: string; boxes: number }[]>>(null)
  const [ports, setPorts] = useState<Load<FleetPortRow[]>>(null)
  const [steps, setSteps] = useState<Load<HomeStep[]>>(null)
  const [dnd, setDnd] = useState<Load<DndRow[]>>(null)
  const [money, setMoney] = useState<Load<MoneyRow[]>>(null)
  const [agreements, setAgreements] = useState<Agreement[]>([])

  const load = useCallback(async () => {
    void fetchApprovals()
    const jobs: Promise<unknown>[] = []
    if (fleetOk) {
      jobs.push(klRpc('kl_fleet_summary', {}).then((r) => setSummary({ rows: ((r.data ?? []) as { fleet_group: string; boxes: number }[]).map((x) => ({ group: x.fleet_group, boxes: Number(x.boxes) })), missing: r.missing, error: r.error })))
      jobs.push(klRpc('kl_home_fleet', { p_days: 14 }).then((r) => setPorts({ rows: ((r.data ?? []) as { port: string; available: number; out_or_loaded: number; mnr: number; need: number }[]).map((x) => ({ port: x.port, available: x.available, outOrLoaded: x.out_or_loaded, mnr: x.mnr, need: x.need })), missing: r.missing, error: r.error })))
    }
    jobs.push(klRpc('kl_home_steps', {}).then((r) => setSteps({
      rows: ((r.data ?? []) as { booking_id: string; booking_ref: string; direction: string; customer: string | null; status: string; step: string; step_label: string; due_on: string | null; detail: string | null }[])
        .map((x) => ({ bookingId: x.booking_id, bookingRef: x.booking_ref, direction: x.direction, customer: x.customer, status: x.status, step: x.step, stepLabel: x.step_label, dueOn: x.due_on, detail: x.detail })),
      missing: r.missing, error: r.error })))
    if (dndOk) jobs.push(loadDndBoard(false).then((r) => setDnd(r)))
    if (admin) {
      jobs.push(klRpc('kl_home_money', {}).then((r) => setMoney({ rows: ((r.data ?? []) as MoneyRow[]).map((x) => ({ ...x, amount: x.amount == null ? null : Number(x.amount) })), missing: r.missing, error: r.error })))
      jobs.push(loadAgents().then((a) => loadAgreements(a)).then((r) => setAgreements(r.rows)).catch(() => setAgreements([])))
    }
    await Promise.all(jobs)
  }, [fetchApprovals, fleetOk, dndOk, admin])
  useEffect(() => { void load() }, [load])

  const today = todayIso()
  const groups = useMemo(() => new Map((summary?.rows ?? []).map((g) => [g.group, g.boxes])), [summary])
  const total = useMemo(() => (summary?.rows ?? []).filter((g) => g.group !== 'Out of fleet').reduce((a, g) => a + g.boxes, 0), [summary])
  const g = (k: string) => groups.get(k) ?? 0
  const running = useMemo(() => (dnd?.rows ?? []).filter((r) => !r.clockEnd && r.over > 0), [dnd])
  const unbilled = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of running) if (r.unbilled != null) m.set(r.currency ?? 'USD', (m.get(r.currency ?? 'USD') ?? 0) + r.unbilled)
    return [...m.entries()]
  }, [running])
  const past = useMemo(() => pastFreeDays(dnd?.rows ?? []), [dnd])
  const short = useMemo(() => shortPorts(ports?.rows ?? []), [ports])
  const ending = useMemo(() => agreements.filter((a) => a.status === 'active').map((a) => ({ a, d: daysLeft(a) })).filter((x) => x.d !== null && x.d >= 0 && x.d <= 30), [agreements])
  const mnrWaiting = pending.filter((a) => a.entityType === 'repair_estimate').length
  const list = useMemo(() => todayList(steps?.rows ?? [], today), [steps, today])
  const counts = useMemo(() => stepCounts(steps?.rows ?? []), [steps])
  const needsToday = pending.length + short.length + ending.length
  const first = firstName(me?.name)
  const dayText = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })

  return (
    <section className="space-y-5" data-testid="kl-home">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {embedded ? <h2 className="text-xl font-semibold text-text">NVOCC</h2> : <h1 className="text-2xl font-semibold text-text">{greeting(Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })))}{first ? `, ${first}` : ''}</h1>}
          <p className="mt-1 text-fs-body text-text-2">
            {embedded ? 'Fleet, free days and D&D, NVOCC bookings' : `Kinetic Line · ${dayText}`} · {admin ? `${needsToday} ${needsToday === 1 ? 'thing needs' : 'things need'} someone today` : `${list.length} ${list.length === 1 ? 'thing' : 'things'} on your list`}
          </p>
        </div>
        {canNew && <Link to="/nvocc?new=1" className="rounded-btn bg-accent px-4 py-2 text-fs-body font-semibold text-accent-ink hover:opacity-90">New NVOCC booking</Link>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {fleetOk ? <>
          <Kpi label="Boxes available" value={summary ? g('Available') : '…'} note={summary?.missing ? 'Fleet not switched on yet' : `of ${total} in the fleet · sound, gated in empty`} />
          <Kpi label="With shipper or on water" value={summary ? g('Out with customer') + g('Laden at port') + g('On water') : '…'}
            note={`${g('Out with customer')} out with customers · ${g('Laden at port')} laden at port · ${g('On water')} on water`} />
          <Kpi label="In M&R" value={summary ? g('M&R') : '…'} tone={g('M&R') > 0 ? 'warn' : undefined}
            note={admin ? `${mnrWaiting} ${mnrWaiting === 1 ? 'estimate waits' : 'estimates wait'} for your approval` : 'Returned damaged or waiting survey'} />
        </> : <div className="sm:col-span-2 xl:col-span-3"><Kpi label="Fleet" value="—" note="The fleet counts open with the Fleet tick." /></div>}
        <Kpi label="Detention running" value={!dndOk ? '—' : dnd ? `${running.length} ${running.length === 1 ? 'box' : 'boxes'}` : '…'} tone={running.length > 0 ? 'bad' : undefined}
          note={!dndOk ? 'Opens with the Free days tick' : dnd?.missing ? 'Free days and D&D not switched on yet'
            : sight.seesAmounts ? (unbilled.length ? `${unbilled.map(([c, v]) => fmtMoney(c, v)).join(' · ')} accrued, not yet billed` : 'Nothing accrued and unbilled')
            : 'Past free days · amounts hidden'} />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {admin ? (
          <Card>
            <CardHeader title="Needs you today" />
            <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">Approvals and risks across Kinetic</p>
            <ul className="divide-y divide-border px-5 pb-3">
              {pending.slice(0, 5).map((a) => (
                <Row key={a.id} title={`${approvalSummary(a, a.bookingId)}${a.bookingId && !a.summary.includes(a.bookingId) ? ` · ${a.bookingId}` : ''}`} sub={`Asked by ${a.requestedBy}`}
                  action={<Link to="/approvals" className="rounded-btn bg-chip-customs-bg px-2.5 py-1 text-fs-caption font-semibold text-chip-customs-fg">Approval</Link>} />
              ))}
              {pending.length > 5 && <li className="py-2 text-fs-caption text-text-muted"><Link to="/approvals" className="text-accent hover:underline">{pending.length - 5} more on Approvals</Link></li>}
              {ending.map(({ a, d }) => (
                <Row key={a.id} title={`Agency agreement ends in ${d} day${d === 1 ? '' : 's'}`} sub={`${a.agentName ?? 'Agent'} · ${a.port}`}
                  action={<Link to="/agreements" className="rounded-btn bg-surface-head px-2.5 py-1 text-fs-caption font-semibold text-text-2">Renew</Link>} />
              ))}
              {short.map((s) => (
                <Row key={s.port} title={`${s.port} is short of ${s.short} ${s.short === 1 ? 'box' : 'boxes'} in the next 14 days`} sub="Record an empty move, or lease boxes in"
                  action={<Link to="/fleet/balance" className="rounded-btn bg-accent-tint px-2.5 py-1 text-fs-caption font-semibold text-accent">Plan</Link>} />
              ))}
              {needsToday === 0 && <li className="py-6 text-center text-fs-body text-text-muted">Nothing waits on you today.</li>}
            </ul>
          </Card>
        ) : (
          <Card>
            <CardHeader title="Your list today" />
            <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">Bookings with a next step due</p>
            {steps?.missing ? <div className="px-5 pb-5"><NotSwitchedOn what="Your list" file="1012" /></div> : (
              <ul className="divide-y divide-border px-5 pb-3">
                {list.map((s) => { const b = dueBadge(s.dueOn, today); return (
                  <Row key={s.bookingId + s.step} title={<>{s.stepLabel} · <Link to={`/nvocc/${s.bookingId}`} className="font-mono hover:underline">{s.bookingRef}</Link></>}
                    sub={[s.customer, s.detail].filter(Boolean).join(' · ')}
                    action={<span className={`whitespace-nowrap rounded-btn px-2.5 py-1 text-fs-caption font-semibold ${TONE[b.tone]}`}>{b.text}</span>} />
                ) })}
                {steps && list.length === 0 && <li className="py-6 text-center text-fs-body text-text-muted">Nothing due. Every open booking is moving.</li>}
                {!steps && <li className="py-6 text-center text-fs-body text-text-muted">Reading the bookings…</li>}
                {steps?.error && <li className="py-3 text-fs-caption text-danger">{steps.error}</li>}
              </ul>
            )}
          </Card>
        )}

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-fs-section font-semibold text-text">Fleet by port</h3>
            {fleetOk && <Link to="/fleet" className="text-fs-body font-medium text-accent hover:underline">Open fleet</Link>}
          </div>
          {!fleetOk ? <Card className="px-5 py-6 text-center text-fs-body text-text-muted">Fleet by port opens with the Fleet tick.</Card>
            : ports?.missing ? <NotSwitchedOn what="Fleet by port" file="1012" />
            : (
              <Card className="overflow-x-auto">
                <table className="w-full text-fs-body">
                  <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
                    <tr><th className="px-4 py-2.5 text-left">Port</th><th className="px-4 py-2.5 text-right">Available</th><th className="px-4 py-2.5 text-right">Out or loaded</th><th className="px-4 py-2.5 text-right">M&amp;R</th><th className="px-4 py-2.5 text-right">Need in 14 days</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(ports?.rows ?? []).map((p) => (
                      <tr key={p.port}>
                        <td className="px-4 py-2.5 text-text">{p.port}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-text">{p.available}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-text">{p.outOrLoaded}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-text">{p.mnr}</td>
                        <td className={`px-4 py-2.5 text-right font-mono ${p.need > p.available ? 'font-semibold text-chip-hold-fg' : 'text-text'}`}>{p.need}</td>
                      </tr>
                    ))}
                    {ports && ports.rows.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-text-muted">No boxes in the fleet yet.</td></tr>}
                    {!ports && <tr><td colSpan={5} className="px-4 py-6 text-center text-text-muted">Reading the fleet…</td></tr>}
                  </tbody>
                </table>
                {ports?.error && <p className="px-4 py-2 text-fs-caption text-danger">{ports.error}</p>}
              </Card>
            )}
        </div>
      </div>

      {admin ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <MoneyCard title="This month" sub="Sailing this month · each currency on its own (no exchange-rate table) · Kinetic only" rows={money} section="month" />
          <MoneyCard title="D&D and M&R money" sub="This month" rows={money} section="dnd" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <Card>
            <CardHeader title="Bookings by step" />
            <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">Counts only</p>
            <ul className="px-5 pb-4">
              {counts.map((c) => (
                <li key={c.key} className="flex items-center justify-between py-2 text-fs-body"><span className="text-text">{c.label}</span><span className="font-mono text-text">{c.n}</span></li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Boxes past free days" />
            <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">Days only · charges are shown to Admin and Accounts</p>
            {!dndOk ? <p className="px-5 pb-5 text-fs-body text-text-muted">Opens with the Free days tick.</p>
              : dnd?.missing ? <div className="px-5 pb-5"><NotSwitchedOn what="Free days" file="1005" /></div> : (
              <ul className="divide-y divide-border px-5 pb-3">
                {past.slice(0, 6).map((r) => (
                  <li key={r.containerNo} className="flex items-center justify-between gap-3 py-2.5 text-fs-body">
                    <span className="font-mono text-text">{displayContainerNo(r.containerNo)}</span>
                    <span className="min-w-0 flex-1 truncate text-text-2">{r.customer ?? ''}{r.direction ? ` · ${r.direction === 'Import' ? 'destination' : 'origin'}` : ''}</span>
                    <span className="rounded-btn bg-chip-hold-bg px-2 py-0.5 text-fs-caption font-semibold text-chip-hold-fg">+{r.over} day{r.over === 1 ? '' : 's'}</span>
                  </li>
                ))}
                {dnd && past.length === 0 && <li className="py-6 text-center text-fs-body text-text-muted">No box is past its free days.</li>}
                {past.length > 6 && <li className="py-2 text-fs-caption"><Link to="/dnd" className="text-accent hover:underline">{past.length - 6} more on Free days and D&amp;D</Link></li>}
              </ul>
            )}
          </Card>
        </div>
      )}

      {klf && <p className="text-fs-caption text-text-muted">Freight forwarding jobs are on <Link to="/freight" className="text-accent hover:underline">Freight FWD</Link>.</p>}
    </section>
  )
}

function Row({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-fs-body font-medium text-text">{title}</p>
        {sub && <p className="truncate text-fs-caption text-text-muted">{sub}</p>}
      </div>
      {action}
    </li>
  )
}

function MoneyCard({ title, sub, rows, section }: { title: string; sub: string; rows: Load<MoneyRow[]>; section: 'month' | 'dnd' }) {
  const mine = (rows?.rows ?? []).filter((r) => r.section === section)
  return (
    <Card>
      <CardHeader title={title} tag={<AdminOnlyTag />} />
      <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">{sub}</p>
      {rows?.missing ? <div className="px-5 pb-5"><NotSwitchedOn what={title} file="1012" /></div> : (
        <ul className="px-5 pb-4">
          {mine.map((r, i) => {
            const profit = r.line === 'Profit'
            return (
              <li key={`${r.line}-${r.currency}-${i}`} className={`flex items-baseline justify-between gap-3 py-2 text-fs-body ${profit ? 'mt-1 border-t border-border pt-3' : ''}`}>
                <span className="text-text-2">{r.line}{r.note ? <span className="text-text-muted"> · {r.note}</span> : null}</span>
                <span className={`font-mono ${profit ? `text-lg font-semibold ${profitTone(r.amount)}` : 'text-text'}`}>{fmtMoney(r.currency, r.amount)}</span>
              </li>
            )
          })}
          {rows && mine.length === 0 && <li className="py-6 text-center text-fs-body text-text-muted">Nothing recorded this month yet.</li>}
          {!rows && <li className="py-6 text-center text-fs-body text-text-muted">Reading…</li>}
          {rows?.error && <li className="py-2 text-fs-caption text-danger">{rows.error}</li>}
        </ul>
      )}
    </Card>
  )
}
