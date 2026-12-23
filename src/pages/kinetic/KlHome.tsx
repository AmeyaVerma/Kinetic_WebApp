import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, Skel } from '../../components/ops/ui'
import { MoreRows } from '../../components/ui/rksCards'
import { portShown } from '../../lib/portDisplay'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { useAuthStore } from '../../store/useAuthStore'
import type { DndRow } from './klDnd'
import { loadDndBoard } from './klDnd'
import { NotSwitchedOn } from './KlState'
import {
  boxCounts, fleetByPort, freeDaysEndingSoon, nvInHomeView, nvoccCounts, nvoccMyDay, stepCounts,
  type HomeBox, type HomeNvBooking, type HomeStep, type MyDayExtraRow,
} from './klHome'
import { loadBoxNeed, loadHomeBoxes, loadHomeSteps, loadNvBookings, openStepsOf, todayIst, type Load } from './klHomeData'
import { loadKlCutoffAlerts, type KlCutoffLoad } from './klCutoffs'
import { whenText } from './klCutoffRules'

/**
 * Kinetic Home, NVOCC data (18 Dec, RKS-style Home). The page itself is components/home/KlHomePage.tsx; this hook reads the NVOCC
 * half once for it: bookings (never test bookings), each box's state from its last move (the Fleet page's own loader), the free
 * days board (days only; amounts reach the page only for people with the amounts tick) and each open booking's next step.
 * The warnings that used to sit in the card "Needs you today" are in the warnings bell now (klHomeData.loadNvoccWarnings).
 */
export function useKlNvoccHome() {
  const admin = useIsAdminView()
  const access = useAccess()
  const sight = useKlMoney()
  const company = useAuthStore((s) => s.activeCompanyId)
  const ready = admin || access.loaded
  const nvOk = admin || access.can('kbookings.nvocc_list.view')
  const nvRead = nvOk || access.can('kb.shipment.view') || access.can('kb.overview.view') // the database's own rule (can_read_nvocc)
  const fleetOk = admin || access.can('kl.fleet.view')
  const dndOk = admin || access.can('kl.dnd.view') || sight.seesAmounts
  const canNew = admin || access.can('kbookings.nvocc_new.use')

  const [bookings, setBookings] = useState<Load<HomeNvBooking[]> | null>(null)
  const [boxes, setBoxes] = useState<Load<HomeBox[]> | null>(null)
  const [need, setNeed] = useState<{ port: string; need: number }[] | null>(null)
  const [dnd, setDnd] = useState<Load<DndRow[]> | null>(null)
  const [steps, setSteps] = useState<Load<HomeStep[]> | null>(null)
  const [cutoffs, setCutoffs] = useState<KlCutoffLoad | null>(null)

  useEffect(() => {
    if (!ready) return
    let live = true
    if (nvRead) void loadNvBookings(company).then((r) => { if (live) setBookings(r.bookings) }, (e) => { if (live) setBookings({ rows: [], missing: false, error: String(e) }) })
    if (nvOk) {
      void loadHomeSteps().then((r) => { if (live) setSteps(r) })
      void loadKlCutoffAlerts(company).then((r) => { if (live) setCutoffs(r) }, (e) => { if (live) setCutoffs({ alerts: [], error: String(e) }) })
    }
    if (fleetOk) {
      void loadHomeBoxes().then((r) => { if (live) setBoxes(r) })
      void loadBoxNeed().then((r) => { if (live) setNeed(r) }, () => { if (live) setNeed([]) })
    }
    if (dndOk) void loadDndBoard(false).then((r) => { if (live) setDnd(r) })
    return () => { live = false }
  }, [ready, nvOk, nvRead, fleetOk, dndOk, company])

  const today = todayIst()
  const nv = useMemo(() => (bookings ? nvoccCounts(bookings.rows, today) : null), [bookings, today])
  const arriving = useMemo(() => (bookings ? bookings.rows.filter((b) => nvInHomeView('arriving', b, today)) : null), [bookings, today])
  const bc = useMemo(() => (boxes ? boxCounts(boxes.rows) : null), [boxes])
  const ports = useMemo(() => (boxes && need ? fleetByPort(boxes.rows, need) : null), [boxes, need])
  const dndRows = useMemo(() => (dnd?.rows ?? []).map((r) => ({ containerNo: r.containerNo, clockEnd: r.clockEnd, freeLeft: r.freeLeft, over: r.over })), [dnd])
  const running = useMemo(() => (dnd?.rows ?? []).filter((r) => !r.clockEnd && r.over > 0), [dnd])
  // amounts only for people allowed to see them (the board leaves them blank for anyone else as well)
  const unbilled = useMemo(() => {
    if (!sight.seesAmounts) return []
    const m = new Map<string, number>()
    for (const r of running) if (r.unbilled != null) m.set(r.currency ?? 'USD', (m.get(r.currency ?? 'USD') ?? 0) + r.unbilled)
    return [...m.entries()]
  }, [running, sight.seesAmounts])
  const ending = useMemo(() => freeDaysEndingSoon(dndRows, 3), [dndRows])
  const openSteps = useMemo(() => (steps ? openStepsOf(steps.rows, bookings?.rows) : []), [steps, bookings])
  const counts = useMemo(() => stepCounts(openSteps), [openSteps])
  const myDay: MyDayExtraRow[] | null = useMemo(() => (!nvOk ? [] : !steps || (!bookings && !steps.missing) ? null : steps.missing ? [] : nvoccMyDay(openSteps, today)), [nvOk, steps, bookings, openSteps, today])

  return { ready, admin, nvOk, nvRead, fleetOk, dndOk, canNew, seesAmounts: sight.seesAmounts, today, bookings, nv, arriving, boxes, bc, ports, dnd, running, unbilled, ending, steps, counts, myDay, cutoffs }
}
export type KlNvoccHome = ReturnType<typeof useKlNvoccHome>

/** NVOCC bookings per step, in the order the work runs (counts only), drawn like the RKS "Bookings by stage" bars. */
export function NvStepsCard({ h }: { h: KlNvoccHome }) {
  const { steps, counts } = h
  const max = Math.max(1, ...counts.map((x) => x.n))
  return (
    <Card title="NVOCC steps waiting" right={<Link to="/nvocc?show=open" className="ops-link text-[12px]">Open list</Link>}>
      {steps?.missing ? <div className="p-4"><NotSwitchedOn what="Bookings by step" file="1012" /></div>
        : !steps ? <div className="space-y-3 p-4"><Skel h={20} /><Skel h={20} /><Skel h={20} /></div>
          : (
            <div className="space-y-2.5 px-4 py-3">
              {counts.filter((c) => c.n > 0).map((c) => (
                <div key={c.key} className="flex items-center gap-3">
                  <span className="w-48 shrink-0 truncate text-[13px] text-text-2">{c.label}</span>
                  <span className="ops-bar-track flex-1"><span className="ops-bar-fill block" style={{ width: `${(c.n / max) * 100}%` }} /></span>
                  <span className="w-10 text-right mono">{c.n}</span>
                </div>
              ))}
            </div>
          )}
      {steps?.error && <p className="ops-err px-4 pb-3">{steps.error}</p>}
    </Card>
  )
}

/** Boxes per port: available, out or loaded, in M&R, and what export bookings need in the next 14 days. */
export function FleetByPortCard({ h }: { h: KlNvoccHome }) {
  const { ports } = h
  return (
    <Card title="Fleet by port" right={<Link to="/fleet" className="ops-link text-[12px]">Open fleet</Link>}>
      {!ports ? <div className="space-y-3 p-4"><Skel h={22} /><Skel h={22} /><Skel h={22} /></div>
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
                      <td className="px-4 py-2 text-text">{portShown(p.port)}</td>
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
      {h.boxes?.error && <p className="ops-err px-4 pb-3">Could not read the fleet: {h.boxes.error}</p>}
    </Card>
  )
}

/**
 * 21 Dec: SI, VGM and gate cut-offs of open export bookings, missed or within 3 days, whose step is not done (klCutoffRules.ts).
 * Missed first, then soonest. Each row opens the booking on its Containers tab.
 */
export function CutoffsCard({ h }: { h: KlNvoccHome }) {
  const [all, setAll] = useState(false)
  const c = h.cutoffs
  const rows = c ? [...c.alerts].sort((a, b) => (a.stage === 'missed' ? 0 : 1) - (b.stage === 'missed' ? 0 : 1) || Date.parse(a.due) - Date.parse(b.due)) : null
  return (
    <Card title="Cut-offs: SI, VGM and gate" right={<Link to="/nvocc?show=open" className="ops-link text-[12px]">Open list</Link>}>
      {!rows ? <div className="space-y-3 p-4"><Skel h={20} /><Skel h={20} /></div>
        : rows.length === 0 ? <p className="ops-muted px-4 py-6 text-center">No cut-off in the next 3 days is waiting on SI, VGM or gate-in.</p>
          : (
            <ul data-testid="kl-home-cutoffs" className="divide-y divide-border">
              {(all ? rows : rows.slice(0, 5)).map((a) => (
                <li key={a.key}>
                  <Link to={`/nvocc/${encodeURIComponent(a.ref || a.bookingId)}?tab=container`} className="flex items-start gap-3 px-4 py-2.5 hover:bg-surface-2">
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.stage === 'missed' || a.stage === 'd1' ? 'bg-red-500' : 'bg-amber-500'}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-text"><span className="font-medium">{a.label}</span> {whenText(a)}</span>
                      <span className="block truncate text-[12px] text-text-muted">{[a.ref, a.party, a.missing].filter(Boolean).join(' · ')}</span>
                    </span>
                  </Link>
                </li>
              ))}
              <li className="px-4 pb-2 empty:hidden"><MoreRows n={rows.length} max={5} all={all} onToggle={() => setAll((v) => !v)} /></li>
            </ul>
          )}
      {c?.error && <p className="ops-err px-4 pb-3">Could not read the cut-offs: {c.error}</p>}
    </Card>
  )
}
