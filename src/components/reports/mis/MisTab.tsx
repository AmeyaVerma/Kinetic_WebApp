import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Download, FileText } from 'lucide-react'
import { Card } from '../../ui/Card'
import { InHero } from '../../ui/heroSlot'
import { slideTo } from '../../../lib/slideRow'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import { useAuthStore } from '../../../store/useAuthStore'
import { inrShort, sumInr, type Report } from '../../../lib/companyReport'
import { fundsOf } from '../../../lib/companyFunds'
import { change, headOf, inrWord, lookAt, monthName, payNote, ymAdd, ymWord, type Mis } from '../../../lib/misReport'
import { misPdf, misSheet } from '../../../lib/misFiles'
import { downloadXlsx } from '../../../lib/dsrDownload'
import { dmy } from '../../../lib/officeExpenses'
import { useMis } from '../../ops/useMis'
import { Fall, Pairs, signed, stepsOf, trendUnit } from './MisCharts'
import '../../finance/section/office.css'
import './mis.css'

/**
 * MIS report: a tab of the Company report, RKS and Kinetic (the owner's approved design, 26 Dec 2026). One month at a time: what is left after line, office and
 * salary costs (only the month's total salaries, for Admins), where the money went, six months side by side, who owes, and what to look at. Rules in lib/misReport.ts; PDF and Excel in lib/misFiles.ts.
 * Admins only, in the database too (SQL 3581).
 */
const Box = ({ title, sub, right, children }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode }) => <Card className="mis-card"><div className="flex items-start justify-between gap-3"><h2>{title}</h2>{right}</div>{sub && <p className="mis-mut">{sub}</p>}{children}</Card>
/** a chart, or its figures as a table */
function Both({ title, sub, chart, table, name }: { title: string; sub?: ReactNode; name: string; chart: ReactNode; table: ReactNode }) {
  const [t, setT] = useState(false)
  return <Box title={title} sub={sub} right={<button type="button" className="mis-flip -my-1 shrink-0 max-md:-my-2.5" aria-label={`${t ? 'Chart' : 'Table'}: ${name}`} onClick={() => setT((x) => !x)}>{t ? 'Chart' : 'Table'}</button>}>{t ? <div className="mt-2">{table}</div> : <div className="mt-3">{chart}</div>}</Box>
}
const Table = ({ heads, rows, many }: { heads: string[]; rows: ReactNode[][]; many?: boolean }) => <table className={`mis-table keep${many ? ' many' : ''}`}><thead><tr>{heads.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j ? <td key={j}>{c}</td> : <th key={j} scope="row">{c}</th>))}</tr>)}</tbody></table>
function Rank({ rows, show, empty, name }: { rows: { name: string; v: number }[]; show: (v: number) => string; empty: string; name: string }) {
  const max = Math.max(1, ...rows.map((r) => r.v))
  return !rows.length ? <p className="mis-mut mt-2">{empty}</p> : <table className="mis-rank keep"><caption className="sr-only">{name}</caption><tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td aria-hidden="true"><span className="mis-bar" style={{ width: `${(Math.max(0, r.v) / max) * 100}%` }} /></td><td>{show(r.v)}</td></tr>)}</tbody></table>
}
const AGE = ['var(--mis-a0)', 'var(--mis-a1)', 'var(--mis-a2)', 'var(--mis-a3)']
function Ages({ title, rows, to, none, today }: { title: string; rows: Mis['owedAge']; to: string; none?: string; today: string }) {
  const all = rows.reduce((a, r) => a + r.inr, 0)
  return <Box title={none ? title : <>{title} <span className="whitespace-nowrap">{inrWord(all)}</span></>} right={<Link to={to} className="mis-flip -my-1 max-md:-my-2.5 inline-flex shrink-0 items-center no-underline" aria-label={`List: ${title}`}>List</Link>} sub={none ?? `As on ${dmy(today)}`}>
    {!none && all > 0 && <><div className="mis-age" aria-hidden="true">{rows.map((r, i) => r.inr > 0 && <span key={r.label} title={`${r.label}: ${inrShort(r.inr)}`} style={{ flex: r.inr, background: AGE[i] }} />)}</div>
      <table className="mis-table keep"><caption className="sr-only">{title} by age</caption><tbody>{rows.map((r, i) => <tr key={r.label}><th scope="row"><span className="mis-key" style={{ background: AGE[i] }} aria-hidden="true" />{r.label}</th><td><b>{inrWord(r.inr)}</b></td><td className="mis-mut" style={{ width: 60, color: 'var(--text-muted)' }}>{Math.round((r.inr / all) * 100)}%</td></tr>)}</tbody></table></>}
  </Box>
}

/** One tile: the figure, and how it moved. While the month runs, being behind the whole last month is no bad news and gets no arrow. */
function Tile({ label, value, now, last, was, running, money, less }: { label: string; value: string; now: number | null; last: number | null; was: (v: number) => string; running: boolean; money?: boolean; /** fewer is better (days) */ less?: boolean }) {
  const d = now !== null && last !== null ? now - last : null, good = d !== null && (less ? d < 0 : d > 0)
  const quiet = running && !less && d !== null && d < 0
  const word = d === null || !last ? '' : money ? change(now!, last, true).replace(/^[+-]/, '') : String(Math.round(Math.abs(d) * 10) / 10)
  return <Card className="mis-card">{label}<b>{value}</b>{d === null ? <span className="mis-mut">{now === null ? 'None in this month' : `Nothing in ${was(NaN)} to compare`}</span> : quiet ? <span className="mis-mut">{was(last!)} in all</span> : d === 0 ? <span className="mis-mut">Same as {was(last!)}</span>
    : <><span className={good ? 'mis-up' : 'mis-dn'}><span aria-hidden="true">{d > 0 ? '▲' : '▼'}</span><span className="sr-only">{d > 0 ? 'Up' : 'Down'}</span> {word}</span> <span className="mis-mut">{less ? (d < 0 ? 'faster' : 'slower') : `from ${was(last!)}`}</span></>}</Card>
}

export function MisTab({ r, sp, set }: { r: Report; sp: URLSearchParams; set: (k: Record<string, string | null>) => void }) {
  const mis = useMis(r), company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? ''), logo = useCompanyBrand().logoUrl
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState(''), tabs = useRef<HTMLDivElement>(null)
  const losses = useMemo(() => fundsOf(r).done.filter((p) => p.profit < 0), [r])
  const now = r.today.slice(0, 7), first = Number(r.today.slice(8, 10)) <= 5 ? ymAdd(now, -1) : now // in the first days of a month the finished one is the one to read
  const months = mis ? mis.trend.map((t) => t.ym) : [], ym = months.includes(sp.get('m') ?? '') ? sp.get('m')! : months.includes(first) ? first : months[months.length - 1] ?? first
  useLayoutEffect(() => slideTo(tabs.current, '[aria-pressed="true"]'), [ym, mis])
  const head = mis ? headOf(r, mis, ym) : null
  const get = async (kind: 'excel' | 'pdf') => {
    if (!mis) return
    setBusy(kind); setMsg('')
    try { const m = kind === 'excel' ? await downloadXlsx(misSheet(r, mis, losses, ym, company, logo), `MIS ${ymWord(ym)}`) : await misPdf(r, mis, losses, ym, company); if (m) setMsg(m) } catch { setMsg('The file could not be made. Try again.') }
    setBusy('')
  }
  const hero = <InHero>
    <div className="page-header flex flex-wrap items-end justify-between gap-3"><div className="min-w-0"><p>Company report, MIS{head?.running ? `, up to ${dmy(r.today)}` : ''}</p><h1>{ymWord(ym)}{head?.running ? ', so far' : ''}</h1></div>
      <div data-own-files className="flex flex-wrap items-center gap-2"><button type="button" className="ops-btn" disabled={!mis || !!busy} onClick={() => void get('excel')}><Download size={15} aria-hidden="true" /> {busy === 'excel' ? 'Making it' : 'Excel'}</button><button type="button" className="ops-btn ops-btn-primary" disabled={!mis || !!busy} onClick={() => void get('pdf')}><FileText size={15} aria-hidden="true" /> {busy === 'pdf' ? 'Making it' : 'PDF'}</button></div></div>
    <div className="mis-hero" data-testid="mis-head"><div><p className="mis-soft">{head?.label ?? 'Left after costs'}</p><p className="mis-big">{head?.big ?? '–'}</p>{head && (head.bold || head.rest) && <p className="mt-1.5 text-[13.5px]"><b>{head.bold}</b> {head.rest}</p>}</div><p className="mis-say">{head?.say}</p></div>
  </InHero>
  if (!mis) return <>{hero}<Card className="mis-card">{mis === null ? <p role="alert">The MIS report could not be read just now. Reload to try again.</p> : <div className="space-y-3" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div>}</Card></>

  const a = mis.month(ym), b = mis.month(ymAdd(ym, -1)), last = monthName(ymAdd(ym, -1)), pa = mis.pace(ym).toDo, pb = mis.pace(ymAdd(ym, -1)).toDo, run = head!.running, has = b.booked.length > 0
  const steps = stepsOf(a), office = mis.office(ym), cust = mis.customers(ym).filter((c) => c.sales > 0), lanes = mis.lanes(ym), look = lookAt(r, mis, losses, ym), u = trendUnit(mis.trend)
  const offRows = office.rows.length <= 5 ? office.rows : [...office.rows.slice(0, 4), { name: 'Others', inr: office.rows.slice(4).reduce((s, x) => s + x.inr, 0) }], offSum = office.rows.reduce((s, x) => s + x.inr, 0)
  return <>{hero}
    <div ref={tabs} role="group" aria-label="Month" className="oex-tabs">{months.map((m) => <button key={m} type="button" aria-pressed={m === ym} className="oex-tab" onClick={() => set({ m: m === first ? null : m })}>{m.slice(0, 4) === now.slice(0, 4) ? monthName(m) : ymWord(m)}</button>)}</div>
    {msg && <p role="alert" className="oex-ask">{msg}</p>}
    <div className="mis-kp" data-testid="mis-tiles">
      <Tile label="TEU booked" value={a.teu.toLocaleString('en-IN')} now={a.teu} last={has ? b.teu : null} was={(v) => (Number.isNaN(v) ? last : `${v}${run ? ` in ${last}` : ''}`)} running={run} />
      <Tile label="New bookings" value={String(a.booked.length)} now={a.booked.length} last={has ? b.booked.length : null} was={(v) => (Number.isNaN(v) ? last : `${v}${run ? ` in ${last}` : ''}`)} running={run} />
      {mis.noReceipts ? <Card className="mis-card">Received<b>Not entered</b><span className="mis-mut">No receipt is in the ERP</span></Card> : <Tile label="Received" value={inrWord(a.received)} now={a.received} last={b.received || null} was={(v) => (Number.isNaN(v) ? last : `${inrShort(v)}${run ? ` in ${last}` : ''}`)} running={run} money />}
      <Tile label="Arrival to DO" value={pa ? `${pa.days} days` : 'None yet'} now={pa?.days ?? null} last={pb?.days ?? null} was={() => last} running={run} less />
    </div>
    <div className="mis-g2">
      <Both title="Where the money went" name="Where the money went" sub={`${monthName(ym)}${run ? ' so far' : ''}, without GST`} chart={steps.length ? <><Fall steps={steps} label="Sales, what it cost and what is left" />{a.margin === null && <p className="mis-mut">{r.noBills ? 'No line or vendor bill is in the ERP, so costs are not known.' : 'No line or vendor bill of this month is in yet.'}</p>}{a.margin !== null && a.office === null && !a.one && <p className="mis-mut">No office expense is typed for this month.</p>}{a.margin === null && a.staff !== null ? <p className="mis-mut">Staff salaries: {inrWord(a.staff)}</p> : payNote(a) && <p className="mis-mut">{payNote(a)}</p>}</> : <p className="mis-mut py-8">No invoice is made in this month.</p>}
        table={<Table heads={['Figure', 'Amount']} rows={steps.map((s) => [s.name, <b key="v">{signed(s.v)}</b>])} />} />
      <Both title="Sales and costs" name="Sales and costs" chart={<><p className="-mt-2 mb-2 flex flex-wrap gap-x-3.5 gap-y-1"><span><span className="mis-key" style={{ background: 'var(--mis-sales)' }} aria-hidden="true" />Sales</span><span><span className="mis-key" style={{ background: 'var(--mis-cost)' }} aria-hidden="true" />Lines and vendors</span><span className="mis-mut">{u.word}, last {mis.trend.length} month{mis.trend.length === 1 ? '' : 's'}</span></p><Pairs months={mis.trend} at={ym} label="Sales and costs by month" /></>}
        table={<Table many heads={['Month', 'Sales', 'Lines and vendors', 'Office', 'Staff salaries']} rows={mis.trend.map((m) => [ymWord(m.ym, false), m.salesN ? inrWord(m.sales) : 'None', m.buysN ? inrWord(m.buys) : 'Not entered', m.both !== null ? inrWord(m.both) : m.office === null ? 'Not typed' : inrWord(m.office), m.both !== null ? 'In office' : m.staff === null ? 'Not entered' : inrWord(m.staff)].map((x) => (/\d/.test(x) ? x.replace(/ /g, '\u00a0') : x)))} />} />
    </div>
    <div className="mis-g2">
      <Ages title="Customers owe us" rows={mis.owedAge} to="/company?tab=money" today={r.today} />
      <Ages title="We owe lines and vendors" rows={mis.payAge} to="/company?tab=money&show=out" today={r.today} none={r.noBills ? 'No line or vendor bill is in the ERP, so this is not known.' : undefined} />
    </div>
    <div className="mis-g2">
      <Box title="Top customers by sales"><Rank name="Top customers by sales" rows={cust.slice(0, 5).map((c) => ({ name: c.name, v: c.sales }))} show={inrShort} empty="No invoice is made in this month." /></Box>
      <Box title="Busiest lanes, TEU"><Rank name="Busiest lanes, TEU" rows={lanes.map((l) => ({ name: l.name, v: l.teu }))} show={String} empty="No new booking in this month." /></Box>
    </div>
    <div className="mis-g2">
      <Box title={a.both !== null ? `Office and staff costs ${inrWord(a.both)}` : office.rows.length ? `Office expenses ${inrWord(offSum)}` : 'Office expenses'} right={<Link to={`/finance/office-expenses${ym === now ? '' : `?m=${ym}`}`} className="mis-flip -my-1 max-md:-my-2.5 inline-flex shrink-0 items-center no-underline" aria-label="List: office expenses">List</Link>}>
        <Rank name="Office expenses" rows={offRows.map((x) => ({ name: x.name, v: x.inr }))} show={(v) => `₹${Math.round(v).toLocaleString('en-IN')}`} empty={a.both !== null ? 'Staff salaries are included, so the single lines are not listed here.' : `No office expense is typed for ${monthName(ym)}.`} />
        <p className="mis-mut mt-3 text-[12px]">Before GST that is claimed back.</p></Box>
      <Box title="What to look at" sub={`As on ${dmy(r.today)}`}>{look.length ? <ul className="mis-look">{look.map((l) => <li key={l.key}><Link to={l.to}><span><b className="font-semibold">{l.bold}</b> {l.text}</span></Link></li>)}</ul> : <p className="mis-mut mt-2">Nothing needs a look.</p>}</Box>
    </div>
    <p className="px-1 text-[12px]" style={{ color: 'var(--text-2)' }}>Sales and costs count in the month of their invoice or bill date, without GST. {sumInr(r.group) ? 'What group companies owe is left out. ' : ''}Salaries count in the month they are for, as one total that only Admins see.</p>
  </>
}
