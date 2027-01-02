import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, Copy, Lock } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { dayWord, tight } from '../../lib/companyFigures'
import { useShowAll } from '../../lib/exportAll'
import { profitTone } from '../../lib/profitTone'
import { boxesOf, busiestPol, dayOf, found, laneOf, lineName, lineOf, missingOf, optionsOf, portWord, quoteOf, quoteText, quickTo, sizeShown, teuRates, trendOf, type Pick3, type RateRow, type RatesBoard } from '../../lib/ratesBoard'
import { FigCard } from '../../components/figures/FigCard'
import { FigTable, FileButtons } from '../../components/figures/FigTable'
import { BuyTrend } from '../../components/rates/BuyTrend'
import { LockAsk } from '../../components/rates/RateBoxes'
import { Card, OpsPage } from '../../components/ops/ui'
import { plural } from '../../components/ops/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { InHero } from '../../components/ui/heroSlot'
import { Select, TextInput } from '../../components/ui/Field'
import { toastError, toastOk } from '../../components/ui/Toast'
import { useAuthStore } from '../../store/useAuthStore'
import '../../components/finance/section/office.css'
import '../../components/rates/rates.css'

/**
 * Rates (January changes 7, 15, 17 and 33), RKS and Kinetic, Admins only (SQL 4084 refuses everyone else): the rates we did before by POL, POD and customer, the buy
 * of each line over time, every missing sell or buy typed in one table, and a quote helper. What is picked stands in the address, so Back returns to it.
 */
type View = 'main' | 'missing' | 'quote'
const TITLE: Record<View, string> = { main: 'Rates', missing: 'Rates missing', quote: 'Quote helper' }
const SUB: Record<View, string> = { main: 'Rate history by POL, POD, customer and line', missing: 'Every booking without a sell or a buy, typed in one table', quote: 'Last sell, latest buy of each line, and the sell at your target margin' }
const bkTo = (r: { id: string; nv: boolean }) => `/${r.nv ? 'nvocc' : 'freight'}/${r.id}`
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })

export function RatesPage() {
  const admin = useIsAdminView()
  return admin && (isRksCompany() || isKineticCompany()) ? <Page /> : <Navigate to="/home" replace />
}

const kept = new Map<string, RatesBoard>()
function useBoard() {
  const company = useAuthStore((s) => s.activeCompanyId) ?? '', [got, setGot] = useState<{ key: string; d: RatesBoard | null } | null>(null)
  const read = useCallback(async () => {
    const { data, error } = await supabase.rpc('rates_board'), d = error ? null : (data as RatesBoard)
    if (d) { kept.clear(); kept.set(company, d) }
    setGot((was) => ({ key: company, d: d ?? (was?.key === company ? was.d : null) }))
    return !error
  }, [company])
  useEffect(() => { void read() }, [read])
  return { d: got?.key === company ? got.d : kept.get(company), read }
}

function Page() {
  const [sp, setSp] = useSearchParams(), { d, read } = useBoard()
  const view = (sp.get('view') && sp.get('view')! in TITLE ? sp.get('view') : 'main') as View, pick: Pick3 = { pol: sp.get('pol') ?? '', pod: sp.get('pod') ?? '', cust: sp.get('customer') ?? '' }
  const set = (k: keyof Pick3, v: string) => setSp((p) => { const q = new URLSearchParams(p), name = k === 'cust' ? 'customer' : k; if (v) q.set(name, v); else q.delete(name); return q }, { replace: true, preventScrollReset: true })
  const link = (v: View) => { const q = new URLSearchParams(); if (v !== 'main') q.set('view', v); if (v !== 'missing') { if (pick.pol) q.set('pol', pick.pol); if (pick.pod) q.set('pod', pick.pod); if (pick.cust) q.set('customer', pick.cust) } return `/rates${q.size ? `?${q}` : ''}` }
  return <OpsPage title={TITLE[view]} sub={SUB[view]}>
    {view !== 'main' && <InHero><div className="flex"><Back /></div></InHero>}
    {d === null ? <p className="ops-err" role="alert">The rates could not be read just now. Reload to try again.</p>
      : !d ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
        : <div className="space-y-4" data-testid={`rates-view-${view}`}>{view === 'missing' ? <Missing d={d} read={read} /> : view === 'quote' ? <Helper d={d} pick={pick} set={set} read={read} /> : <Main d={d} pick={pick} set={set} link={link} />}</div>}
  </OpsPage>
}
function Back() {
  const go = useNavigate(), [from] = useState(() => ([['/rates', 'Rates'], ['/home', 'Home'], ['/profit', 'Profit'], ['/company', 'Company report']] as const).find(([p]) => stepsBackTo(p) === 1))
  return <Link to={from?.[0] ?? '/rates'} className="ops-btn no-underline" data-testid="rates-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button || !from) return; e.preventDefault(); go(-1) }}><ArrowLeft size={15} aria-hidden="true" /> Back to {from?.[1] ?? 'Rates'}</Link>
}

type SetPick = (k: keyof Pick3, v: string) => void
function Pickers({ rows, pick, set, four, children }: { rows: RateRow[]; pick: Pick3; set: SetPick; four?: boolean; children?: ReactNode }) {
  return <div className={`rp-pick ${four ? 'four' : ''}`}>
    {([['pol', 'POL', 'Any POL'], ['pod', 'POD', 'Any POD'], ['cust', 'Customer', 'Any customer']] as const).map(([k, label, any]) => <label key={k}><span className="oex-lab">{label}</span>
      <Select value={pick[k]} onChange={(e) => set(k, e.target.value)} data-testid={`pick-${k}`}><option value="">{four ? `Choose ${k === 'cust' ? 'a customer' : label}` : any}</option>{optionsOf(rows, k, pick).map((o) => <option key={o.key} value={o.key}>{o.name} ({o.n})</option>)}</Select></label>)}
    {children}
  </div>
}
const nameOf = (rows: RateRow[], p: Pick3, k: keyof Pick3) => (p[k] ? optionsOf(rows, k, p).find((o) => o.key === p[k])?.name ?? '' : '')
const wordsOf = (rows: RateRow[], p: Pick3) => `${nameOf(rows, p, 'pol') || 'Any POL'} to ${nameOf(rows, p, 'pod') || 'any POD'}${p.cust ? `, ${nameOf(rows, p, 'cust')}` : ''}`
const rupees = (rows: RateRow[], usd: number | null) => (rows.some((r) => (r.sell && r.cur !== 'USD') || (r.buy && r.buy_cur !== 'USD')) ? ` Rates typed in rupees are turned at ${usd ?? 'no'} today.` : '')

/* ── rate history and buy trend ── */
function Main({ d, pick, set, link }: { d: RatesBoard; pick: Pick3; set: SetPick; link: (v: View) => string }) {
  const list = useMemo(() => found(d.rows, pick).filter((r) => r.sell || r.buy), [d, pick.pol, pick.pod, pick.cust]) // eslint-disable-line react-hooks/exhaustive-deps
  const n = new Set(list.map((r) => r.id)).size, missing = missingOf(d.rows).length, rate = (r: RateRow) => teuRates(r, d.usd), any = pick.pol || pick.pod || pick.cust
  const pol = pick.pol || busiestPol(d.rows), trend = useMemo(() => trendOf(found(d.rows, { pol, pod: pick.pod }), d.usd), [d, pol, pick.pod])
  const order = useMemo(() => trendOf(d.rows, d.usd).map((l) => tight(l.name)), [d]), hue = (name: string) => Math.min(8, order.indexOf(tight(name))) + 1
  const where = `${nameOf(d.rows, { ...pick, pol, cust: '' }, 'pol') || portWord(pol)}${pick.pod ? ` to ${nameOf(d.rows, pick, 'pod')}` : ''}`
  const flat = trend.flatMap((l) => l.pts.map((p) => ({ l, p }))), spec = () => ({ title: `Buy per TEU, ${where}`, heading: [`Buy per TEU over time, ${where}`], subtitle: ['USD per TEU, by ETD'], noGroups: true, cols: ['Line', 'ETD', 'Buy, USD per TEU', 'Bookings'].map((label) => ({ label, group: '' })), rows: flat.map(({ l, p }) => [l.name, dayWord(p.day), String(p.v), p.refs.join(', ')]), rowKinds: flat.map(() => 'row' as const) })
  return <>
    <Card title="Rate history"><Pickers rows={d.rows} pick={pick} set={set} />
      <p className="cf-foot" style={{ paddingTop: 8 }}>{plural(n, 'booking')} found · USD per TEU, latest ETD first.{rupees(list, d.usd)} {any && <button type="button" className="oex-link" onClick={() => { set('pol', ''); set('pod', ''); set('cust', '') }}>Clear</button>}</p></Card>
    <FigTable title={`Rates we did${any ? `, ${wordsOf(d.rows, pick)}` : ''}`} testId="rate-history" total={false} max={15} period={[wordsOf(d.rows, pick), 'USD per TEU']} rows={list} id={(r) => `${r.id}${r.box}`} to={bkTo} empty="No booking with a rate fits what is picked." cols={[
      { head: 'Booking', v: (r) => r.ref }, { head: 'ETD', v: (r) => dayOf(r), file: (r) => (r.etd ? dayWord(r.etd) : ''), show: (r) => (r.etd ? dayWord(r.etd) : <span className="oex-mut">Not set</span>) }, { head: 'Containers', v: (r) => boxesOf(r) },
      ...(pick.cust ? [] : [{ head: 'Customer', v: (r: RateRow) => r.customer || null, wrap: true }]), ...(pick.pol && pick.pod ? [] : [{ head: 'Route', v: (r: RateRow) => laneOf(r), wrap: true }]),
      { head: 'Line', v: (r) => lineName(r) || null }, { head: 'Ocean freight', num: true, v: (r) => rate(r).ocean, fmt: num }, { head: 'Incentive', num: true, v: (r) => rate(r).inc, fmt: num }, { head: 'Final sell', num: true, strong: true, v: (r) => rate(r).sell, fmt: num },
      { head: 'Buy', num: true, v: (r) => rate(r).buy, fmt: num }, { head: 'Profit', num: true, v: (r) => rate(r).profit, fmt: num, tone: profitTone }, { head: 'State', v: (r) => (r.closed ? 'Closed' : 'Open'), show: (r) => <State r={r} /> }]} foot="Profit = ocean freight less buy; the incentive is left out. A 40' is counted as two TEUs." />
    <Card title={where ? `Buy rate trend, ${where}` : 'Buy rate trend'} right={flat.length ? <FileButtons spec={spec} file={`Buy per TEU, ${where}`} /> : undefined}>
      <p className="cf-foot" style={{ paddingTop: 4, paddingBottom: 10 }}>USD per TEU, one line for each shipping line, by ETD.{pick.pol ? '' : ' The POL with the most bookings; pick another above.'}</p>
      {flat.length ? <BuyTrend lines={trend} hue={hue} /> : <p className="cf-foot">No booking from this POL has a buy yet.</p>}</Card>
    <div className="cf-row cf-2">
      <Card><div className="rp-open"><div><p className="text-[15px] font-semibold">Quote helper</p><p className="text-[13px] text-text-muted">The sell at your target margin, line by line</p></div><Link to={link('quote')} className="ops-btn ops-btn-primary no-underline" data-testid="open-quote">Open quote helper ›</Link></div></Card>
      <Card><div className="rp-open"><div><p className="text-[15px] font-semibold">Bookings with a missing sell or buy</p><p className="text-[13px] text-text-muted">{missing ? `${plural(missing, 'booking')} · type and save them in one table` : 'None, every booking has its rates'}</p></div>{missing > 0 && <Link to={link('missing')} className="ops-btn ops-btn-primary no-underline" data-testid="open-missing">Open the table ›</Link>}</div></Card>
    </div>
  </>
}
const State = ({ r }: { r: RateRow }) => <span className={`rp-chip ${r.closed ? '' : 'open'}`}>{r.closed ? `Closed ${dayWord(r.closed).replace(/ \d{4}$/, '')}` : 'Open'}</span>

/* ── missing rates ── */
type Typed = Record<string, { ocean?: string; incentive?: string; buy?: string }>
function Missing({ d, read }: { d: RatesBoard; read: () => Promise<boolean> }) {
  const list = useMemo(() => missingOf(d.rows), [d]), closed = list.filter((l) => l[0].closed).length, [all, setAll] = useShowAll(), shown = all ? list : list.slice(0, 25), flat = list.flat()
  const v = (n: number | null) => (n === null ? '' : String(n)), ocean = (r: RateRow) => (r.sell === null ? null : Math.round((r.sell - (r.inc ?? 0)) * 100) / 100)
  const spec = () => ({ title: 'Rates missing', heading: ['Bookings without a sell or a buy'], subtitle: [`As on ${dayWord(d.today)}`, 'Rates per container'], noGroups: true, cols: ['Booking', 'Customer', 'Line', 'Route', 'Containers', 'State', 'Currency', 'Ocean freight', 'Incentive', 'Buy'].map((label) => ({ label, group: '' })), rowKinds: flat.map(() => 'row' as const),
    rows: flat.map((r) => [r.ref, r.customer, r.line ?? '', laneOf(r), boxesOf(r), r.closed ? `Closed ${dayWord(r.closed)}` : 'Open', r.cur, v(ocean(r)), v(r.inc), v(r.buy)]) })
  if (!list.length) return <Card><p className="p-5 text-[14px]">Every booking has its sell and its buy.</p></Card>
  return <>
    <p className="bk-note bk-note-warn !p-3 text-[13.5px]" data-testid="missing-note">{plural(list.length, 'booking')} {list.length === 1 ? 'has' : 'have'} no sell or no buy.{closed > 0 && ` ${closed} of them ${closed === 1 ? 'is' : 'are'} closed, so ${closed === 1 ? 'its' : 'their'} profit is not counted yet.`}</p>
    <Card title={<span>Type the missing rates<span className="ml-2 text-[12.5px] font-normal text-text-muted">per container · closed bookings first</span></span>} right={<FileButtons spec={spec} file="Rates missing" />}>
      <div className="cf-table"><table className="oex-table keep rp-miss" data-testid="missing-table"><thead><tr>{['Booking', 'Line', 'Route', 'Containers', 'State'].map((h, i) => <th key={h} scope="col" className={i ? 'wide' : undefined}>{h}</th>)}{['Ocean freight', 'Incentive', 'Buy'].map((h) => <th key={h} scope="col" className="r">{h}</th>)}<th scope="col" aria-label="Save" /></tr></thead>
        <tbody>{shown.map((l) => <MissingBooking key={l[0].id} l={l} read={read} />)}</tbody></table></div>
      {list.length > 25 && <p className="cf-foot"><button type="button" className="oex-link" onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button></p>}
      <p className="cf-foot">A buy can be typed only while it is blank. A saved buy shows a lock and cannot be changed by anyone.</p>
    </Card>
  </>
}
function MissingBooking({ l, read }: { l: RateRow[]; read: () => Promise<boolean> }) {
  const [t, setT] = useState<Typed>({}), [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState(''), b = l[0]
  const known = l.filter((r) => r.teu && r.n > 0), type = (box: string, k: 'ocean' | 'incentive' | 'buy', v: string) => { setBad(''); setAsk(false); setT((x) => ({ ...x, [box]: { ...x[box], [k]: v } })) }
  // an NVOCC booking has one ocean freight and one incentive for every container type: typed on the first line, sent for all
  const src = (r: RateRow, k: 'ocean' | 'incentive') => t[b.nv ? known[0].box : r.box]?.[k]
  const rows = known.map((r) => { const o: Record<string, string | number> = { box: r.box }, put = (k: 'ocean' | 'incentive' | 'buy', v?: string) => { if (v !== undefined && v !== '') o[k] = Number(v) }; put('ocean', src(r, 'ocean')); put('incentive', src(r, 'incentive')); if (!r.buy) put('buy', t[r.box]?.buy); return o }).filter((o) => Object.keys(o).length > 1)
  const buys = known.flatMap((r) => { const v = Number(t[r.box]?.buy || 0); return !r.buy && v > 0 ? [{ type: sizeShown(r.box), cur: r.buy_cur, buy: v }] : [] })
  const save = async () => {
    setBusy(true); setBad('')
    const { error } = await supabase.rpc('rates_fill', { p_id: b.id, p_nv: b.nv, p_rows: rows, p_ver: b.ver })
    setBusy(false); setAsk(false)
    if (error) { setBad(error.message); return }
    toastOk(`Rates of ${b.ref} saved`); setT({}); window.dispatchEvent(new Event('rks-rates-saved')); await read()
  }
  const press = () => {
    if (rows.some((o) => Object.values(o).some((v) => typeof v === 'number' && !(v >= 0)))) { setBad('A rate cannot be less than zero.'); return }
    if (known.some((r) => Number(src(r, 'incentive') || 0) > 0 && !(Number(src(r, 'ocean') ?? '') > 0) && !r.sell)) { setBad('Type the ocean freight as well as the incentive.'); return }
    if (buys.length) setAsk(true); else void save()
  }
  return <>
    {l.map((r, i) => { const ok = !!r.teu && r.n > 0, first = known[0] === r, same = b.nv && !first, was = { ocean: r.sell === null ? '' : String(Math.round((r.sell - (r.inc ?? 0)) * 100) / 100), incentive: r.inc === null ? '' : String(r.inc) }
      const box = (k: 'ocean' | 'incentive' | 'buy', label: string) => <TextInput type="number" inputMode="decimal" min={0} step="any" className={`rp-in !w-[104px] text-right ${k !== 'incentive' && !(k === 'ocean' ? r.sell : r.buy) ? 'miss' : ''}`} aria-label={`${label} of ${b.ref}, ${sizeShown(r.box)}`} placeholder="—" disabled={busy} value={(k === 'buy' ? t[r.box]?.buy : t[r.box]?.[k] ?? was[k]) ?? ''} onChange={(e) => type(r.box, k, e.target.value)} />
      return <tr key={r.box} className={i ? 'more' : undefined} data-booking={b.ref}>
        <td>{i === 0 && <><Link className="oex-link" to={bkTo(b)}>{b.ref}</Link><span className="rp-sub" style={{ whiteSpace: 'normal', maxWidth: 190 }}>{b.customer || 'Customer not set'}<span className="rp-narrow">{lineOf(b)} · {laneOf(b)} · {b.closed ? 'Closed' : 'Open'}</span></span></>}<span className="rp-sub rp-narrow">{ok ? boxesOf(r) : 'Type not set'}</span></td>
        <td className="wide">{i === 0 && lineOf(r)}</td><td className="cf-wrap wide">{i === 0 && laneOf(r)}</td><td className="wide">{ok ? boxesOf(r) : 'Type not set'}</td><td className="wide">{i === 0 && <State r={r} />}</td>
        {!ok ? <td colSpan={3} className="r"><Link className="oex-link" to={bkTo(b)}>Set the containers on the booking first ›</Link></td> : <>
          <td className="r">{same ? <span className="oex-mut">same</span> : <>{box('ocean', 'Ocean freight')}{r.cur !== 'USD' && <span className="rp-sub">{r.cur}</span>}</>}</td><td className="r">{same ? <span className="oex-mut">same</span> : box('incentive', 'Incentive')}</td>
          <td className="r">{r.buy ? <span className="rp-lock" title="Saved and locked">{num(r.buy)} <Lock size={13} aria-label="Locked" /></span> : box('buy', 'Buy')}{r.buy_cur !== 'USD' && <span className="rp-sub">{r.buy_cur}</span>}</td></>}
        <td className="r">{i === 0 && known.length > 0 && <button type="button" className="ops-btn" disabled={busy || ask || !rows.length} onClick={press}>{busy ? 'Saving' : 'Save'}</button>}</td></tr> })}
    {(ask || bad) && <tr className="ask"><td colSpan={9}>{bad ? <p className="oex-err !mt-0" role="alert">{bad}</p> : <LockAsk buys={buys} busy={busy} onYes={() => void save()} onNo={() => setAsk(false)} />}</td></tr>}
  </>
}

/* ── quote helper ── */
function Helper({ d, pick, set, read }: { d: RatesBoard; pick: Pick3; set: SetPick; read: () => Promise<boolean> }) {
  const [target, setTarget] = useState<string | null>(null), [typedInc, setInc] = useState<{ of: string; v: string } | null>(null), [busy, setBusy] = useState(false)
  const saved = d.target_margin, t = target ?? (saved === null ? '' : String(saved)), margin = t === '' || !(Number(t) >= 0) ? null : Number(t), of = `${pick.pol}|${pick.pod}|${pick.cust}`
  const last = quoteOf(d.rows, pick, null, null, d.usd).last, inc = typedInc?.of === of ? typedInc.v : last?.inc ? String(last.inc) : '', q = quoteOf(d.rows, pick, margin, Number(inc) > 0 ? Number(inc) : 0, d.usd)
  const ready = pick.pol && pick.pod, [low, next] = q.lines, sells = q.lines.flatMap((l) => (l.sell === null ? [] : [l.sell])), dirty = margin !== null && margin !== saved
  const words = `${nameOf(d.rows, pick, 'pol')} to ${nameOf(d.rows, pick, 'pod')}`
  const keep = async () => { setBusy(true); const { error } = await supabase.rpc('admin_figure_save', { p_key: 'target_margin', p_scope: '', p_value: margin }); setBusy(false); if (error) { toastError(error.message); return } toastOk('Target margin saved'); await read(); setTarget(null) }
  const copy = async (l: { line: string; sell: number | null }) => { try { await navigator.clipboard.writeText(quoteText(nameOf(d.rows, pick, 'pol'), nameOf(d.rows, pick, 'pod'), { line: l.line, sell: l.sell! })); toastOk('Quote copied') } catch { toastError('The quote could not be copied. Select the figure and copy it.') } }
  return <>
    <Card title="Quote helper"><Pickers rows={d.rows} pick={pick} set={set} four>
      <label><span className="oex-lab">Target margin, USD per TEU</span><TextInput type="number" inputMode="decimal" min={0} step="any" value={t} placeholder="Not set" data-testid="target" onChange={(e) => setTarget(e.target.value)} /></label>
      <label><span className="oex-lab">Incentive, USD per TEU</span><TextInput type="number" inputMode="decimal" min={0} step="any" value={inc} placeholder="None" data-testid="quote-inc" onChange={(e) => setInc({ of, v: e.target.value })} /></label></Pickers>
      <p className="cf-foot" style={{ paddingTop: 8 }}>{dirty ? <>Used for this quote only. <button type="button" className="oex-link" disabled={busy} onClick={() => void keep()}>{busy ? 'Saving' : 'Keep as our target margin'}</button></> : saved === null ? 'Type a target margin; it is kept for every Admin once you save it.' : 'Our target margin, kept for every Admin.'} The incentive starts from the last one on this lane and is seen by Admins only.</p></Card>
    {!ready ? <Card><p className="p-5 text-[14px] text-text-muted" data-testid="quote-empty">Pick a POL and a POD to see the buy of each line there.</p></Card> : <>
      <div className="cf-row cf-3" data-testid="quote-cards">
        <FigCard label={pick.cust ? 'Last sell to this customer' : 'Last sell to the customer'} value={q.last ? `USD ${num(q.last.sell)}` : null} blank={pick.cust ? 'None on this lane' : 'Pick a customer'} sub={q.last ? `${q.last.row.ref} · ${lineOf(q.last.row)}${q.last.inc ? `, incl. incentive ${num(q.last.inc)}` : ''}` : ''} to={q.last ? bkTo(q.last.row) : undefined} open="Open booking" testId="q-last" />
        <FigCard label="Lowest buy on this lane now" value={low ? `USD ${num(low.buy)}` : null} blank="No buy yet" sub={low ? `${low.line}${next ? `; next ${next.line} ${num(next.buy)}` : ''}` : ''} testId="q-low" />
        <FigCard label="Quote at target margin" value={sells.length ? `USD ${num(Math.min(...sells))}${Math.max(...sells) > Math.min(...sells) ? ` to ${num(Math.max(...sells))}` : ''}` : null} blank={low ? 'Type a target margin' : 'No buy yet'} sub={sells.length > 1 ? 'Final sell per TEU, depends on the line' : sells.length ? 'Final sell per TEU' : ''} testId="q-sell" />
      </div>
      <FigTable title="Line by line" testId="quote-lines" total={false} period={[words, `Target margin USD ${margin ?? 0} per TEU`, 'USD per TEU, for Admins only']} rows={q.lines} id={(l) => l.line} empty="No booking on this lane has a buy yet." note={`${words}. USD per TEU.${rupees(q.lines.map((l) => l.row), d.usd)}`} cols={[
        { head: 'Line', v: (l) => l.line, strong: true }, { head: 'Latest buy', num: true, v: (l) => l.buy, fmt: num }, { head: 'From booking', v: (l) => l.row.ref, show: (l) => <Link className="oex-link" to={bkTo(l.row)}>{l.row.ref}</Link> }, { head: 'ETD', v: (l) => dayOf(l.row), file: (l) => (l.row.etd ? dayWord(l.row.etd) : ''), show: (l) => (l.row.etd ? dayWord(l.row.etd) : 'Not set') },
        { head: 'Ocean freight at target', num: true, v: (l) => l.ocean, fmt: num }, { head: Number(inc) > 0 ? `Final sell, incentive ${num(Number(inc))}` : 'Final sell', num: true, strong: true, v: (l) => l.sell, fmt: num },
        { head: 'Quote', v: () => '', show: (l) => <span className="inline-flex flex-wrap justify-end gap-2"><button type="button" className="ops-btn" disabled={l.sell === null} onClick={() => void copy(l)}><Copy size={14} aria-hidden="true" /> Copy quote</button>{l.sell !== null && <Link className="ops-btn ops-btn-primary no-underline" to={quickTo(d.rows, pick, l)} data-testid="quote-book">Make quick booking</Link>}</span> }]}
        foot="Ocean freight at target = buy + target margin. Final sell = ocean freight + incentive. A copied quote holds the final sell only." />
      {pick.cust && <p className="text-[13px] text-text-muted"><Link className="oex-link" to={`/rates?pol=${pick.pol}&pod=${pick.pod}&customer=${encodeURIComponent(pick.cust)}`}>Every rate we did for {nameOf(d.rows, pick, 'cust')} on this lane ›</Link></p>}
    </>}
  </>
}
