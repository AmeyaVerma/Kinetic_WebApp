import { useEffect, useMemo, useState } from 'react'
import { Card, CardHeader } from '../../../components/ui/Card'
import { CsvButton } from '../../../components/ui/CsvButton'
import { AdminOnlyTag, useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { useAccess } from '../../../lib/access'
import { useKlMoney } from '../../../lib/klMoney'
import { displayContainerNo } from '../../../lib/klDomain'
import { useDataStore } from '../../../store/useDataStore'
import { NotSwitchedOn } from '../KlState'
import { klRpc } from '../klRelease'
import { loadDndBoard, type DndRow } from '../klDnd'
import { STEP_COUNT_LABEL, stepCounts, fmtMoney, fleetByPort, type HomeStep, type FleetPortRow, type MoneyRow } from '../klHome'
import { lastMoveGroup, loadFleet } from '../klFleet'
import { boxLinesOf, boxTotal } from '../../../components/nvocc/nvoccRules'
import { volumeBy, stageCounts, stageWord, type VolInput } from './klReports'

/**
 * P11: NVOCC reports for Kinetic, inside the Reports page (RKS reports stay as they are). Operations for everyone who can open
 * Reports: volumes, booking steps, fleet by port, free days (days only, amounts with the amounts tick), M&R stages (counts).
 * The month's money is Admin only (kl_home_money refuses anyone else in the database). Every CSV goes through downloadCsv,
 * which logs the export and drops money columns the person may not export.
 */
type Sub = 'volume' | 'steps' | 'fleet' | 'dnd' | 'mnr' | 'money'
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
    ...(fleetOk ? [{ key: 'fleet' as Sub, label: 'Fleet by port' }] : []),
    ...(dndOk ? [{ key: 'dnd' as Sub, label: 'Free days' }] : []),
    { key: 'mnr', label: 'M&R stages' },
    ...(admin ? [{ key: 'money' as Sub, label: 'Money this month', admin: true }] : []),
  ]
  const [sub, setSub] = useState<Sub>('volume')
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
      {shown === 'fleet' && <Fleet />}
      {shown === 'dnd' && <FreeDays seesAmounts={seesAmounts} />}
      {shown === 'mnr' && <Mnr />}
      {shown === 'money' && admin && <Money />}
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
  const [by, setBy] = useState<'month' | 'lane' | 'customer' | 'agent'>('month')
  const [dir, setDir] = useState<'' | 'Export' | 'Import'>('')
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
    'Days used': r.daysUsed, 'Free days': r.freeDays, 'Days over': r.over, ...(seesAmounts ? { 'Not billed': r.unbilled ?? '', Currency: r.currency ?? '' } : {}),
  }))
  return (
    <Card>
      <CardHeader title="Boxes on the free-days clock" action={<CsvButton filename="nvocc-free-days" rows={csv} label="CSV" />} />
      <p className="-mt-2 px-5 pb-2 text-fs-caption text-text-muted">{seesAmounts ? 'Days and the amount not billed yet' : 'Days only · amounts are shown to Admin and Accounts'}</p>
      <State load={load} what="Free days" file="1005" />
      {load && !load.missing && !load.error && (
        <Table head={['Container', 'Booking', 'Customer', 'Days used', 'Free', 'Over', ...(seesAmounts ? ['Not billed'] : [])]}
          rows={rows.map((r) => [displayContainerNo(r.containerNo), r.bookingRef, r.customer ?? '', r.daysUsed, r.freeDays, r.over, ...(seesAmounts ? [fmtMoney(r.currency, r.unbilled)] : [])])}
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
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const load = useRpc<MoneyRow[]>('kl_home_money', { p_month: `${month}-01` }, (d) => (d as MoneyRow[]).map((x) => ({ ...x, amount: x.amount == null ? null : Number(x.amount) })), [month])
  const rows = load?.rows ?? []
  return (
    <Card>
      <CardHeader title="Money this month" tag={<AdminOnlyTag />} action={<CsvButton filename={`nvocc-money-${month}`} label="CSV"
        rows={rows.map((r) => ({ Section: r.section === 'month' ? 'Bookings sailing' : 'D&D and M&R', Line: r.line, Currency: r.currency ?? '', Amount: r.amount ?? '', Note: r.note ?? '' }))} />} />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <input type="month" aria-label="Month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)}
          className="rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text" />
        <span className="text-fs-caption text-text-muted">Each currency on its own (there is no exchange-rate table)</span>
      </div>
      <State load={load} what="Money this month" file="1012" />
      {load && !load.missing && !load.error && (
        <Table head={['Line', 'Currency', 'Amount', 'Note']} rows={rows.map((r) => [r.line, r.currency ?? '', r.amount == null ? '' : fmtMoney(r.currency, r.amount), r.note ?? ''])} right={[2]} />
      )}
    </Card>
  )
}
