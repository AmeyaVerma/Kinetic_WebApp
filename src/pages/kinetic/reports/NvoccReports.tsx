import { useBackState } from '../../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { Card, CardHeader } from '../../../components/ui/Card'
import { CsvButton } from '../../../components/ui/CsvButton'
import { AdminOnlyTag, useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { useAccess } from '../../../lib/access'
import { useFeature } from '../../../lib/features'
import { useKlMoney } from '../../../lib/klMoney'
import { displayContainerNo } from '../../../lib/klDomain'
import { useDataStore } from '../../../store/useDataStore'
import { NotSwitchedOn } from '../KlState'
import { klRpc } from '../klRelease'
import { loadDndBoard, type DndRow } from '../klDnd'
import { STEP_COUNT_LABEL, stepCounts, fmtMoney, fleetByPort, type HomeStep, type FleetPortRow, type MoneyRow } from '../klHome'
import { lastMoveGroup, loadFleet } from '../klFleet'
import { boxLinesOf, boxTotal } from '../../../components/nvocc/nvoccRules'
import { volumeBy, stageCounts, stageWord, monthKey, turnTimeBy, idleByPort, earningsPerBox, type VolInput, type EarnRow } from './klReports'
import { loadBoxMoves, type BoxMovesLoad } from './klBoxMoves'
import { loadAllRollovers, rollupBy, vesselChange, type Rollover } from '../klRollover'
import { readAll } from '../../../lib/readAll'
import { supabase } from '../../../lib/supabaseClient'

/**
 * P11: NVOCC reports for Kinetic, inside the Reports page (RKS reports stay as they are). Operations for everyone who can open
 * Reports: volumes, booking steps, fleet by port, free days (days only, amounts with the amounts tick), M&R stages (counts).
 * The month's money is Admin only (kl_home_money refuses anyone else in the database). Every CSV goes through downloadCsv,
 * which logs the export and drops money columns the person may not export.
 * 18 Dec (owner's ask): box turn time and idle box days (Fleet tick, days only) and earnings per box per month (Admin only).
 */
type Sub = 'volume' | 'steps' | 'rollover' | 'fleet' | 'turn' | 'idle' | 'dnd' | 'mnr' | 'money' | 'earn'
type Load<T> = { rows: T; missing: boolean; error: string | null } | null

export function NvoccReports() {
  const admin = useIsAdminView()
  const access = useAccess()
  const { seesAmounts } = useKlMoney()
  const fleetOk = admin || access.can('kl.fleet.view')
  const dndOk = admin || access.can('kl.dnd.view')
  const subs: { key: Sub; label: string; admin?: boolean }[] = [
    { key: 'volume', label: 'Volume' },
    { key: 'steps', label: 'Booking steps' },
    { key: 'rollover', label: 'Roll-overs' },
    ...(fleetOk ? [{ key: 'fleet' as Sub, label: 'Fleet by port' }, { key: 'turn' as Sub, label: 'Box turn time' }, { key: 'idle' as Sub, label: 'Idle box days' }] : []),
    ...(dndOk ? [{ key: 'dnd' as Sub, label: 'Free days' }] : []),
    { key: 'mnr', label: 'M&R stages' },
    ...(admin ? [{ key: 'money' as Sub, label: 'Money this month', admin: true }, { key: 'earn' as Sub, label: 'Earnings per box', admin: true }] : []),
  ]
  const [sub, setSub] = useBackState<Sub>('nvocc-reports.sub', 'volume')
  const shown: Sub = subs.some((s) => s.key === sub) ? sub : 'volume'
  return (
    <div className="space-y-4" data-testid="nvocc-reports">
      <div className="flex flex-wrap gap-1.5">
        {subs.map((s) => (
          <button key={s.key} type="button" onClick={() => setSub(s.key)} aria-pressed={shown === s.key}
            className={`inline-flex items-center gap-1.5 rounded-btn px-3 py-1.5 text-fs-caption font-semibold ${shown === s.key ? 'bg-accent text-accent-ink' : 'border border-border text-text-2 hover:bg-surface-head'}`}>
            {s.label}{s.admin && <AdminOnlyTag />}
          </button>
        ))}
      </div>
      {shown === 'volume' && <Volume />}
      {shown === 'steps' && <Steps />}
      {shown === 'rollover' && <Rollovers />}
      {shown === 'fleet' && <Fleet />}
      {shown === 'dnd' && <FreeDays seesAmounts={seesAmounts} />}
      {shown === 'mnr' && <Mnr />}
      {shown === 'money' && admin && <Money />}
      {shown === 'turn' && <TurnTime />}
      {shown === 'idle' && <IdleDays />}
      {shown === 'earn' && admin && <Earnings />}
    </div>
  )
}

function Table({ head, rows, right = [] }: { head: string[]; rows: (string | number)[][]; right?: number[] }) {
  if (rows.length === 0) return <p className="px-5 pb-5 text-fs-body text-text-muted">Nothing to show yet.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-fs-body">
        <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
          <tr>{head.map((h, i) => <th key={h} className={`px-5 py-2.5 font-semibold ${right.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, j) => (
            <tr key={j}>{r.map((c, i) => <td key={i} className={`px-5 py-2.5 text-text ${right.includes(i) ? 'text-right font-mono' : ''}`}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Volume() {
  const bookings = useDataStore((s) => s.bookings)
  const parties = useDataStore((s) => s.parties)
  const loaded = useDataStore((s) => s.bookingsLoaded)
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const fetchParties = useDataStore((s) => s.fetchParties)
  // sweep item 7: the report reads the bookings itself (it used to wait for another page to have read them)
  useEffect(() => { void fetchBookings(); void fetchParties() }, [fetchBookings, fetchParties])
  const [by, setBy] = useBackState<'month' | 'lane' | 'customer' | 'agent'>('nvocc-reports.by', 'month')
  const [dir, setDir] = useBackState<'' | 'Export' | 'Import'>('nvocc-reports.dir', '')
  const input = useMemo<VolInput[]>(() => {
    const name = new Map(parties.map((p) => [p.id, p.displayName || p.legalName]))
    return bookings.filter((b) => b.module === 'nvocc' && !b.demo && !b.isTest && (!dir || b.direction === dir)).map((b) => {
      const agentId = b.direction === 'Import' ? b.originAgentId : b.destinationAgentId
      return {
        date: b.bookingDate || b.etd || null, direction: b.direction, lane: [b.pol, b.pod].filter(Boolean).join(' to '),
        customer: b.bookingPartyName, agent: (agentId && name.get(agentId)) || '', boxes: boxTotal(boxLinesOf(b)) || Number(b.containerQty) || 0,
      }
    })
  }, [bookings, parties, dir])
  const rows = useMemo(() => volumeBy(input, by), [input, by])
  const title = { month: 'Month', lane: 'Lane', customer: 'Customer', agent: 'Agent' }[by]
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text'
  return (
    <Card>
      <CardHeader title={`NVOCC volume by ${title.toLowerCase()}`} action={<CsvButton filename={`nvocc-volume-by-${by}`} rows={rows.map((r) => ({ [title]: r.name, Bookings: r.bookings, Boxes: r.boxes }))} label="CSV" />} />
      <div className="flex flex-wrap gap-2 px-5 pb-3">
        <select aria-label="Group by" value={by} onChange={(e) => setBy(e.target.value as typeof by)} className={sel}>
          <option value="month">By month</option><option value="lane">By lane</option><option value="customer">By customer</option><option value="agent">By agent</option>
        </select>
        <select aria-label="Import or export" value={dir} onChange={(e) => setDir(e.target.value as typeof dir)} className={sel}>
          <option value="">Import and export</option><option value="Export">Export only</option><option value="Import">Import only</option>
        </select>
        <span className="self-center text-fs-caption text-text-muted">Counts only. Test bookings are left out.</span>
      </div>
      {!loaded ? <p className="px-5 pb-5 text-fs-body text-text-muted">Reading…</p>
        : <Table head={[title, 'Bookings', 'Boxes']} rows={rows.map((r) => [r.name, r.bookings, r.boxes])} right={[1, 2]} />}
    </Card>
  )
}

function useRpc<T>(fn: string, args: Record<string, unknown>, map: (d: unknown[]) => T, deps: unknown[]): Load<T> {
  const [v, setV] = useState<Load<T>>(null)
  useEffect(() => {
    let live = true
    void klRpc(fn, args).then((r) => { if (live) setV({ rows: map((r.data ?? []) as unknown[]), missing: r.missing, error: r.error }) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return v
}

function State({ load, what, file }: { load: Load<unknown>; what: string; file: string }) {
  if (!load) return <p className="px-5 pb-5 text-fs-body text-text-muted">Reading…</p>
  if (load.missing) return <div className="px-5 pb-5"><NotSwitchedOn what={what} file={file} /></div>
  if (load.error) return <p className="px-5 pb-5 text-fs-body text-danger">{load.error}</p>
  return null
}

function Steps() {
  const load = useRpc<HomeStep[]>('kl_home_steps', {}, (d) => (d as Record<string, string | null>[]).map((x) => ({
    bookingId: x.booking_id ?? '', bookingRef: x.booking_ref ?? '', direction: x.direction ?? '', customer: x.customer, status: x.status ?? '',
    step: x.step ?? '', stepLabel: x.step_label ?? '', dueOn: x.due_on, detail: x.detail,
  }) as HomeStep), [])
  const counts = load && !load.missing ? stepCounts(load.rows) : []
  const list = load && !load.missing ? load.rows : []
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[320px_1fr]">
      <Card>
        <CardHeader title="Bookings by step" />
        <State load={load} what="Booking steps" file="1012" />
        {load && !load.missing && !load.error && <Table head={['Step', 'Bookings']} rows={counts.map((c) => [c.label, c.n])} right={[1]} />}
      </Card>
      <Card>
        <CardHeader title="Open bookings and their next step" action={<CsvButton filename="nvocc-booking-steps" label="CSV"
          rows={list.map((s) => ({ Booking: s.bookingRef, Direction: s.direction, Customer: s.customer ?? '', Step: STEP_COUNT_LABEL[s.step] ?? s.stepLabel, Due: s.dueOn ?? '' }))} />} />
        {load && !load.missing && !load.error && <Table head={['Booking', 'Customer', 'Step', 'Due']} rows={list.map((s) => [s.bookingRef, s.customer ?? '', STEP_COUNT_LABEL[s.step] ?? s.stepLabel, s.dueOn ?? ''])} />}
      </Card>
    </div>
  )
}

function Fleet() {
  // sweep item 7: the box counts come from the Fleet page's own loader, the same as Home (the database list counted 0 everywhere);
  // the database list still gives what export bookings need in the next 14 days
  const need = useRpc<{ port: string; need: number }[]>('kl_home_fleet', { p_days: 14 }, (d) => (d as Record<string, unknown>[]).map((x) => ({ port: String(x.port ?? ''), need: Number(x.need) || 0 })), [])
  const [boxes, setBoxes] = useState<{ rows: { port: string | null; group: ReturnType<typeof lastMoveGroup> }[]; error: string | null } | null>(null)
  useEffect(() => {
    let live = true
    void loadFleet().then((f) => { if (live) setBoxes({ rows: f.boxes.map((b) => ({ port: b.port, group: lastMoveGroup(b) })), error: f.error }) })
    return () => { live = false }
  }, [])
  const load: Load<FleetPortRow[]> = !boxes || !need ? null
    : { rows: fleetByPort(boxes.rows.map((b) => ({ containerNo: '', group: b.group, fleetStatus: null, port: b.port, freeDays: 0, daysInState: null })), need.missing ? [] : need.rows), missing: false, error: boxes.error }
  const rows = load?.rows ?? []
  return (
    <Card>
      <CardHeader title="Fleet by port" action={<CsvButton filename="nvocc-fleet-by-port" label="CSV"
        rows={rows.map((r) => ({ Port: r.port, Available: r.available, 'Out or loaded': r.outOrLoaded, 'In M&R': r.mnr, 'Needed next 14 days': r.need }))} />} />
      <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">Boxes only · needed means export bookings sailing in the next 14 days that still need boxes</p>
      <State load={load} what="Fleet by port" file="1012" />
      {load && !load.missing && !load.error && <Table head={['Port', 'Available', 'Out or loaded', 'In M&R', 'Needed']} rows={rows.map((r) => [r.port, r.available, r.outOrLoaded, r.mnr, r.need])} right={[1, 2, 3, 4]} />}
    </Card>
  )
}

function FreeDays({ seesAmounts }: { seesAmounts: boolean }) {
  const [load, setLoad] = useState<Load<DndRow[]>>(null)
  useEffect(() => { let live = true; void loadDndBoard().then((r) => { if (live) setLoad(r) }); return () => { live = false } }, [])
  const rows = (load?.rows ?? []).filter((r) => !r.clockEnd)
  const csv = rows.map((r) => ({
    Container: displayContainerNo(r.containerNo), Booking: r.bookingRef, Customer: r.customer ?? '', Direction: r.direction,
    'Days used': r.daysUsed, 'Free days': r.freeDays ?? 'Not set', 'Days over': r.over, ...(seesAmounts ? { 'Not billed': r.unbilled ?? '', Currency: r.currency ?? '' } : {}),
  }))
  return (
    <Card>
      <CardHeader title="Boxes on the free-days clock" action={<CsvButton filename="nvocc-free-days" rows={csv} label="CSV" />} />
      <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">{seesAmounts ? 'Days and the amount not billed yet' : 'Days only · amounts are shown to Admin and Accounts'}</p>
      <State load={load} what="Free days" file="1005" />
      {load && !load.missing && !load.error && (
        <Table head={['Container', 'Booking', 'Customer', 'Days used', 'Free', 'Over', ...(seesAmounts ? ['Not billed'] : [])]}
          rows={rows.map((r) => [displayContainerNo(r.containerNo), r.bookingRef, r.customer ?? '', r.daysUsed, r.freeDays ?? 'Not set', r.over, ...(seesAmounts ? [fmtMoney(r.currency, r.unbilled)] : [])])}
          right={[3, 4, 5, 6]} />
      )}
    </Card>
  )
}

function Mnr() {
  const load = useRpc<string[]>('kl_mnr_board', {}, (d) => (d as { stage: string }[]).map((x) => x.stage), [])
  const counts = load && !load.missing ? stageCounts(load.rows) : []
  return (
    <Card>
      <CardHeader title="M&R jobs by stage" action={<CsvButton filename="nvocc-mnr-stages" label="CSV" rows={counts.map((c) => ({ Stage: stageWord(c.stage), Jobs: c.n }))} />} />
      <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">Counts only</p>
      <State load={load} what="M&R" file="1008" />
      {load && !load.missing && !load.error && <Table head={['Stage', 'Jobs']} rows={counts.map((c) => [stageWord(c.stage), c.n])} right={[1]} />}
    </Card>
  )
}

function Money() {
  const one = useFeature('nv_profit')
  const [month, setMonth] = useBackState('nvocc-reports.month', () => new Date().toISOString().slice(0, 7))
  const load = useRpc<MoneyRow[]>('kl_home_money', { p_month: `${month}-01` }, (d) => (d as MoneyRow[]).map((x) => ({ ...x, amount: x.amount == null ? null : Number(x.amount) })), [month])
  const rows = load?.rows ?? []
  return (
    <Card>
      <CardHeader title="Money this month" tag={<AdminOnlyTag />} action={<CsvButton filename={`nvocc-money-${month}`} label="CSV"
        rows={rows.map((r) => ({ Section: r.section === 'month' ? 'Bookings sailing' : 'D&D and M&R', Line: r.line, Currency: r.currency ?? '', Amount: r.amount ?? '', Note: r.note ?? '' }))} />} />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <input type="month" aria-label="Month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)}
          className="rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text" />
        <span className="text-fs-caption text-text-muted">{one ? 'In rupees, before GST, by month of sailing. Only bookings with nothing missing are in the profit' : 'Each currency on its own (there is no exchange-rate table)'}</span>
      </div>
      <State load={load} what="Money this month" file="1012" />
      {load && !load.missing && !load.error && (
        <Table head={['Line', 'Currency', 'Amount', 'Note']} rows={rows.map((r) => [r.line, r.currency ?? '', r.amount == null ? '' : fmtMoney(r.currency, r.amount), r.note ?? ''])} right={[2]} />
      )}
    </Card>
  )
}

/* ── 18 Dec (owner's ask) ─────────────────────────────────────── */

function useBoxMoves(): BoxMovesLoad | null {
  const [v, setV] = useState<BoxMovesLoad | null>(null)
  useEffect(() => {
    let live = true
    void loadBoxMoves().then((r) => { if (live) setV(r) }, (e) => { if (live) setV({ turns: [], idle: [], idleNow: [], marksRead: 0, eventsRead: 0, eventsMissing: false, error: String(e) }) })
    return () => { live = false }
  }, [])
  return v
}

/** Where the figures come from, in one line, so a thin report says why it is thin. */
function SourceNote({ load }: { load: BoxMovesLoad }) {
  return (
    <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">
      Read from {load.marksRead} container dates on NVOCC bookings{load.eventsMissing ? '' : ` and ${load.eventsRead} fleet moves`}. A box counts only once both ends of a move are recorded.
    </p>
  )
}

/** Box turn time: days from the box going out (empty pick-up; for an import, stuffing or loading at origin) to its empty return. */
function TurnTime() {
  const load = useBoxMoves()
  const [by, setBy] = useBackState<'port' | 'month' | 'box'>('nvocc-reports.turn', 'port')
  const rows = useMemo(() => (load && by !== 'box' ? turnTimeBy(load.turns, by) : []), [load, by])
  const turns = useMemo(() => [...(load?.turns ?? [])].sort((a, b) => b.backOn.localeCompare(a.backOn) || a.containerNo.localeCompare(b.containerNo)), [load])
  const avgAll = load && load.turns.length ? Math.round((load.turns.reduce((s, t) => s + t.days, 0) / load.turns.length) * 10) / 10 : null
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text'
  const title = by === 'port' ? 'Port it went out from' : 'Month it came back'
  return (
    <Card>
      <CardHeader title="Box turn time" action={<CsvButton filename={`nvocc-box-turn-time-by-${by}`} label="CSV"
        rows={by === 'box'
          ? turns.map((t) => ({ Container: displayContainerNo(t.containerNo), Out: t.outOn, 'Out from': t.port, Back: t.backOn, 'Back at': t.backPort, Days: t.days }))
          : rows.map((r) => ({ [title]: r.label, Turns: r.turns, 'Average days': r.avg, Shortest: r.min, Longest: r.max }))} />} />
      {!load ? <p className="px-5 pb-5 text-fs-body text-text-muted">Reading…</p>
        : load.error ? <p className="px-5 pb-5 text-fs-body text-danger">{load.error}</p> : (
          <>
            <SourceNote load={load} />
            <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
              <select aria-label="Group by" value={by} onChange={(e) => setBy(e.target.value as typeof by)} className={sel}>
                <option value="port">Average per port</option><option value="month">Average per month</option><option value="box">Each turn</option>
              </select>
              <span className="text-fs-caption text-text-muted">
                {avgAll === null ? 'No finished turn recorded yet' : `${load.turns.length} finished turns · ${avgAll} days on average`} · days from pick-up (imports: stuffing or loading at origin) to empty return
              </span>
            </div>
            {load.turns.length === 0
              ? <p className="px-5 pb-5 text-fs-body text-text-muted">No box has both a pick-up and an empty return recorded yet, so there is no turn time to show. It fills in as the container dates (Empty pickup, Empty back) are entered on bookings or moves are recorded on Fleet.</p>
              : by === 'box'
                ? <Table head={['Container', 'Out', 'Out from', 'Back', 'Back at', 'Days']} rows={turns.slice(0, 500).map((t) => [displayContainerNo(t.containerNo), t.outOn, t.port, t.backOn, t.backPort, t.days])} right={[5]} />
                : <Table head={[title, 'Turns', 'Average days', 'Shortest', 'Longest']} rows={rows.map((r) => [r.label, r.turns, r.avg, r.min, r.max])} right={[1, 2, 3, 4]} />}
          </>
        )}
    </Card>
  )
}

/** Idle box days: days a box sat empty between its return and its next pick-up, per port, and the boxes sitting empty today. */
function IdleDays() {
  const load = useBoxMoves()
  const rows = useMemo(() => (load ? idleByPort(load.idle, load.idleNow) : []), [load])
  return (
    <Card>
      <CardHeader title="Idle box days by port" action={<CsvButton filename="nvocc-idle-box-days" label="CSV"
        rows={rows.map((r) => ({ Port: r.port, 'Finished idle spells': r.spells, 'Average idle days': r.avg, 'Boxes empty today': r.idleNow, 'Longest empty today': r.longestNow, 'Total idle days': r.totalDays }))} />} />
      {!load ? <p className="px-5 pb-5 text-fs-body text-text-muted">Reading…</p>
        : load.error ? <p className="px-5 pb-5 text-fs-body text-danger">{load.error}</p> : (
          <>
            <SourceNote load={load} />
            <p className="-mt-1 px-5 pb-3 text-fs-caption text-text-muted">
              A finished spell runs from the empty return to the next pick-up, at the port the box came back to. Boxes empty today (available or in M&amp;R) count their days so far: from their last recorded return, or from their last move when no return is recorded.
            </p>
            <Table head={['Port', 'Finished spells', 'Average days', 'Empty today', 'Longest today', 'Total idle days']}
              rows={rows.map((r) => [r.port, r.spells, r.spells ? r.avg : '—', r.idleNow, r.idleNow ? r.longestNow : '—', r.totalDays])} right={[1, 2, 3, 4, 5]} />
          </>
        )}
    </Card>
  )
}

const lastMonths = (n: number): string[] => {
  const d = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7)}-01T00:00:00Z`)
  const out: string[] = []
  for (let i = 0; i < n; i++) { const x = new Date(d); x.setUTCMonth(d.getUTCMonth() - i); out.push(x.toISOString().slice(0, 7)) }
  return out.reverse()
}

/**
 * Earnings per box per month (Admin only; kl_home_money refuses anyone else in the database). Sell and profit come from the same
 * figures as "Money this month" (NVOCC bookings sailing that month, each currency on its own); boxes are the boxes on those bookings.
 */
function Earnings() {
  const one = useFeature('nv_profit')
  const bookings = useDataStore((s) => s.bookings)
  const loaded = useDataStore((s) => s.bookingsLoaded)
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  useEffect(() => { void fetchBookings() }, [fetchBookings])
  const [n, setN] = useBackState('nvocc-reports.months', 6)
  const months = useMemo(() => lastMonths(n), [n])
  const [money, setMoney] = useState<{ rows: { month: string; currency: string | null; line: string; amount: number | null }[]; missing: boolean; error: string | null } | null>(null)
  useEffect(() => {
    let live = true
    setMoney(null)
    void Promise.all(months.map((m) => klRpc('kl_home_money', { p_month: `${m}-01` }).then((r) => ({ m, r })))).then((all) => {
      if (!live) return
      const missing = all.some((x) => x.r.missing)
      const error = all.find((x) => x.r.error)?.r.error ?? null
      const rows = all.flatMap(({ m, r }) => ((r.data ?? []) as MoneyRow[]).filter((x) => x.section === 'month').map((x) => ({ month: m, currency: x.currency, line: x.line, amount: x.amount == null ? null : Number(x.amount) })))
      setMoney({ rows, missing, error })
    })
    return () => { live = false }
  }, [months])
  const boxes = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of bookings) {
      if (b.module !== 'nvocc' || b.demo || b.isTest || b.cancelled || b.voided) continue
      const k = monthKey(b.etd)
      if (!k) continue
      m.set(k, (m.get(k) ?? 0) + (boxTotal(boxLinesOf(b)) || Number(b.containerQty) || 0))
    }
    return m
  }, [bookings])
  const rows: EarnRow[] = useMemo(() => (money ? earningsPerBox(money.rows, boxes) : []), [money, boxes])
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text'
  return (
    <Card>
      <CardHeader title="Earnings per box per month" tag={<AdminOnlyTag />} action={<CsvButton filename="nvocc-earnings-per-box" label="CSV"
        rows={rows.map((r) => ({ Month: r.label, Boxes: r.boxes, Currency: r.currency, Sell: r.sell, 'Sell per box': r.sellPerBox ?? '', Profit: r.profit, 'Profit per box': r.profitPerBox ?? '' }))} />} />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <select aria-label="Months" value={n} onChange={(e) => setN(Number(e.target.value))} className={sel}>
          <option value={6}>Last 6 months</option><option value={12}>Last 12 months</option>
        </select>
        <span className="text-fs-caption text-text-muted">{one ? 'NVOCC bookings by the month they sail, in rupees before GST. Only bookings with nothing missing, and their containers, are counted' : <>NVOCC bookings by the month they sail · boxes on those bookings · each currency on its own, not converted · profit as on Money this month (after rebate and agency commission; D&amp;D, M&amp;R and lease income not included)</>}</span>
      </div>
      {!money || !loaded ? <p className="px-5 pb-5 text-fs-body text-text-muted">Reading…</p>
        : money.missing ? <div className="px-5 pb-5"><NotSwitchedOn what="Earnings per box" file="1012" /></div>
          : money.error ? <p className="px-5 pb-5 text-fs-body text-danger">{money.error}</p>
            : <Table head={['Month', 'Boxes', 'Currency', 'Sell', 'Sell per box', 'Profit', 'Profit per box']}
              rows={rows.map((r) => [r.label, r.boxes, r.currency, fmtMoney(r.currency, r.sell), r.sellPerBox == null ? '—' : fmtMoney(r.currency, r.sellPerBox), fmtMoney(r.currency, r.profit), r.profitPerBox == null ? '—' : fmtMoney(r.currency, r.profitPerBox)])}
              right={[1, 3, 4, 5, 6]} />}
    </Card>
  )
}

/**
 * Change 7 (19 Dec): NVOCC roll-overs by agent, line, port or reason, with days added (new ETA at POD less the old one).
 * Counts and days only, no money. Each row lists Customer and Line/Agent roll-overs apart, so the agents and lines that roll
 * most stand out.
 */
function Rollovers() {
  const [load, setLoad] = useState<Awaited<ReturnType<typeof loadAllRollovers>> | null>(null)
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [by, setBy] = useBackState<'agent' | 'line' | 'port' | 'reason'>('nvocc-reports.roll', 'agent')
  const [group, setGroup] = useBackState<'' | 'Customer' | 'Line/Agent'>('nvocc-reports.group', '')
  useEffect(() => {
    let live = true
    void loadAllRollovers().then((l) => { if (live) setLoad(l) })
    // agents are read from the Agents master, with the parties list as a fallback for older bookings
    void Promise.all([
      Promise.resolve(supabase.from('agents').select('id, name')).then((r) => (r.data ?? []) as { id: string; name: string }[], () => []),
      readAll((from, to) => supabase.from('parties').select('id, display_name, legal_name').order('id').range(from, to)).then((r) => (r.data ?? []) as { id: string; display_name: string | null; legal_name: string | null }[], () => []),
    ]).then(([a, p]) => {
      if (!live) return
      const m = new Map<string, string>()
      for (const x of p) m.set(x.id, x.display_name || x.legal_name || '')
      for (const x of a) m.set(x.id, x.name)
      setNames(m)
    })
    return () => { live = false }
  }, [])
  const [older, setOlder] = useState(0) // rolls written down before roll-overs had their own form: dates only, no line, port or due to
  useEffect(() => { let live = true; void Promise.resolve(supabase.from('booking_rolls').select('id', { count: 'exact', head: true })).then((r) => { if (live) setOlder(r.count ?? 0) }, () => undefined); return () => { live = false } }, [])
  const rows = useMemo<Rollover[]>(() => (load?.rows ?? []).filter((r) => !group || r.reasonGroup === group), [load, group])
  const key = useMemo(() => ({
    agent: (r: Rollover) => (r.agentId ? names.get(r.agentId) ?? '' : ''),
    line: (r: Rollover) => r.shippingLine ?? '',
    port: (r: Rollover) => (r.atKind === 'POL' ? `${r.atPort || 'POL'} (POL)` : `${r.atPort || 'Transhipment'} (transhipment)`),
    reason: (r: Rollover) => `${r.reasonGroup === 'Customer' ? 'Customer' : 'Line or agent'}: ${r.reason}`,
  })[by], [by, names])
  const grouped = useMemo(() => rollupBy(rows, key), [rows, key])
  const title = { agent: 'Agent', line: 'Line', port: 'Port', reason: 'Reason' }[by]
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text'
  const csv = rows.map((r) => ({
    Booking: load?.refs.get(r.id) ?? '', 'Rolled on': r.rolledOn, Where: r.atKind === 'POL' ? 'POL' : 'Transhipment', Port: r.atPort ?? '',
    'Vessel change': vesselChange(r), 'Old ETA POD': r.oldEta ?? '', 'New ETA POD': r.newEta ?? '', 'Days added': r.daysAdded ?? '',
    'Due to': r.reasonGroup, Reason: r.reason, Comment: r.comment ?? '', Agent: r.agentId ? names.get(r.agentId) ?? '' : '', Line: r.shippingLine ?? '',
  }))
  return (
    <Card>
      <CardHeader title={`NVOCC roll-overs by ${title.toLowerCase()}`} action={<CsvButton filename={`nvocc-rollovers-by-${by}`} rows={csv} label="CSV" />} />
      <div className="flex flex-wrap gap-2 px-5 pb-3">
        <select aria-label="Group by" value={by} onChange={(e) => setBy(e.target.value as typeof by)} className={sel}>
          <option value="agent">By agent</option><option value="line">By line</option><option value="port">By port</option><option value="reason">By reason</option>
        </select>
        <select aria-label="Due to" value={group} onChange={(e) => setGroup(e.target.value as typeof group)} className={sel}>
          <option value="">Customer and line or agent</option><option value="Line/Agent">Line or agent only</option><option value="Customer">Customer only</option>
        </select>
        <span className="self-center text-fs-caption text-text-muted">Days added is the new ETA at POD less the old one.</span>
      </div>
      {!load ? <p className="px-5 pb-5 text-fs-body text-text-muted">Reading…</p>
        : load.missing ? <div className="px-5 pb-5"><NotSwitchedOn what="Roll-overs" file="1710_kl_rollovers.sql" /></div>
        : load.error ? <p className="px-5 pb-5 text-fs-body text-danger">{load.error}</p>
        : <Table head={[title, 'Roll-overs', 'Customer', 'Line or agent', 'Days added', 'Average days']}
            rows={grouped.map((g) => [g.name, g.count, g.customer, g.lineAgent, g.days, g.avgDays ?? ''])} right={[1, 2, 3, 4, 5]} />}
      {older > 0 && <p className="border-t border-border px-5 py-3 text-fs-caption text-text-muted">Not in these figures: {older} older {older === 1 ? 'roll' : 'rolls'} saved as "Rolled cargo" (dates only). They stand on the booking's Roll-overs card.</p>}
    </Card>
  )
}
