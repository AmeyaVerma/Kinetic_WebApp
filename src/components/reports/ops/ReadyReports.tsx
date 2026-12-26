import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { todayIso } from '../../ops/format'
import {
  FIELD, byMonth, fmtNum, nBookings, fyLabel, fyMonths, fyRange, groupRows, monthLabel, monthShort, sortBy, totalsOf,
  type FieldKey, type HandlingStatus, type OpsRow,
} from './opsReportData'
import { Bars, EXPORT_COLOR, IMPORT_COLOR, Panel, RankBars, Tile, TopCards, Trend, VIZ } from './Charts'
import { ReportTable, type Col } from './ReportTable'
import { useOpenBookings } from './openBookings'
import { PeriodPick } from '../../ops/PeriodPick'
import { useBackState } from '../../../lib/backState'

/**
 * The ready-made operations reports. Every one counts bookings, containers and TEU only: no buy, sell, profit, rebate or invoice
 * amount appears anywhere here (those reports belong to the Finance section).
 */

/** Final decisions (Reports): Agent, Line, POL, POD and a month range join FY, Import/Export and Customer on every tab. */
export interface Scope {
  fy: number; direction: '' | 'Import' | 'Export'; customer: string
  agent?: string; line?: string; pol?: string; pod?: string
  /** Month range inside the FY, YYYY-MM; blank = the whole year. */
  fromMonth?: string; toMonth?: string
}

const inFy = (r: OpsRow, fy: number) => { const { from, to } = fyRange(fy); return r.date >= from && r.date <= to }
/** Every choice except the year and month range (open jobs and arrivals span years). */
export const matchesScope = (r: OpsRow, s: Scope) => (!s.direction || r.direction === s.direction) && (!s.customer || r.customer === s.customer)
  && (!s.agent || r.agent === s.agent) && (!s.line || r.line === s.line) && (!s.pol || r.pol === s.pol) && (!s.pod || r.pod === s.pod)
const inRange = (r: OpsRow, s: Scope) => (!s.fromMonth || r.month >= s.fromMonth) && (!s.toMonth || r.month <= s.toMonth)
/** Rows of the chosen financial year, month range and filters (by booking date). */
export const scoped = (rows: OpsRow[], s: Scope) => rows.filter((r) => inFy(r, s.fy) && inRange(r, s) && matchesScope(r, s))
/** The FY's months, cut to the month range. */
export const scopeMonths = (s: Scope) => fyMonths(s.fy).filter((m) => (!s.fromMonth || m >= s.fromMonth) && (!s.toMonth || m <= s.toMonth))
/** RKS (Ameya, 21 Dec): month tables start at the first month with a booking, so a year that began on the ERP in November shows no empty April to October. A chosen From month is kept as asked. */
export const dataMonths = (s: Scope, rows: OpsRow[]) => {
  const ms = scopeMonths(s)
  if (s.fromMonth) return ms
  const first = ms.findIndex((m) => rows.some((r) => r.month === m))
  return first > 0 ? ms.slice(first) : ms
}
const scopeLine = (s: Scope) => [
  fyLabel(s.fy) + (s.fromMonth || s.toMonth ? ` (${s.fromMonth ? monthShort(s.fromMonth) : 'start'} to ${s.toMonth ? monthShort(s.toMonth) : 'now'})` : ''),
  s.direction ? `${s.direction} only` : 'Import and export', s.customer ? `Customer: ${s.customer}` : 'All customers',
  ...(s.agent ? [`Agent: ${s.agent}`] : []), ...(s.line ? [`Line: ${s.line}`] : []), ...(s.pol ? [`POL: ${s.pol}`] : []), ...(s.pod ? [`POD: ${s.pod}`] : []),
].join(' · ')
const unsizedNote = (n: number) => (n ? ` ${fmtNum(n)} containers have no size on the booking or its container lines, so they count as containers but not as TEU.` : '')
const TEU_NOTE = 'By booking date (the booking request date, else the day the booking was made). Test and deleted bookings are left out; cancelled bookings are counted. 1 TEU is a 20 ft container; 40 ft and 45 ft are 2.'

/* ── Owner view: the volume side of the owner dashboard ─────────── */
/**
 * Overview (final decisions): the Owner view and Volume tabs in one. Tiles compare with the same months last year once last year
 * has bookings, and with last month until then; each tile opens the bookings it counts. TEU month by month is stacked bars.
 */
export function OwnerView({ rows, scope, onCustomer, onLanes, onSeeAllCustomers, byMonthPick }: {
  rows: OpsRow[]; scope: Scope; onLanes?: () => void
  /** `month` (YYYY-MM) when the customers card shows one month, so the next page opens on the same figures. */
  onCustomer: (c: string, month?: string) => void; onSeeAllCustomers?: (month?: string) => void
  /** RKS (Siddharth, 22 Dec: "an option for monthly and overall wherever tues per customer is overall"): the choice on the customers card. */
  byMonthPick?: boolean
}) {
  const open = useOpenBookings()
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const prevRows = useMemo(() => scoped(rows, { ...scope, fy: scope.fy - 1, fromMonth: shiftYear(scope.fromMonth), toMonth: shiftYear(scope.toMonth) }), [rows, scope])
  const t = totalsOf(fyRows)
  const months = scopeMonths(scope)
  const thisMonth = todayIso().slice(0, 7)
  const lastMonth = monthBefore(thisMonth)
  const series = byMonth(fyRows, months).map((m) => ({ label: m.label, Import: m.importTeu, Export: m.exportTeu }))
  // same months last year, to compare like with like
  const prevSame = prevRows.filter((r) => months.some((m) => m.slice(5) === r.month.slice(5) && Number(m.slice(0, 4)) - 1 === Number(r.month.slice(0, 4))))
  const pt = totalsOf(prevSame)
  // until last year has bookings, compare this month so far with last month (rows outside the chosen year still follow the filters)
  const byLastYear = pt.bookings > 0
  const monthRows = (m: string) => rows.filter((r) => r.month === m && matchesScope(r, scope))
  const nowM = totalsOf(monthRows(thisMonth)), prevM = totalsOf(monthRows(lastMonth))
  const pct = (a: number, b: number) => `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%`
  const change = (key: 'teu' | 'bookings' | 'importTeu' | 'exportTeu') => byLastYear
    ? (pt[key] ? `${pct(t[key], pt[key])} on the same months last year` : 'none in the same months last year')
    : prevM[key] ? `This month ${fmtNum(nowM[key])}, ${pct(nowM[key], prevM[key])} on last month` : `This month ${fmtNum(nowM[key])}, none last month`
  const mtdRows = fyRows.filter((r) => r.month === thisMonth)
  const mtd = totalsOf(mtdRows)
  // the customers card alone can show one month of the year and filters chosen above; everything else on the page stays as it is
  const [picked, setPicked] = useBackState('reports.customerMonth', '')
  const custMonths = [...new Set(fyRows.map((r) => r.month))].sort().reverse()
  const custMonth = byMonthPick && custMonths.includes(picked) ? picked : ''
  const custRows = custMonth ? fyRows.filter((r) => r.month === custMonth) : fyRows
  const allCustomers = sortBy(groupRows(custRows, ['customer']), (g) => g.teu, true)
  const customers = allCustomers.slice(0, 5).map((g) => ({ label: g.label, teu: g.teu, bookings: g.bookings, importTeu: g.importTeu, exportTeu: g.exportTeu }))
  const lanes = sortBy(groupRows(fyRows, ['lane']), (g) => g.teu, true).map((g) => ({ label: g.label, value: g.teu, sub: `${nBookings(g.bookings)}` }))
  const handling = (['Active', 'On hold', 'Closed', 'Cancelled'] as HandlingStatus[]).map((h) => ({ h, list: fyRows.filter((r) => r.handling === h) }))
  // 177: open now spans years, but follows the filters like every other figure on the page
  const active = rows.filter((r) => (r.handling === 'Active' || r.handling === 'On hold') && matchesScope(r, scope))
  const imp = fyRows.filter((r) => r.direction === 'Import'), exp = fyRows.filter((r) => r.direction === 'Export')
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label={`TEU ${fyLabel(scope.fy)}`} value={t.teu} color={VIZ[6]} sub={change('teu')} onClick={() => open(fyRows, `TEU ${fyLabel(scope.fy)}`)} />
        <Tile label="Bookings" value={t.bookings} color={VIZ[0]} sub={change('bookings')} onClick={() => open(fyRows, `Bookings ${fyLabel(scope.fy)}`)} />
        <Tile label="Import TEU" value={t.importTeu} color={IMPORT_COLOR} sub={`${fmtNum(t.imports)} import bookings · ${change('importTeu')}`} onClick={() => open(imp, `Import bookings ${fyLabel(scope.fy)}`)} />
        <Tile label="Export TEU" value={t.exportTeu} color={EXPORT_COLOR} sub={`${fmtNum(t.exports)} export bookings · ${change('exportTeu')}`} onClick={() => open(exp, `Export bookings ${fyLabel(scope.fy)}`)} />
        <Tile label="This month so far" value={`${fmtNum(mtd.teu)} TEU`} color={VIZ[3]} sub={`${nBookings(mtd.bookings)} · ${fmtNum(active.length)} open jobs now`} onClick={() => open(mtdRows, 'Bookings this month')} />
      </div>
      <Panel title="Top customers by TEU" right={<>
        {byMonthPick && <PeriodPick value={custMonth} months={custMonths} onChange={setPicked} />}
        {onSeeAllCustomers && allCustomers.length > 5 && <button type="button" onClick={() => onSeeAllCustomers(custMonth || undefined)} className="text-[12px] font-medium text-accent hover:underline">See all {fmtNum(allCustomers.length)}</button>}
      </>}>
        <TopCards items={customers} onPick={(c) => onCustomer(c, custMonth || undefined)} totalTeu={custMonth ? totalsOf(custRows).teu : t.teu} />
        {customers.length === 0 && <p className="py-6 text-center text-[12px] text-text-muted">No bookings in this choice.</p>}
      </Panel>
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Panel title="TEU month by month" note={TEU_NOTE + unsizedNote(t.unsized)}>
          <Bars data={series} x="label" stacked series={[{ key: 'Import', label: 'Import', color: IMPORT_COLOR }, { key: 'Export', label: 'Export', color: EXPORT_COLOR }]} />
        </Panel>
        <Panel title="Top lanes by TEU"><RankBars items={lanes} color={VIZ[2]} limit={8} onPick={onLanes ? () => onLanes() : undefined} /></Panel>
      </div>
      <Panel title="Where the bookings stand">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {handling.map((h, i) => <Tile key={h.h} label={h.h} value={h.list.length} color={[VIZ[0], VIZ[3], VIZ[5], VIZ[7]][i]} sub={`of ${nBookings(t.bookings)} this year`} onClick={() => open(h.list, `${h.h} bookings ${fyLabel(scope.fy)}`)} />)}
        </div>
      </Panel>
      <VolumeTable rows={fyRows} scope={scope} />
    </div>
  )
}

const shiftYear = (m?: string) => (m ? `${Number(m.slice(0, 4)) - 1}${m.slice(4)}` : m)
const monthBefore = (m: string) => { const y = Number(m.slice(0, 4)), mm = Number(m.slice(5, 7)); return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}` }

/* ── Volume per month (with the Import TEU fix): now the table at the foot of Overview ─────────────────── */
function VolumeTable({ rows: fyRows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const months = byMonth(fyRows, dataMonths(scope, fyRows))
  const t = totalsOf(fyRows)
  const tableRows = months.map((m) => ({ month: monthLabel(m.month) + (m.mtd ? ' (to date)' : ''), monthKey: m.month, impN: m.imports, impTeu: m.importTeu, expN: m.exports, expTeu: m.exportTeu, containers: m.containers, teu: m.teu }))
  const cols: Col[] = [
    { key: 'month', label: 'Month', sortKey: 'monthKey' }, { key: 'impN', label: 'Import bookings', num: true }, { key: 'impTeu', label: 'Import TEU', num: true },
    { key: 'expN', label: 'Export bookings', num: true }, { key: 'expTeu', label: 'Export TEU', num: true }, { key: 'containers', label: 'Containers', num: true }, { key: 'teu', label: 'TEU', num: true },
  ]
  return <ReportTable title={`Volume ${fyLabel(scope.fy)}`} subtitle={[scopeLine(scope)]} cols={cols} rows={tableRows} sort={{ col: 'month', desc: false }}
    total={{ month: 'Total', impN: t.imports, impTeu: t.importTeu, expN: t.exports, expTeu: t.exportTeu, containers: t.containers, teu: t.teu }} />
}

export function VolumeReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const months = byMonth(fyRows, dataMonths(scope, fyRows))
  const t = totalsOf(fyRows)
  const data = months.map((m) => ({ label: m.label, Import: m.importTeu, Export: m.exportTeu }))
  const tableRows = months.map((m) => ({ month: monthLabel(m.month) + (m.mtd ? ' (to date)' : ''), monthKey: m.month, impN: m.imports, impTeu: m.importTeu, expN: m.exports, expTeu: m.exportTeu, containers: m.containers, teu: m.teu }))
  const cols: Col[] = [
    { key: 'month', label: 'Month', sortKey: 'monthKey' }, { key: 'impN', label: 'Import bookings', num: true }, { key: 'impTeu', label: 'Import TEU', num: true },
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
export function ByFieldReport({ rows, scope, field, title, color, onCustomer, mom, onMom }: {
  rows: OpsRow[]; scope: Scope; field: FieldKey; title: string; color: string; onCustomer?: (c: string) => void
  /** Final decisions: Month on month is a switch inside Customers, Lanes and Agents. */
  mom?: boolean; onMom?: (on: boolean) => void
}) {
  const switcher = onMom && (
    <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]" role="group" aria-label="Show">
      <button type="button" onClick={() => onMom(false)} aria-pressed={!mom} className={`rounded px-3 py-1 ${!mom ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>Year totals</button>
      <button type="button" onClick={() => onMom(true)} aria-pressed={!!mom} className={`rounded px-3 py-1 ${mom ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>Month on month</button>
    </span>
  )
  if (mom) return <div className="space-y-4">{switcher}<MonthOnMonthReport rows={rows} scope={scope} field={field} title={title} /></div>
  return <ByFieldTotals rows={rows} scope={scope} field={field} title={title} color={color} onCustomer={onCustomer} switcher={switcher} />
}

function ByFieldTotals({ rows, scope, field, title, color, onCustomer, switcher }: { rows: OpsRow[]; scope: Scope; field: FieldKey; title: string; color: string; onCustomer?: (c: string) => void; switcher?: ReactNode }) {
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
      {switcher}
      {field === 'customer' && <TopCards items={cards} onPick={onCustomer} totalTeu={t.teu} />}
      <Panel title={`Top 10 ${title.toLowerCase()}s by TEU`} note={TEU_NOTE + unsizedNote(t.unsized)}>
        <RankBars items={top} color={color} onPick={field === 'customer' ? onCustomer : undefined} />
      </Panel>
      <ReportTable title={`${title}s ${fyLabel(scope.fy)}`} subtitle={[scopeLine(scope)]} cols={cols} rows={tableRows} sort={{ col: 'teu', desc: true }}
        total={{ name: 'Total', bookings: t.bookings, impN: t.imports, expN: t.exports, containers: t.containers, impTeu: t.importTeu, expTeu: t.exportTeu, teu: t.teu, share: '100%' }} />
    </div>
  )
}

/* ── Month on month by customer ─────────────────────────────────── */
export function MonthOnMonthReport({ rows, scope, field = 'customer', title = 'Customer' }: { rows: OpsRow[]; scope: Scope; field?: FieldKey; title?: string }) {
  const [measure, setMeasure] = useState<'teu' | 'bookings' | 'containers'>('teu')
  const fyRows = useMemo(() => scoped(rows, scope), [rows, scope])
  const months = dataMonths(scope, fyRows)
  const customers = sortBy(groupRows(fyRows, [field]), (g) => g[measure], true)
  const cell = new Map<string, number>()
  for (const r of fyRows) { const k = `${FIELD[field].of(r) || '—'}|${r.month}`; cell.set(k, (cell.get(k) ?? 0) + (measure === 'bookings' ? 1 : measure === 'containers' ? r.containers : r.teu)) }
  const tableRows = customers.map((c) => ({ name: c.label, ...Object.fromEntries(months.map((m) => [m, cell.get(`${c.label}|${m}`) ?? 0])), total: c[measure] }))
  const cols: Col[] = [{ key: 'name', label: title }, ...months.map((m) => ({ key: m, label: monthShort(m), num: true })), { key: 'total', label: 'Total', num: true }]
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
      <Panel title={`Top 5 ${title.toLowerCase()}s, ${label} month by month`} right={pick} note={`Each line is one ${title.toLowerCase()}, in the same colour as its place in the top 5.`}>
        <Trend data={trend} x="label" series={top5.map((c, i) => ({ key: `c${i}`, label: c.label, color: VIZ[i] }))} height={260} />
      </Panel>
      <ReportTable key={measure} title={`${label} by ${title.toLowerCase()} and month ${fyLabel(scope.fy)}`} subtitle={[scopeLine(scope)]} cols={cols} rows={tableRows} total={total} sort={{ col: 'total', desc: true }} />
    </div>
  )
}

/* ── Arrivals and sailings (DSR style) ───────────────────────────── */
export function ArrivalsReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const open = useOpenBookings()
  const today = todayIso()
  const add = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  const [kind, setKind] = useBackState<'arrivals' | 'sailings'>('ready-reports.kind', 'arrivals')
  const [from, setFrom] = useBackState('ready-reports.from', add(today, -7))
  const [to, setTo] = useBackState('ready-reports.to', add(today, 21))
  const [hideClosed, setHideClosed] = useState(true)
  const dateOfRow = (r: OpsRow) => (kind === 'arrivals' ? r.eta : r.etd)
  const list = rows.filter((r) => {
    const d = dateOfRow(r)
    if (!d || d < from || d > to) return false
    if (!matchesScope(r, scope)) return false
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
        <Tile label={kind === 'arrivals' ? 'Arriving bookings' : 'Sailing bookings'} value={t.bookings} color={VIZ[0]} onClick={() => open(list, kind === 'arrivals' ? 'Arriving bookings' : 'Sailing bookings')} />
        <Tile label="Containers" value={t.containers} color={VIZ[2]} onClick={() => open(list, kind === 'arrivals' ? 'Arriving bookings' : 'Sailing bookings')} />
        <Tile label="TEU" value={t.teu} color={VIZ[6]} onClick={() => open(list, kind === 'arrivals' ? 'Arriving bookings' : 'Sailing bookings')} />
        <Tile label={kind === 'arrivals' ? 'Already arrived' : 'On board'} value={kind === 'arrivals' ? list.filter((r) => r.arrived).length : list.filter((r) => r.dsrOnBoard).length} color={VIZ[5]}
          onClick={() => open(kind === 'arrivals' ? list.filter((r) => r.arrived) : list.filter((r) => r.dsrOnBoard), kind === 'arrivals' ? 'Already arrived' : 'On board')} />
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
  const open = useOpenBookings()
  const [onlyOpen, setOnlyOpen] = useBackState('ready-reports.onlyOpen', true)
  const base = rows.filter((r) => matchesScope(r, scope))
  const list = onlyOpen ? base.filter((r) => r.handling === 'Active' || r.handling === 'On hold') : scoped(rows, scope)
  const handling = (['Active', 'On hold', 'Closed', 'Cancelled'] as HandlingStatus[]).map((h) => ({ h, list: list.filter((r) => r.handling === h) }))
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
        {handling.map((h, i) => <Tile key={h.h} label={h.h} value={h.list.length} color={[VIZ[0], VIZ[3], VIZ[5], VIZ[7]][i]} onClick={() => open(h.list, `${h.h} bookings`)} />)}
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
