import { useState, type ReactNode } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Download, FileText } from 'lucide-react'
import { InHero } from '../../components/ui/heroSlot'
import { HeroFigures, MoreRows } from '../../components/ui/rksCards'
import { Card, OpsPage } from '../../components/ops/ui'
import { fmtDay, plural } from '../../components/ops/format'
import { useMis } from '../../components/ops/useMis'
import { useIsAdmin } from '../../components/rks-booking/ui'
import { portShown } from '../../lib/portDisplay'
import { companyKindOf } from '../../lib/companyKind'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { boxesOf, inrShort, sumInr, type Report, type Ship } from '../../lib/companyReport'
import { fundsOf } from '../../lib/companyFunds'
import { change, ymAdd, ymWord, type Mis } from '../../lib/misReport'
import { KineticNotes } from './CompanyReportPage'

/**
 * Monthly MIS report for Capt. Khurana, Siddharth and Seema ma'am (Siddharth, 24 Dec), the same page at RKS and Kinetic; Admins only, in the database too
 * (SQL 3150). One month at a time against the month before: volume, operations, sales, purchases, collections, what is open today, and the last months side by
 * side. Rules in lib/misReport.ts. Excel and PDF hold the same rows as the screen.
 */
const muted = 'text-[12.5px] text-text-muted'
const num = (v: number) => v.toLocaleString('en-IN')
type Row = { k: string; label: string; sub?: string; now: string; last?: string; diff?: string; tone?: 'danger' | 'ok' }
type Section = { title: string; rows: Row[]; note?: string; /** the whole width */ wide?: boolean }

/** Label, this month, last month, change. */
function Compare({ s, ym }: { s: Section; ym: string }) {
  const two = s.rows.some((r) => r.last !== undefined)
  return (
    <Card title={s.title} className={s.wide ? 'lg:col-span-2' : ''}>
      <table className="w-full text-[13px]">
        {two && <thead><tr className="border-b border-border text-[12px] text-text-muted"><th className="px-5 py-2 text-left font-medium"><span className="sr-only">Figure</span></th><th className="px-2 py-2 text-right font-medium">{ymWord(ym, false)}</th><th className="px-2 py-2 text-right font-medium">{ymWord(ymAdd(ym, -1), false)}</th><th className="w-[72px] py-2 pl-2 pr-5 text-right font-medium">Change</th></tr></thead>}
        <tbody>{s.rows.map((r) => (
          <tr key={r.k} className="border-b border-border last:border-0">
            <td className="px-5 py-2.5"><span className="block text-text">{r.label}</span>{r.sub && <span className={`block ${muted}`}>{r.sub}</span>}</td>
            <td className={`px-2 py-2.5 whitespace-nowrap text-right text-[15px] font-bold tabular-nums ${two ? '' : 'pr-5'} ${r.tone === 'danger' ? 'text-danger' : r.tone === 'ok' ? 'text-ok' : 'text-text'}`}>{r.now}</td>
            {two && <><td className="px-2 py-2.5 text-right tabular-nums text-text-muted">{r.last ?? ''}</td><td className="py-2.5 pl-2 pr-5 text-right tabular-nums text-text-muted">{r.diff ?? ''}</td></>}
          </tr>))}</tbody>
      </table>
      {s.note && <p className={`border-t border-border px-5 py-2.5 ${muted}`}>{s.note}</p>}
    </Card>
  )
}

/** A short ranked table: the first eight, the rest with a press. */
function Rank<T extends { name: string }>({ title, rows, cols, empty }: { title: string; rows: T[]; cols: { h: string; v: (r: T) => ReactNode }[]; empty: string }) {
  const [all, setAll] = useState(false)
  return (
    <Card title={title}>
      {!rows.length ? <p className="px-5 py-5 text-[13px] text-text-muted">{empty}</p> : <>
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-border text-[12px] text-text-muted"><th className="px-5 py-2 text-left font-medium">Name</th>{cols.map((c) => <th key={c.h} className="px-2 py-2 text-right font-medium last:pr-5">{c.h}</th>)}</tr></thead>
          <tbody>{(all ? rows : rows.slice(0, 8)).map((r) => <tr key={r.name} className="border-b border-border last:border-0"><td className="px-5 py-2.5 font-medium text-text">{r.name}</td>{cols.map((c) => <td key={c.h} className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-text last:pr-5">{c.v(r)}</td>)}</tr>)}</tbody>
        </table>
        <div className="px-5 pb-3"><MoreRows n={rows.length} max={8} all={all} onToggle={() => setAll((v) => !v)} /></div>
      </>}
    </Card>
  )
}

const inr = (v: number) => (v ? inrShort(v) : '₹0')
const ports = (s: Ship) => `${portShown(s.pol) || 'POL not set'} to ${s.pod_name}`

function sectionsOf(r: Report, mis: Mis, ym: string): Section[] {
  const a = mis.month(ym), b = mis.month(ymAdd(ym, -1)), pa = mis.pace(ym), pb = mis.pace(ymAdd(ym, -1)), f = fundsOf(r)
  const n = (k: string, label: string, x: number, y: number, sub?: string): Row => ({ k, label, sub, now: num(x), last: num(y), diff: change(x, y) })
  const m = (k: string, label: string, x: number, y: number, sub?: string): Row => ({ k, label, sub, now: inr(x), last: inr(y), diff: change(x, y, true) })
  const imp = (l: Ship[]) => l.filter((s) => s.type === 'Import').length
  const pace = (k: string, label: string, x: { days: number; n: number } | null, y: { days: number } | null): Row[] => (x ? [{ k, label, sub: `Average over ${x.n}`, now: `${x.days} days`, last: y ? `${y.days}` : '', diff: y ? change(x.days, y.days) : '' }] : [])
  const paceRows = [...pace('t', 'ETD to arrival', pa.transit, pb.transit), ...pace('d', 'Arrival to DO release', pa.toDo, pb.toDo), ...pace('e', 'Discharge to empty return', pa.toEmpty, pb.toEmpty)]
  const done = f.done.filter((p) => a.booked.includes(p.ship) || a.arrived.includes(p.ship) || a.closed.includes(p.ship))
  return [
    { title: 'Volume', rows: [
      n('b', 'New bookings', a.booked.length, b.booked.length, `${imp(a.booked)} import, ${a.booked.length - imp(a.booked)} export`),
      n('c', 'Containers booked', a.boxes, b.boxes), n('t', 'TEU booked', a.teu, b.teu),
      n('s', 'Containers sailed', boxesOf(a.sailed), boxesOf(b.sailed), plural(a.sailed.length, 'booking')), n('a', 'Containers arrived', boxesOf(a.arrived), boxesOf(b.arrived), plural(a.arrived.length, 'booking')),
    ] },
    { title: 'Work done', rows: [
      n('do', 'DOs released', a.doOut.length, b.doOut.length), n('em', 'Empties returned', a.empties, b.empties), n('cl', 'Bookings closed', a.closed.length, b.closed.length), ...paceRows,
    ] },
    { title: 'Money in the month', wide: true, note: 'Sales and purchases are without GST. Sister companies are left out.', rows: [
      m('sa', 'Sales', a.sales, b.sales, `${plural(a.salesN, 'invoice')}${a.oldN ? `, ${a.oldN} from the old ERP` : ''}`), r.noBills ? { k: 'pu', label: 'Purchases', sub: 'No line or vendor bill is in the ERP', now: 'Not entered' } : m('pu', 'Purchases', a.buys, b.buys, plural(a.buysN, 'bill')),
      ...(a.margin === null ? [] : [{ k: 'ma', label: 'Sales less purchases', sub: 'By invoice date, so a bill may belong to another month', now: inr(a.margin), last: b.margin === null ? '' : inr(b.margin), diff: '', tone: a.margin < 0 ? 'danger' as const : 'ok' as const }]),
      m('re', 'Received from customers', a.received, b.received, a.tds ? `and ${inr(a.tds)} TDS cut by them` : undefined),
      ...(done.length ? [{ k: 'pr', label: 'Profit on bookings with every invoice in', sub: plural(done.length, 'booking'), now: inr(done.reduce((x, p) => x + p.profit, 0)) }] : []),
    ] },
    { title: `To receive, as on ${fmtDay(r.today)}`, rows: [
      { k: 'in', label: 'Total', sub: plural(r.receivable.length, 'invoice'), now: inr(sumInr(r.receivable)) },
      ...mis.owedAge.filter((x) => x.n).map((x, i) => ({ k: `i${x.label}`, label: x.label, sub: plural(x.n, 'invoice'), now: inr(x.inr), tone: i && x.label !== 'Not due yet' ? 'danger' as const : undefined })),
    ] },
    { title: `To pay lines and vendors, as on ${fmtDay(r.today)}`, rows: [
      { k: 'out', label: 'Total', sub: r.noBills ? 'No line or vendor bill is in the ERP' : plural(r.payable.length, 'bill'), now: r.noBills ? 'Not entered' : inr(sumInr(r.payable)) },
      ...mis.payAge.filter((x) => x.n).map((x) => ({ k: `o${x.label}`, label: x.label, sub: plural(x.n, 'bill'), now: inr(x.inr), tone: x.label !== 'Not due yet' ? 'danger' as const : undefined })),
    ] },
  ]
}

export function MisReportPage() {
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? ''), logo = useCompanyBrand().logoUrl
  const admin = useIsAdmin() && ['rks', 'kinetic'].includes(companyKindOf(company))
  const [sp, setSp] = useSearchParams()
  const x = useMis(admin), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  if (!admin) return <Navigate to="/home" replace />
  if (!x) return <OpsPage title="MIS report"><Card>{x === null ? <p className="px-5 py-6 text-[13px] text-text">The report could not be read just now. Reload to try again.</p> : <div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div>}</Card></OpsPage>
  const { r, mis } = x, now = r.today.slice(0, 7)
  // in the first days of a month the finished month is the one to read
  const first = Number(r.today.slice(8, 10)) <= 5 ? ymAdd(now, -1) : now, ym = /^\d{4}-\d{2}$/.test(sp.get('m') ?? '') ? sp.get('m')! : first
  const months = mis.trend.map((t) => t.ym), a = mis.month(ym), b = mis.month(ymAdd(ym, -1)), last = ymWord(ymAdd(ym, -1), false)
  const secs = sectionsOf(r, mis, ym), cust = mis.customers(ym), vend = mis.vendors(ym)
  const lanes = mis.group(a.booked, ports), lines = mis.group(a.booked, (s) => (s.nv ? s.vessel ?? '' : s.line ?? ''))
  const trend: { label: string; v: (m: (typeof mis.trend)[number]) => string }[] = [
    { label: 'New bookings', v: (m) => num(m.booked.length) }, { label: 'TEU booked', v: (m) => num(m.teu) }, { label: 'Containers arrived', v: (m) => num(boxesOf(m.arrived)) },
    { label: 'Sales', v: (m) => inr(m.sales) }, ...(r.noBills ? [] : [{ label: 'Purchases', v: (m: (typeof mis.trend)[number]) => inr(m.buys) }]), { label: 'Received', v: (m) => inr(m.received) },
  ]
  const spec = (): SheetSpec => {
    const rows: string[][] = [], kinds: NonNullable<SheetSpec['rowKinds']> = []
    const add = (k: 'row' | 'band' | 'total', ...c: string[]) => { rows.push([...c, '', '', ''].slice(0, 4)); kinds.push(k) }
    for (const s of secs) { add('band', s.title); for (const q of s.rows) add('row', q.sub ? `${q.label} (${q.sub})` : q.label, q.now, q.last ?? '', q.diff ?? '') }
    add('band', 'Customers'); add('total', 'Customer', 'TEU booked', 'Sales', 'Owes today'); for (const c of cust) add('row', c.name, num(c.teu), inr(c.sales), inr(c.owes))
    if (vend.length) { add('band', 'Purchases by line and vendor'); add('total', 'Line or vendor', 'Bills', 'Amount'); for (const v of vend) add('row', v.name, num(v.n), inr(v.net)) }
    add('band', 'Lanes'); add('total', 'Lane', 'Bookings', 'Containers', 'TEU'); for (const l of lanes) add('row', l.name, num(l.n), num(l.boxes), num(l.teu))
    return { title: `MIS ${ymWord(ym)}`, ...sheetBrand(company, logo), heading: [`MIS report, ${ymWord(ym)}`, `As on ${fmtDay(r.today)}`], noGroups: true, rowKinds: kinds, rows, cols: ['Figure', ymWord(ym, false), last, 'Change'].map((label) => ({ label, group: 'MIS' })) }
  }
  const get = async (f: typeof downloadPdf) => { setBusy(true); setMsg(await f(spec(), `MIS_${ym}`).catch(() => 'The file could not be made. Try again.')); setBusy(false) }
  return (
    <OpsPage title="MIS report" sub={`${ymWord(ym)}${ym === now ? `, up to ${fmtDay(r.today)}` : ''}`} actions={<>
      <button type="button" className="ops-btn" disabled={busy} onClick={() => void get(downloadXlsx)}><Download size={15} aria-hidden="true" /> Excel</button>
      <button type="button" className="ops-btn ops-btn-primary" disabled={busy} onClick={() => void get(downloadPdf)}><FileText size={15} aria-hidden="true" /> PDF</button></>}>
      <InHero><HeroFigures testId="mis-figures" items={[
        { label: 'New bookings', value: a.booked.length, note: `${b.booked.length} in ${last}` }, { label: 'TEU booked', value: num(a.teu), note: `${num(b.teu)} in ${last}` },
        { label: 'Sales', value: inr(a.sales), note: `${inr(b.sales)} in ${last}` }, { label: 'Received', value: inr(a.received), note: `${inr(b.received)} in ${last}` },
      ]} /></InHero>
      <div role="group" aria-label="Month" className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">{months.map((v) => (
        <button key={v} type="button" aria-pressed={v === ym} onClick={() => setSp(v === first ? {} : { m: v }, { replace: true })} className={`min-h-9 shrink-0 rounded-full border px-3 text-[13px] font-semibold ${v === ym ? 'border-accent bg-accent text-white' : 'border-border bg-surface text-text hover:border-accent'}`}>{ymWord(v)}</button>))}</div>
      {msg && <p role="alert" className="text-[13px] text-danger">{msg}</p>}
      <KineticNotes r={r} money />
      <div className="grid items-start gap-3 lg:grid-cols-2" data-testid="mis-sections">{secs.map((s) => <Compare key={s.title} s={s} ym={ym} />)}</div>
      {mis.trend.length > 1 && <Card title="Month by month"><div className="overflow-x-auto"><table className="w-full text-[13px]" data-testid="mis-trend">
        <thead><tr className="border-b border-border text-[12px] text-text-muted"><th className="px-5 py-2 text-left font-medium"><span className="sr-only">Figure</span></th>{mis.trend.map((m) => <th key={m.ym} className="whitespace-nowrap px-3 py-2 text-right font-medium last:pr-5">{ymWord(m.ym, false)}</th>)}</tr></thead>
        <tbody>{trend.map((t) => <tr key={t.label} className="border-b border-border last:border-0"><td className="whitespace-nowrap px-5 py-2.5 text-text">{t.label}</td>{mis.trend.map((m) => <td key={m.ym} className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums last:pr-5 ${m.ym === ym ? 'font-bold text-text' : 'text-text-muted'}`}>{t.v(m)}</td>)}</tr>)}</tbody>
      </table></div></Card>}
      <Rank title="Customers" rows={cust} empty="No customer has a booking or an invoice in this month." cols={[{ h: 'TEU booked', v: (c) => num(c.teu) }, { h: 'Sales', v: (c) => inr(c.sales) }, { h: 'Owes today', v: (c) => <span className={c.owes ? 'font-semibold text-danger' : 'text-text-muted'}>{inr(c.owes)}</span> }]} />
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Rank title="Lanes" rows={lanes} empty="No new booking in this month." cols={[{ h: 'Containers', v: (l) => num(l.boxes) }, { h: 'TEU', v: (l) => num(l.teu) }]} />
        <Rank title={r.kl ? 'Vessels and lines' : 'Shipping lines'} rows={lines} empty="No new booking in this month." cols={[{ h: 'Containers', v: (l) => num(l.boxes) }, { h: 'TEU', v: (l) => num(l.teu) }]} />
      </div>
      {!r.noBills && <Rank title="Purchases by line and vendor" rows={vend} empty="No bill is entered for this month." cols={[{ h: 'Bills', v: (v) => num(v.n) }, { h: 'Amount', v: (v) => inr(v.net) }]} />}
    </OpsPage>
  )
}
