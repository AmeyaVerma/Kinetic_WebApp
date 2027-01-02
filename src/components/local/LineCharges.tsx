import { istDay } from '../../lib/dates'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { shortDay } from '../../lib/bookingGlance'
import { readMissing } from '../../lib/lineInvoiceRead'
import { portName } from '../../lib/localCharges'
import { Card } from '../ui/Card'
import { Say } from './bits'
import { useBackState } from '../../lib/backState'

/** RKS, Local charges (kr/011, SQL 4004): what each shipping line charges us per POL and POD, read from the lines' local invoices uploaded on the bookings. Nothing is typed here. */
interface Charge { name: string; size: string | null; cur: string; rate: number; low: number; high: number; on: number; of: number | null; last_on: string; last_ref: string; per: 'bl' | 'container'; rare: boolean }
interface Route { line: string; pol: string | null; pod: string | null; dir: string; bookings: number; read: number; unread: number; last_on: string | null; charges: Charge[] }

const money = (cur: string, n: number) => `${cur === 'INR' ? '₹' : cur === 'USD' ? '$' : `${cur} `}${n.toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 })}`
const KEEP = new Set(['BL', 'B/L', 'HBL', 'MBL', 'DO', 'D/O', 'THC', 'ISPS', 'MUC', 'ACD', 'ICD', 'CFS'])
/** "HOUSE B/L FEES" as the line prints it -> "House B/L fees" */
const nice = (t: string) => { const w = t.split(/\s+/).map((x) => (KEEP.has(x) ? x : x.toLowerCase())).join(' '); return w[0].toUpperCase() + w.slice(1) }
const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`
const place = (p: string | null) => (p ? portName(p) : 'No port')
/** "₹17,743 + $150" of the charges that come every time */
const sum = (list: Charge[]) => { const by = new Map<string, number>(); for (const c of list) by.set(c.cur, (by.get(c.cur) ?? 0) + c.rate); return [...by].sort((a) => (a[0] === 'INR' ? -1 : 1)).map(([c, v]) => money(c, v)).join(' + ') }

function Lines({ title, list, today }: { title: string; list: Charge[]; today: string }) {
  if (!list.length) return null
  return (
    <section className="mt-3"><h3 className="text-[13px] font-semibold text-text-muted">{title}</h3>
      <ul>
        {list.map((c) => (
          <li key={`${c.name}${c.size}${c.cur}`} style={{ flexWrap: 'nowrap' }} className="flex items-baseline justify-between gap-3 border-b border-border py-2 last:border-0" data-testid="line-charge">
            <span className="min-w-0 text-[14px] text-text">{nice(c.name)}{c.size ? <span className="ml-1.5 text-[12px] text-text-muted">{c.size}</span> : null}
              <span className="block text-[12px] text-text-muted"><Link className="text-link hover:underline" to={`/freight/${c.last_ref}?tab=invoicing`}>{c.last_ref}</Link>, {shortDay(c.last_on, today)}{!c.rare && c.of && c.of > 1 ? ` · on ${c.on === c.of ? `all ${c.of}` : `${c.on} of ${c.of}`} bookings` : ''}{c.low !== c.high ? ` · from ${money(c.cur, c.low)} to ${money(c.cur, c.high)}` : ''}</span></span>
            <span className="shrink-0 text-right tabular-nums"><b className="text-[14px] font-semibold text-text">{money(c.cur, c.rate)}</b><span className="block text-[12px] text-text-muted">{c.per === 'bl' ? 'per BL' : 'per container'}</span></span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function OneRoute({ r, today }: { r: Route; today: string }) {
  const every = (c: Charge) => !c.rare && c.on === c.of
  const always = r.charges.filter(every), box = always.filter((c) => c.per === 'container'), bl = always.filter((c) => c.per === 'bl')
  const sizes = [...new Set(box.map((c) => c.size))]
  return (
    <Card className="mb-3.5 break-inside-avoid p-4 md:p-5" data-testid="line-route">
      <h2 className="text-[16px] font-semibold text-text">{r.line} <span className="font-normal text-text-muted">·</span> {place(r.pol)} → {place(r.pod)}</h2>
      <p className="text-[13px] text-text-muted">{r.dir} · {n(r.bookings, 'booking')} · from {n(r.read, 'line invoice')}, latest {shortDay(r.last_on, today)}{r.unread ? ` · ${r.unread} more not read, so a charge may be missing` : ''}</p>
      {always.length > 0 && <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 rounded-btn bg-surface-2 px-3 py-2.5">
        {sizes.map((z) => <div key={z ?? ''}><dt className="text-[12px] text-text-muted">Per container{z ? `, ${z}` : ''}</dt><dd className="text-[16px] font-semibold tabular-nums text-text">{sum(box.filter((c) => c.size === z))}</dd></div>)}
        {bl.length > 0 && <div><dt className="text-[12px] text-text-muted">Per BL</dt><dd className="text-[16px] font-semibold tabular-nums text-text">{sum(bl)}</dd></div>}
        <div className="self-end text-[12px] text-text-muted"><dt className="sr-only">Tax</dt><dd>+ GST</dd></div>
      </dl>}
      <Lines title="Per container" list={box} today={today} /><Lines title="Per BL" list={bl} today={today} /><Lines title="Only when it applies" list={r.charges.filter((c) => !every(c)).sort((a, b) => Number(a.rare) - Number(b.rare))} today={today} />
    </Card>
  )
}

const Pick = ({ label, value, all, list, onChange }: { label: string; value: string; all: string; list: string[]; onChange: (v: string) => void }) => (
  <label className="block min-w-[150px] flex-1 text-[13px] text-text-muted">{label}<select className="lc-input mt-1 block w-full" value={value} onChange={(e) => onChange(e.target.value)}><option value="">{all}</option>{list.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
)

export function LineCharges() {
  const [rows, setRows] = useState<Route[] | null>(null); const [bad, setBad] = useState('')
  const [line, setLine] = useBackState('line-charges.line', ''), [pol, setPol] = useBackState('line-charges.pol', ''), [pod, setPod] = useBackState('line-charges.pod', '')
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('line_charges_list'); if (error) setBad(error.message); else { setBad(''); setRows((data as Route[]) ?? []) } }, [])
  useEffect(() => { void load() }, [load])
  // line invoices nobody opened yet are read once here, as the invoicing tab does it, so their charges come in too
  useEffect(() => { void supabase.rpc('purchase_docs_list', { p_ff: null, p_booking: null, p_invoice: null, p_all: true }).then(({ data }) => { const docs = (data as { docs?: Parameters<typeof readMissing>[0] } | null)?.docs; if (docs) void readMissing(docs, () => void load()) }) }, [load])
  const today = istDay(new Date())
  const fits = useCallback((r: Route, not = '') => (not === 'line' || !line || r.line === line) && (not === 'pol' || !pol || place(r.pol) === pol) && (not === 'pod' || !pod || place(r.pod) === pod), [line, pol, pod])
  const opts = useMemo(() => { const of = (k: 'line' | 'pol' | 'pod') => [...new Set((rows ?? []).filter((r) => fits(r, k)).map((r) => (k === 'line' ? r.line : place(r[k]))))].sort(); return { line: of('line'), pol: of('pol'), pod: of('pod') } }, [rows, fits])
  if (bad) return <Say bad>{bad}</Say>
  if (!rows) return <p className="py-8 text-center text-[14px] text-text-muted" role="status">Loading…</p>
  const seen = rows.filter((r) => fits(r)), has = seen.filter((r) => r.charges.length), none = seen.filter((r) => !r.charges.length)
  return (
    <div className="space-y-3.5">
      <Card className="p-4"><div className="flex flex-wrap gap-3"><Pick label="Shipping line" all="All lines" value={line} list={opts.line} onChange={setLine} /><Pick label="POL" all="All" value={pol} list={opts.pol} onChange={setPol} /><Pick label="POD" all="All" value={pod} list={opts.pod} onChange={setPod} /></div>
        <p className="mt-2.5 text-[13px] text-text-muted">What the lines billed us on our own bookings, the newest rate of each. The totals add only what came on every booking. It fills by itself when a line's local invoice is uploaded on a booking.</p></Card>
      {has.length > 0 && <div className="gap-3.5 lg:columns-2">{has.map((r) => <OneRoute key={`${r.line}|${r.pol}|${r.pod}|${r.dir}`} r={r} today={today} />)}</div>}
      {none.length > 0 && (
        <Card className="p-4 md:p-5"><h2 className="text-[16px] font-semibold text-text">No charges yet</h2><p className="text-[13px] text-text-muted">We have bookings on these routes, but no line invoice read yet.</p>
          <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">{none.map((r) => <li key={`${r.line}|${r.pol}|${r.pod}|${r.dir}`} className="flex items-baseline justify-between gap-3 border-b border-border py-2 text-[14px] text-text"><span className="min-w-0">{r.line} · {place(r.pol)} → {place(r.pod)}</span><span className="shrink-0 text-[12px] text-text-muted">{r.unread ? `${n(r.unread, 'invoice')} not read` : n(r.bookings, 'booking')}</span></li>)}</ul></Card>)}
      {!seen.length && <Card className="p-6 text-center text-[14px] text-text-muted">No bookings on this route.</Card>}
    </div>
  )
}
