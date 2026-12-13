import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { todayIso } from '../../ops/format'
import {
  byMonth, fmtNum, nBookings, fyLabel, fyMonths, fyRange, groupRows, monthLabel, monthShort, sortBy, totalsOf,
  type FieldKey, type HandlingStatus, type OpsRow,
} from './opsReportData'
import { Bars, EXPORT_COLOR, IMPORT_COLOR, Panel, RankBars, Tile, TopCards, Trend, VIZ } from './Charts'
import { ReportTable, type Col } from './ReportTable'

/**
 * The ready-made operations reports. Every one counts bookings, containers and TEU only: no buy, sell, profit, rebate or invoice
 * amount appears anywhere here (those reports belong to the Finance section).
 */

export interface Scope { fy: number; direction: '' | 'Import' | 'Export'; customer: string }

const inFy = (r: OpsRow, fy: number) => { const { from, to } = fyRange(fy); return r.date >= from && r.date <= to }
/** Rows of the chosen financial year, direction and customer (by booking date). */
export const scoped = (rows: OpsRow[], s: Scope) => rows.filter((r) => inFy(r, s.fy) && (!s.direction || r.direction === s.direction) && (!s.customer || r.customer === s.customer))
const scopeLine = (s: Scope) => [fyLabel(s.fy), s.direction ? `${s.direction} only` : 'Import and export', s.customer ? `Customer: ${s.customer}` : 'All customers'].join(' · ')
const unsizedNote = (n: number) => (n ? ` ${fmtNum(n)} containers have no size on the booking or its container lines, so they count as containers but not as TEU.` : '')
const TEU_NOTE = 'By booking date (the booking request date, else the day the booking was made). Test and deleted bookings are left out; cancelled bookings are counted. 1 TEU is a 20 ft container; 40 ft and 45 ft are 2.'

/* ── Owner view: the volume side of the owner dashboard ─────────── */
export function OwnerView({ rows, scope, onCustomer, onLanes }: { rows: OpsRow[]; scope: Scope; onCustomer: (c: string) => void; onLanes?: () => void }) {
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const prevRows = useMemo(() => scoped(rows, { ...scope, fy: scope.fy - 1 }), [rows, scope])
  const t = totalsOf(fyRows)
  const months = fyMonths(scope.fy)
  const thisMonth = todayIso().slice(0, 7)
  const series = byMonth(fyRows, months).map((m) => ({ label: m.label, Import: m.importTeu, Export: m.exportTeu }))
  // same months last year, to compare like with like
  const prevSame = prevRows.filter((r) => r.date.slice(5, 7) && months.some((m) => m.slice(5) === r.date.slice(5, 7) && Number(m.slice(0, 4)) - 1 === Number(r.date.slice(0, 4))))
  const pt = totalsOf(prevSame)
  const change = (a: number, b: number) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}% on the same months last year` : 'no bookings in the same months last year')
  const mtd = totalsOf(fyRows.filter((r) => r.month === thisMonth))
  const customers = sortBy(groupRows(fyRows, ['customer']), (g) => g.teu, true).slice(0, 5).map((g) => ({ label: g.label, teu: g.teu, bookings: g.bookings, importTeu: g.importTeu, exportTeu: g.exportTeu }))
  const lanes = sortBy(groupRows(fyRows, ['lane']), (g) => g.teu, true).map((g) => ({ label: g.label, value: g.teu, sub: `${nBookings(g.bookings)}` }))
  const handling = (['Active', 'On hold', 'Closed', 'Cancelled'] as HandlingStatus[]).map((h) => ({ h, n: fyRows.filter((r) => r.handling === h).length }))
  // 177: open now spans years, but follows the Import/Export and customer choice like every other figure on the page
  const active = rows.filter((r) => (r.handling === 'Active' || r.handling === 'On hold') && (!scope.direction || r.direction === scope.direction) && (!scope.customer || r.customer === scope.customer))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label={`TEU ${fyLabel(scope.fy)}`} value={t.teu} color={VIZ[6]} sub={change(t.teu, pt.teu)} />
        <Tile label="Bookings" value={t.bookings} color={VIZ[0]} sub={change(t.bookings, pt.bookings)} />
        <Tile label="Import TEU" value={t.importTeu} color={IMPORT_COLOR} sub={`${fmtNum(t.imports)} import bookings`} />
        <Tile label="Export TEU" value={t.exportTeu} color={EXPORT_COLOR} sub={`${fmtNum(t.exports)} export bookings`} />
        <Tile label="This month so far" value={`${fmtNum(mtd.teu)} TEU`} color={VIZ[3]} sub={`${nBookings(mtd.bookings)} · ${fmtNum(active.length)} open jobs now`} />
      </div>
      <Panel title="Top customers by TEU">
        <TopCards items={customers} onPick={onCustomer} />
        {customers.length === 0 && <p className="py-6 text-center text-[12px] text-text-muted">No bookings in this choice.</p>}
      </Panel>
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Panel title="TEU month by month" note={TEU_NOTE + unsizedNote(t.unsized)}>
          <Trend data={series} x="label" series={[{ key: 'Import', label: 'Import', color: IMPORT_COLOR }, { key: 'Export', label: 'Export', color: EXPORT_COLOR }]} />
        </Panel>
        <Panel title="Top lanes by TEU"><RankBars items={lanes} color={VIZ[2]} limit={8} onPick={onLanes ? () => onLanes() : undefined} /></Panel>
      </div>
      <Panel title="Where the bookings stand">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {handling.map((h, i) => <Tile key={h.h} label={h.h} value={h.n} color={[VIZ[0], VIZ[3], VIZ[5], VIZ[7]][i]} sub={`of ${nBookings(t.bookings)} this year`} />)}
        </div>
      </Panel>
    </div>
  )
}

/* ── Volume per month (with the Import TEU fix) ─────────────────── */
export function VolumeReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const months = byMonth(fyRows, fyMonths(scope.fy))
  const t = totalsOf(fyRows)
  const data = months.map((m) => ({ label: m.label, Import: m.importTeu, Export: m.exportTeu }))
  const tableRows = months.map((m) => ({ month: monthLabel(m.month) + (m.mtd ? ' (to date)' : ''), impN: m.imports, impTeu: m.importTeu, expN: m.exports, expTeu: m.exportTeu, containers: m.containers, teu: m.teu }))
  const cols: Col[] = [
    { key: 'month', label: 'Month' }, { key: 'impN', label: 'Import bookings', num: true }, { key: 'impTeu', label: 'Import TEU', num: true },
    { key: 'expN', label: 'Export bookings', num: true }, { key: 'expTeu', label: 'Export TEU', num: true }, { key: 'containers', label: 'Containers', num: true }, { key: 'teu', label: 'TEU', num: true },
  ]
  return (
    <div className="space-y-4">
      <Panel title={`TEU per month, ${fyLabel(scope.fy)}`} note={TEU_NOTE + unsizedNote(t.unsized)}>
        <Bars data={data} x="label" series={[{ key: 'Import', label: 'Import TEU', color: IMPORT_COLOR }, { key: 'Export', label: 'Export TEU', color: EXPORT_COLOR }]} />
      </Panel>
      <ReportTable title={`Volume ${fyLabel(scope.fy)}`} subtitle={[scopeLine(scope)]} cols={cols} rows={tableRows} sort={{ col: 'month', desc: false }}
        total={{ month: 'Total', impN: t.imports, impTeu: t.importTeu, expN: t.exports, expTeu: t.exportTeu, containers: t.containers, teu: t.teu }} />
    </div>
  )
}

/* ── One table per field: lanes, customers, agents ──────────────── */
export function ByFieldReport({ rows, scope, field, title, color, onCustomer }: { rows: OpsRow[]; scope: Scope; field: FieldKey; title: string; color: string; onCustomer?: (c: string) => void }) {
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const groups = sortBy(groupRows(fyRows, [field]), (g) => g.teu, true)
  const t = totalsOf(fyRows)
  const top = groups.map((g) => ({ label: g.label, value: g.teu, sub: `${nBookings(g.bookings)}` }))
  const tableRows = groups.map((g) => ({ name: g.label, bookings: g.bookings, impN: g.imports, expN: g.exports, containers: g.containers, impTeu: g.importTeu, expTeu: g.exportTeu, teu: g.teu, share: t.teu ? Math.round((g.teu / t.teu) * 1000) / 10 : 0 }))
  const cols: Col[] = [
    { key: 'name', label: title }, { key: 'bookings', label: 'Bookings', num: true }, { key: 'impN', label: 'Import bookings', num: true }, { key: 'expN', label: 'Export bookings', num: true },
    { key: 'containers', label: 'Containers', num: true }, { key: 'impTeu', label: 'Import TEU', num: true }, { key: 'expTeu', label: 'Export TEU', num: true }, { key: 'teu', label: 'TEU', num: true },
    { key: 'share', label: 'Share of TEU %', num: true, render: (r) => `${r.share}%` },
  ]
  const cards = groups.slice(0, 5).map((g) => ({ label: g.label, teu: g.teu, bookings: g.bookings, importTeu: g.importTeu, exportTeu: g.exportTeu }))
  return (
    <div className="space-y-4">
      {field === 'customer' && <TopCards items={cards} onPick={onCustomer} />}
      <Panel title={`Top 10 ${title.toLowerCase()}s by TEU`} note={TEU_NOTE + unsizedNote(t.unsized)}>
        <RankBars items={top} color={color} onPick={field === 'customer' ? onCustomer : undefined} />
      </Panel>
      <ReportTable title={`${title}s ${fyLabel(scope.fy)}`} subtitle={[scopeLine(scope)]} cols={cols} rows={tableRows} sort={{ col: 'teu', desc: true }}
        total={{ name: 'Total', bookings: t.bookings, impN: t.imports, expN: t.exports, containers: t.containers, impTeu: t.importTeu, expTeu: t.exportTeu, teu: t.teu, share: '100%' }} />
    </div>
  )
}

/* ── Month on month by customer ─────────────────────────────────── */
export function MonthOnMonthReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const [measure, setMeasure] = useState<'teu' | 'bookings' | 'containers'>('teu')
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const months = fyMonths(scope.fy)
  const customers = sortBy(groupRows(fyRows, ['customer']), (g) => g[measure], true)
  const cell = new Map<string, number>()
  for (const r of fyRows) { const k = `${r.customer || '—'}|${r.month}`; cell.set(k, (cell.get(k) ?? 0) + (measure === 'bookings' ? 1 : measure === 'containers' ? r.containers : r.teu)) }
  const tableRows = customers.map((c) => ({ name: c.label, ...Object.fromEntries(months.map((m) => [m, cell.get(`${c.label}|${m}`) ?? 0])), total: c[measure] }))
  const cols: Col[] = [{ key: 'name', label: 'Customer' }, ...months.map((m) => ({ key: m, label: monthShort(m), num: true })), { key: 'total', label: 'Year', num: true }]
  const top5 = customers.slice(0, 5)
  const trend = months.map((m) => ({ label: monthShort(m), ...Object.fromEntries(top5.map((c, i) => [`c${i}`, cell.get(`${c.label}|${m}`) ?? 0])) }))
  const total = { name: 'Total', ...Object.fromEntries(months.map((m) => [m, customers.reduce((a, c) => a + (cell.get(`${c.label}|${m}`) ?? 0), 0)])), total: customers.reduce((a, c) => a + c[measure], 0) }
  const label = measure === 'teu' ? 'TEU' : measure === 'bookings' ? 'Bookings' : 'Containers'
  const pick = (
    <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]">
      {(['teu', 'bookings', 'containers'] as const).map((m) => <button key={m} type="button" onClick={() => setMeasure(m)} className={`rounded px-2 py-0.5 ${measure === m ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>{m === 'teu' ? 'TEU' : m === 'bookings' ? 'Bookings' : 'Containers'}</button>)}
    </span>
  )
  return (
    <div className="space-y-4">
      <Panel title={`Top 5 customers, ${label} month by month`} right={pick} note="Each line is one customer, in the same colour as its place in the top 5.">
        <Trend data={trend} x="label" series={top5.map((c, i) => ({ key: `c${i}`, label: c.label, color: VIZ[i] }))} height={260} />
      </Panel>
      <ReportTable key={measure} title={`${label} by customer and month ${fyLabel(scope.fy)}`} subtitle={[scopeLine(scope)]} cols={cols} rows={tableRows} total={total} sort={{ col: 'total', desc: true }} />
    </div>
  )
}

/* ── Arrivals and sailings (DSR style) ───────────────────────────── */
export function ArrivalsReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const today = todayIso()
  const add = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  const [kind, setKind] = useState<'arrivals' | 'sailings'>('arrivals')
  const [from, setFrom] = useState(add(today, -7))
  const [to, setTo] = useState(add(today, 21))
  const [hideClosed, setHideClosed] = useState(true)
  const dateOfRow = (r: OpsRow) => (kind === 'arrivals' ? r.eta : r.etd)
  const list = rows.filter((r) => {
    const d = dateOfRow(r)
    if (!d || d < from || d > to) return false
    if (scope.customer && r.customer !== scope.customer) return false
    if (scope.direction && r.direction !== scope.direction) return false
    if (hideClosed && (r.handling === 'Closed' || r.handling === 'Cancelled')) return false
    return true
  })
  const t = totalsOf(list)
  const perDay = new Map<string, { label: string; Import: number; Export: number }>()
  for (const r of sortBy(list, dateOfRow, false)) {
    const d = dateOfRow(r)
    const e = perDay.get(d) ?? { label: d.slice(8, 10) + ' ' + monthShort(d.slice(0, 7)).slice(0, 3), Import: 0, Export: 0 }
    if (r.direction === 'Import') e.Import += r.containers; else e.Export += r.containers
    perDay.set(d, e)
  }
  const tableRows = list.map((r) => ({
    ref: r.ref, dir: r.direction, customer: r.customer, consignee: r.consignee, pol: r.pol, pod: r.pod, fpod: r.fpod, vessel: r.vessel, line: r.line,
    etd: r.etd, eta: r.eta, arrived: r.arrived, cfs: r.cfs, cha: r.cha, igm: r.igmNo, bl: r.hblNo, containers: r.containers, teu: r.teu, step: r.lastStep || r.lifecycle,
  }))
  const cols: Col[] = [
    { key: 'ref', label: 'Booking' }, { key: 'dir', label: 'I/E' }, { key: 'customer', label: 'Customer' }, { key: 'consignee', label: 'Consignee' }, { key: 'pol', label: 'POL' }, { key: 'pod', label: 'POD' },
    { key: 'fpod', label: 'FPOD' }, { key: 'vessel', label: 'Vessel / voyage' }, { key: 'line', label: 'Line' }, { key: 'etd', label: 'ETD' }, { key: 'eta', label: 'ETA' }, { key: 'arrived', label: 'Arrived' },
    { key: 'cfs', label: 'CFS' }, { key: 'cha', label: 'CHA' }, { key: 'igm', label: 'IGM' }, { key: 'bl', label: 'HBL' }, { key: 'containers', label: 'Containers', num: true }, { key: 'teu', label: 'TEU', num: true }, { key: 'step', label: 'Last step' },
  ]
  const inp = 'rounded-input border border-border bg-surface px-2 py-1 text-[12px] text-text'
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]">
          {(['arrivals', 'sailings'] as const).map((k) => <button key={k} type="button" onClick={() => setKind(k)} className={`rounded px-3 py-1 ${kind === k ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>{k === 'arrivals' ? 'Arrivals (by ETA)' : 'Sailings (by ETD)'}</button>)}
        </span>
        <label className="text-[11px] text-text-muted">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`mt-1 block ${inp}`} /></label>
        <label className="text-[11px] text-text-muted">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`mt-1 block ${inp}`} /></label>
        <label className="inline-flex items-center gap-1 pb-1 text-[12px] text-text-2"><input type="checkbox" className="accent-[var(--accent)]" checked={hideClosed} onChange={(e) => setHideClosed(e.target.checked)} />Hide closed and cancelled</label>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label={kind === 'arrivals' ? 'Arriving bookings' : 'Sailing bookings'} value={t.bookings} color={VIZ[0]} />
        <Tile label="Containers" value={t.containers} color={VIZ[2]} />
        <Tile label="TEU" value={t.teu} color={VIZ[6]} />
        <Tile label={kind === 'arrivals' ? 'Already arrived' : 'On board'} value={kind === 'arrivals' ? list.filter((r) => r.arrived).length : list.filter((r) => r.dsrOnBoard).length} color={VIZ[5]} />
      </div>
      <Panel title={`Containers per day by ${kind === 'arrivals' ? 'ETA' : 'ETD'}`}>
        <Bars data={[...perDay.values()]} x="label" stacked height={220} series={[{ key: 'Import', label: 'Import', color: IMPORT_COLOR }, { key: 'Export', label: 'Export', color: EXPORT_COLOR }]} />
      </Panel>
      <ReportTable key={kind} title={kind === 'arrivals' ? 'Arrivals' : 'Sailings'} subtitle={[`${kind === 'arrivals' ? 'ETA' : 'ETD'} ${from} to ${to}`, scope.customer ? `Customer: ${scope.customer}` : 'All customers']}
        cols={cols} rows={tableRows} sort={{ col: kind === 'arrivals' ? 'eta' : 'etd', desc: false }} total={{ ref: 'Total', containers: t.containers, teu: t.teu }}
        empty={`No ${kind} between these dates.`} />
    </div>
  )
}

/* ── Handling and lifecycle status ──────────────────────────────── */
export function StatusReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const [onlyOpen, setOnlyOpen] = useState(true)
  const base = rows.filter((r) => (!scope.customer || r.customer === scope.customer) && (!scope.direction || r.direction === scope.direction))
  const list = onlyOpen ? base.filter((r) => r.handling === 'Active' || r.handling === 'On hold') : scoped(rows, scope)
  const handling = (['Active', 'On hold', 'Closed', 'Cancelled'] as HandlingStatus[]).map((h) => ({ h, n: list.filter((r) => r.handling === h).length }))
  const stages = sortBy(groupRows(list, ['lifecycle']), (g) => g.bookings, true)
  const stageData = stages.map((g) => ({ label: g.label, Import: g.imports, Export: g.exports }))
  const tableRows = list.map((r) => ({
    ref: r.ref, dir: r.direction, customer: r.customer, lane: r.lane, handling: r.handling, status: r.status, stage: r.lifecycle,
    progress: r.lcTotal ? Math.round((r.lcDone / r.lcTotal) * 100) : 0, last: r.lastStep, eta: r.eta, containers: r.containers, teu: r.teu,
  }))
  const cols: Col[] = [
    { key: 'ref', label: 'Booking' }, { key: 'dir', label: 'I/E' }, { key: 'customer', label: 'Customer' }, { key: 'lane', label: 'Lane' }, { key: 'handling', label: 'Handling' },
    { key: 'status', label: 'Status' }, { key: 'stage', label: 'Lifecycle stage' },
    { key: 'progress', label: 'Steps done %', num: true, render: (r) => (
      <span className="inline-flex items-center gap-2"><span className="h-1.5 w-16 rounded bg-surface-head"><span className="block h-1.5 rounded" style={{ width: `${r.progress}%`, background: 'var(--viz-3)' }} /></span>{r.progress}%</span>
    ) },
    { key: 'last', label: 'Last step done' }, { key: 'eta', label: 'ETA' }, { key: 'containers', label: 'Containers', num: true }, { key: 'teu', label: 'TEU', num: true },
  ]
  return (
    <div className="space-y-4">
      <label className="inline-flex items-center gap-1 text-[12px] text-text-2"><input type="checkbox" className="accent-[var(--accent)]" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />Open jobs only (all dates). Untick to see the whole of {fyLabel(scope.fy)}.</label>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {handling.map((h, i) => <Tile key={h.h} label={h.h} value={h.n} color={[VIZ[0], VIZ[3], VIZ[5], VIZ[7]][i]} />)}
      </div>
      <Panel title="Bookings by lifecycle stage">
        <Bars data={stageData} x="label" stacked height={240} series={[{ key: 'Import', label: 'Import', color: IMPORT_COLOR }, { key: 'Export', label: 'Export', color: EXPORT_COLOR }]} />
      </Panel>
      <ReportTable key={String(onlyOpen)} title="Handling and lifecycle status" subtitle={[onlyOpen ? 'Open jobs (active and on hold), all dates' : scopeLine(scope)]} cols={cols} rows={tableRows} sort={{ col: 'eta', desc: false }}
        total={{ ref: 'Total', containers: totalsOf(list).containers, teu: totalsOf(list).teu }} />
    </div>
  )
}

/* ── Team: lifecycle steps ticked per person (Admin) ────────────── */
export function TeamReport({ scope }: { scope: Scope }) {
  const [team, setTeam] = useState<{ name: string; n: number; month: Map<string, number> }[] | null>(null)
  const [err, setErr] = useState('')
  const tenant = useAuthStore((st) => st.activeCompanyId)
  const { from, to } = fyRange(scope.fy)
  useEffect(() => {
    let live = true
    setTeam(null); setErr('')
    void (async () => {
      const out: { ticked_by_name: string | null; done_on: string | null }[] = []
      for (let p = 0; p < 200; p++) {
        const { data, error } = await supabase.from('ff_lifecycle_ticks').select('ticked_by_name, done_on').eq('tenant_id', tenant ?? '').is('unticked_at', null).gte('done_on', from).lte('done_on', to).order('id').range(p * 1000, p * 1000 + 999)
        if (error) { if (live) setErr('The team figures could not be read.'); return }
        out.push(...((data ?? []) as typeof out))
        if ((data ?? []).length < 1000) break
      }
      const m = new Map<string, { name: string; n: number; month: Map<string, number> }>()
      for (const r of out) {
        const name = (r.ticked_by_name ?? '').trim() || 'Unknown'
        const e = m.get(name) ?? { name, n: 0, month: new Map() }
        e.n++; const mo = (r.done_on ?? '').slice(0, 7); e.month.set(mo, (e.month.get(mo) ?? 0) + 1)
        m.set(name, e)
      }
      if (live) setTeam([...m.values()].sort((a, b) => b.n - a.n))
    })()
    return () => { live = false }
  }, [from, to, tenant])
  const months = fyMonths(scope.fy)
  if (err) return <p className="text-[12px] text-danger">{err}</p>
  if (!team) return <p className="py-8 text-center text-[12px] text-text-muted">Reading the lifecycle steps…</p>
  const cols: Col[] = [{ key: 'name', label: 'Person' }, ...months.map((m) => ({ key: m, label: monthShort(m), num: true })), { key: 'n', label: 'Year', num: true }]
  const tableRows = team.map((t) => ({ name: t.name, ...Object.fromEntries(months.map((m) => [m, t.month.get(m) ?? 0])), n: t.n }))
  return (
    <div className="space-y-4">
      <Panel title={`Lifecycle steps ticked per person, ${fyLabel(scope.fy)}`}>
        <RankBars items={team.map((t) => ({ label: t.name, value: t.n }))} unit="steps" color={VIZ[6]} limit={12} />
      </Panel>
      <ReportTable title={`Team steps ${fyLabel(scope.fy)}`} cols={cols} rows={tableRows} sort={{ col: 'n', desc: true }}
        total={{ name: 'Total', ...Object.fromEntries(months.map((m) => [m, team.reduce((a, t) => a + (t.month.get(m) ?? 0), 0)])), n: team.reduce((a, t) => a + t.n, 0) }} />
    </div>
  )
}
