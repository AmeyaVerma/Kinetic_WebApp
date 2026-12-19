import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CsvButton } from '../../../components/ui/CsvButton'
import { useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { lossLabel } from '../../../lib/enquiries'
import {
  avg, concentration, customerKey, customerRhythm, funnel, givenPerMonth, gpBy, inPeriod, istToday, laneKey, monthOf, movers, pct, priorPeriod,
  shareOfWallet, sourceLabel, speed, volume, bookingDay, dayN, type Period, type SBooking,
} from './klStrategy'
import { Bars, Errors, Section, Tbl, Tile, dash, money, signed, useStrategy } from './StrategyUi'

/**
 * Strategy dashboard, the first tab of Kinetic Reports (19 Dec, "Build it like this"). Tiles for volume, speed and the fleet,
 * a funnel from enquiry to booking and the top movers. Admin sees win rate, share of wallet and GP per box; staff see volume,
 * speed and fleet numbers only. Every tile's bookings are listed under "Bookings behind these numbers". No sales owner.
 */
type Range = 'fy' | 'last3' | 'month' | 'lastmonth' | 'custom'
export function fyStart(today: string) { const y = Number(today.slice(0, 4)); return Number(today.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01` }
const endOfMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
export function periodOf(range: Range, today: string, from: string, to: string): Period {
  const m = today.slice(0, 7)
  if (range === 'fy') return { from: fyStart(today), to: today }
  if (range === 'month') return { from: `${m}-01`, to: today }
  if (range === 'lastmonth') { const p = priorPeriod({ from: `${m}-01`, to: `${m}-01` }).from.slice(0, 7); return { from: `${p}-01`, to: endOfMonth(p) } }
  if (range === 'custom' && from && to) return { from: `${from}-01`, to: endOfMonth(to) }
  return { from: new Date((dayN(today) - 91) * 86_400_000).toISOString().slice(0, 10), to: today }
}

export function StrategyDashboard() {
  const admin = useIsAdminView()
  const { data, reload } = useStrategy(admin)
  const today = istToday()
  const [range, setRange] = useState<Range>('fy')
  const [mFrom, setMFrom] = useState(''); const [mTo, setMTo] = useState('')
  const [dir, setDir] = useState<'' | 'Export' | 'Import' | 'Cross trade'>('')
  const [lane, setLane] = useState(''); const [cust, setCust] = useState(''); const [agent, setAgent] = useState(''); const [line, setLine] = useState('')
  const [showList, setShowList] = useState(false)
  const period = periodOf(range, today, mFrom, mTo)
  const agentName = useMemo(() => new Map((data?.agents ?? []).map((a) => [a.id, a.name])), [data])

  const filtered = useMemo(() => (data?.bookings ?? []).filter((b) => {
    if (dir === 'Cross trade' ? !b.crossTrade : dir && (b.crossTrade || b.direction !== dir)) return false
    if (lane && laneKey(b) !== lane) return false
    if (cust && customerKey(b) !== cust) return false
    if (agent && ![b.canvassAgentId, b.originAgentId, b.podAgentId].includes(agent)) return false
    if (line && (b.line ?? '') !== line) return false
    return true
  }), [data, dir, lane, cust, agent, line])
  const inP = useMemo(() => filtered.filter((b) => inPeriod(bookingDay(b), period)), [filtered, period])
  const before = useMemo(() => filtered.filter((b) => inPeriod(bookingDay(b), priorPeriod(period))), [filtered, period])

  if (!data) return <p className="text-fs-body text-text-muted">Reading bookings, boxes and enquiries…</p>

  const v = volume(inP), vb = volume(before)
  const sp = speed(inP)
  const xt = pct(inP.filter((b) => b.crossTrade).length, inP.length)
  const idleLong = data.idleNow.filter((i) => i.days >= data.idleLimit.days).length
  const turnsIn = data.turns.filter((t) => inPeriod(t.backOn, period))
  const turnAvg = avg(turnsIn.map((t) => t.days))
  const overNow = data.dnd.filter((r) => r.over > 0 && !r.clockEnd)
  const enq = data.enquiries.filter((e) => inPeriod(e.date, period) && (!lane || laneKey({ pol: e.pol, pod: e.pod }) === lane) && (!cust || (e.customerId ?? `name:${e.customer.toUpperCase()}`) === cust) && (!agent || e.agentId === agent))
  const f = funnel(enq, inP.length)
  // share of wallet across customers that have a capacity set
  const rhythm = customerRhythm(filtered, today)
  let given = 0, cap = 0
  for (const c of rhythm) {
    const k = c.partyId ? data.capacity.get(c.partyId) : null
    if (!k) continue
    cap += k
    given += givenPerMonth(filtered.filter((b) => customerKey(b) === c.key), today) ?? 0
  }
  const sow = shareOfWallet(given, cap)
  const gp = admin ? gpBy(inP, data.charges, () => 'all') : []
  const conc = concentration(inP)
  const lanes = [...new Set((data.bookings).map(laneKey))].sort()
  const custs = [...new Map(data.bookings.map((b) => [customerKey(b), b.partyName || 'Not named'])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const lines = [...new Set(data.bookings.map((b) => b.line).filter((x): x is string => !!x))].sort()
  const usedAgents = [...new Set(data.bookings.flatMap((b) => [b.canvassAgentId, b.originAgentId, b.podAgentId]).filter((x): x is string => !!x))]
  const mv = (by: (b: SBooking) => { key: string; label: string } | null) => movers(filtered, period, by)
  const mvC = mv((b) => ({ key: customerKey(b), label: b.partyName || 'Not named' }))
  const mvL = mv((b) => ({ key: laneKey(b), label: laneKey(b) }))
  const mvA = mv((b) => { const a = b.canvassAgentId ?? (b.direction === 'Import' ? b.originAgentId : b.podAgentId); return a ? { key: a, label: agentName.get(a) ?? 'Agent' } : null })
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text'
  const change = (a: number, b: number) => (b ? `${signed(a - b)} against the period before` : 'nothing in the period before')

  return (
    <div className="space-y-4" data-testid="kl-strategy-dashboard">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Period" className={sel} value={range} onChange={(e) => setRange(e.target.value as Range)}>
          <option value="fy">This financial year</option><option value="last3">Last 3 months</option><option value="month">This month</option><option value="lastmonth">Last month</option><option value="custom">Months I pick</option>
        </select>
        {range === 'custom' && <>
          <input type="month" aria-label="From month" className={sel} value={mFrom} onChange={(e) => setMFrom(e.target.value)} />
          <input type="month" aria-label="To month" className={sel} value={mTo} onChange={(e) => setMTo(e.target.value)} />
        </>}
        <select aria-label="Direction" className={sel} value={dir} onChange={(e) => setDir(e.target.value as typeof dir)}>
          <option value="">Export, import and cross trade</option><option value="Export">Export</option><option value="Import">Import</option><option value="Cross trade">Cross trade</option>
        </select>
        <select aria-label="Lane" className={sel} value={lane} onChange={(e) => setLane(e.target.value)}><option value="">All lanes</option>{lanes.map((l) => <option key={l}>{l}</option>)}</select>
        <select aria-label="Customer" className={sel} value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All customers</option>{custs.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
        <select aria-label="Agent" className={sel} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>{usedAgents.map((a) => <option key={a} value={a}>{agentName.get(a) ?? 'Agent'}</option>)}</select>
        <select aria-label="Line" className={sel} value={line} onChange={(e) => setLine(e.target.value)}><option value="">All lines</option>{lines.map((l) => <option key={l}>{l}</option>)}</select>
        <button type="button" className="rounded-btn border border-border px-3 py-1.5 text-fs-caption text-text-2 hover:bg-surface-head" onClick={reload}>Read again</button>
        <span className="text-fs-caption text-text-muted">{period.from} to {period.to}. A booking counts in the month it sails (ETD), else its booking date.</span>
      </div>
      <Errors list={data.errors} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Tile label="Bookings" value={v.bookings} sub={change(v.bookings, vb.bookings)} />
        <Tile label="Boxes" value={v.boxes} sub={change(v.boxes, vb.boxes)} />
        <Tile label="TEU" value={v.teu} sub={change(v.teu, vb.teu)} />
        <Tile label="Cross trade share" value={dash(xt, '%')} sub="of bookings" />
        <Tile label="Carrier confirmation" value={dash(sp.confirmLag, ' h')} sub={sp.confirmLagN ? `median of ${sp.confirmLagN} bookings` : 'request and confirmation times not entered yet'} />
        <Tile label="Booking copy to customer" value={dash(sp.copyTurn, ' h')} sub={sp.copyTurnN ? `median of ${sp.copyTurnN} bookings` : 'copy-sent times not entered yet'} />
        <Tile label="Idle boxes" value={idleLong} sub={`empty ${data.idleLimit.days} days or more today`} to="/fleet?view=board" tone={idleLong ? 'warn' : undefined} />
        <Tile label="Box turn time" value={dash(turnAvg, ' days')} sub={turnsIn.length ? `${turnsIn.length} turns back in this period` : 'no box came back in this period'} to="/fleet?view=board" />
        <Tile label="Detention running now" value={overNow.length} sub={overNow.length ? `boxes past free days, ${new Set(overNow.map((r) => r.bookingId)).size} bookings` : 'no box is past its free days'} to="/free-days" tone={overNow.length ? 'warn' : 'good'} />
        <Tile label="Top customer share" value={dash(conc.top1, '%')} sub={`top 5: ${dash(conc.top5, '%')} of boxes`} />
        {admin && <Tile admin label="Win rate" value={dash(f.winRate, '%')} sub={f.won + f.lost ? `${f.won} won, ${f.lost} lost` : 'no decided enquiries yet'} to="/enquiries" />}
        {admin && <Tile admin label="Share of wallet" value={dash(sow, '%')} sub={cap ? `${Math.round(given)} of ${cap} boxes a month` : 'no customer capacity entered yet'} />}
        {admin && gp.map((g) => <Tile key={g.currency} admin label={`GP per box (${g.currency})`} value={g.gpPerBox == null ? '—' : money(g.gpPerBox, g.currency)} sub={`${g.boxes} boxes with rates`} />)}
        {admin && !gp.length && <Tile admin label="GP per box" value="—" sub="no rates on these bookings yet" />}
      </div>

      {admin && (
        <Section title="From enquiry to booking" admin note="Enquiries by enquiry date; bookings by sailing date. Enquiries are Admin only.">
          <div className="grid grid-cols-2 gap-3 px-5 pb-4 sm:grid-cols-5">
            <Tile label="Enquiries" value={f.enquiries} />
            <Tile label="Still open" value={f.open} />
            <Tile label="Won" value={f.won} />
            <Tile label="Lost" value={f.lost} sub={f.priceGap != null ? `rate losses: we were ${f.priceGap}% above` : undefined} />
            <Tile label="Bookings" value={f.bookings} sub={f.requotes != null ? `${f.requotes} quotes per won enquiry` : undefined} />
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div><p className="px-5 pb-2 text-fs-caption font-semibold text-text-2">Why we lost</p><Bars rows={f.reasons.map((r) => ({ label: lossLabel(r.reason) || r.reason, n: r.n }))} /></div>
            <div><p className="px-5 pb-2 text-fs-caption font-semibold text-text-2">Lost to</p><Bars rows={f.lostTo.map((r) => ({ label: r.name, n: r.n }))} /></div>
            <div><p className="px-5 pb-2 text-fs-caption font-semibold text-text-2">Where enquiries came from</p><Bars rows={f.sources.map((r) => ({ label: sourceLabel(r.source), n: r.n }))} /></div>
          </div>
        </Section>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        {[{ t: 'Customers', m: mvC }, { t: 'Lanes', m: mvL }, { t: 'Agents', m: mvA }].map(({ t, m }) => (
          <Section key={t} title={`${t} moving up and down`} note="Boxes this period against the same length of time before it.">
            <Tbl head={[t.slice(0, -1), 'Now', 'Before', 'Change']} right={[1, 2, 3]} empty="No change to show."
              rows={[...m.up, ...m.down].map((x) => [x.label, x.now, x.before, <span className={x.change > 0 ? 'text-chip-delivered-fg' : 'text-chip-hold-fg'}>{signed(x.change)}</span>])} />
          </Section>
        ))}
      </div>

      <Section title={`Bookings behind these numbers (${inP.length})`}
        action={<div className="flex gap-2"><button type="button" className="rounded-btn border border-border px-3 py-1 text-fs-caption text-text-2 hover:bg-surface-head" onClick={() => setShowList((x) => !x)}>{showList ? 'Hide' : 'Show'}</button>
          <CsvButton filename="strategy-bookings" label="CSV" rows={inP.map((b) => ({ Booking: b.ref, Month: monthOf(bookingDay(b)), Direction: b.crossTrade ? 'Cross trade' : b.direction, Customer: b.partyName, Lane: laneKey(b), Boxes: b.boxes, TEU: b.teu, Line: b.line ?? '' }))} /></div>}>
        {showList && <Tbl head={['Booking', 'Sails', 'Customer', 'Lane', 'Boxes', 'TEU']} right={[4, 5]}
          rows={inP.map((b) => [<Link className="text-accent hover:underline" to={`/nvocc/${b.ref}`}>{b.ref}</Link>, b.etd ?? '—', b.partyName || 'Not named', laneKey(b), b.boxes, b.teu])} />}
      </Section>
    </div>
  )
}
