import { useEffect, useMemo, useRef, useState } from 'react'
import { dayWord } from '../../lib/companyFigures'
import { ticksOf, type TrendLine } from '../../lib/ratesBoard'

/**
 * January change 17: buy per TEU over time, one line for each shipping line. Hue follows the line's place in `all` (every line of the company), so a line
 * keeps its colour whatever POL is picked. Pointing at the chart reads every booking of the nearest day; the same figures stand in the files.
 */
export const MAX_LINES = 8
const H = 260, TOP = 14, BOTTOM = 30, LEFT = 52
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
export function BuyTrend({ lines, hue }: { lines: TrendLine[]; hue: (name: string) => number }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(900), [at, setAt] = useState<string | null>(null)
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(Math.max(280, el.clientWidth))); o.observe(el); setW(Math.max(280, el.clientWidth)); return () => o.disconnect() }, [])
  const named = lines.length <= 4 && w > 620, right = named ? 150 : 18
  const g = useMemo(() => {
    const days = [...new Set(lines.flatMap((l) => l.pts.map((p) => p.day)))].sort(), vs = lines.flatMap((l) => l.pts.map((p) => p.v)), ticks = ticksOf(Math.min(...vs), Math.max(...vs))
    const a = ms(days[0]), b = ms(days[days.length - 1]), pad = a === b ? 86_400_000 * 15 : (b - a) * 0.02, x0 = a - pad, x1 = b + pad, lo = ticks[0], hi = ticks[ticks.length - 1]
    const x = (d: number) => LEFT + ((d - x0) / (x1 - x0)) * (w - LEFT - right), y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - BOTTOM)
    const months: { x: number; t: string }[] = []
    for (let d = new Date(Date.UTC(new Date(x0).getUTCFullYear(), new Date(x0).getUTCMonth(), 1)); d.getTime() <= x1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) { const at2 = Math.max(x(d.getTime()), LEFT); const t = `${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`; if (months.length && at2 - months[months.length - 1].x < 52) { if (months[months.length - 1].x === LEFT) months[months.length - 1] = { x: at2, t }; continue } months.push({ x: at2, t }) }
    // names at the ends, pushed apart so none covers another
    const ends = lines.map((l) => ({ l, y: y(l.pts[l.pts.length - 1].v), x: x(ms(l.pts[l.pts.length - 1].day)) })).sort((p, q) => p.y - q.y)
    ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 16) e.y = ends[i - 1].y + 16 })
    return { days, ticks, x, y, months, ends }
  }, [lines, w, right])
  const near = (px: number) => g.days.reduce((a, d) => (Math.abs(g.x(ms(d)) - px) < Math.abs(g.x(ms(a)) - px) ? d : a), g.days[0])
  const now = at ? lines.flatMap((l) => l.pts.filter((p) => p.day === at).map((p) => ({ l, p }))).sort((a, b) => b.p.v - a.p.v) : [], tx = at ? g.x(ms(at)) : 0
  const step = (n: number) => setAt((d) => g.days[Math.min(g.days.length - 1, Math.max(0, (d ? g.days.indexOf(d) : n > 0 ? -1 : g.days.length) + n))])
  return <div className="bt" data-testid="buy-trend">
    {lines.length > 1 && <ul className="bt-key">{lines.map((l) => <li key={l.name}><i className={`bt-${hue(l.name)}`} aria-hidden="true" />{l.name}</li>)}</ul>}
    <div ref={box} className="relative">
      <svg width={w} height={H} role="img" tabIndex={0} aria-label={`Buy per TEU by ETD: ${lines.map((l) => `${l.name}, last USD ${num(l.pts[l.pts.length - 1].v)}`).join('; ')}. Left and right arrows read each day.`}
        onPointerMove={(e) => setAt(near(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerDown={(e) => setAt(near(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setAt(null) }} onBlur={() => setAt(null)}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1) } else if (e.key === 'Escape') setAt(null) }}>
        {g.ticks.map((t) => <g key={t}><line className="bt-grid" x1={LEFT} x2={w - right} y1={g.y(t)} y2={g.y(t)} /><text className="bt-ax" x={LEFT - 8} y={g.y(t) + 4} textAnchor="end">{num(t)}</text></g>)}
        {g.months.map((m) => <text key={m.t} className="bt-ax" x={m.x} y={H - 8}>{m.t}</text>)}
        {at && <line className="bt-cross" x1={tx} x2={tx} y1={TOP} y2={H - BOTTOM} />}
        {lines.map((l) => <g key={l.name} className={`bt-${hue(l.name)}`}><polyline className="bt-line" points={l.pts.map((p) => `${g.x(ms(p.day))},${g.y(p.v)}`).join(' ')} />
          {l.pts.map((p) => <circle key={p.day} className="bt-dot" cx={g.x(ms(p.day))} cy={g.y(p.v)} r={p.day === at ? 6 : 4} />)}</g>)}
        {named && g.ends.map((e) => <text key={e.l.name} className="bt-end" x={e.x + 12} y={e.y + 4}>{e.l.name.length > 14 ? `${e.l.name.slice(0, 13)}…` : e.l.name} {num(Math.round(e.l.pts[e.l.pts.length - 1].v))}</text>)}
      </svg>
      {at && <div className="bt-tip" role="status" style={tx > w / 2 ? { right: w - tx + 12 } : { left: tx + 12 }}><b>{dayWord(at)}</b>{now.map(({ l, p }) => <span key={l.name}><i className={`bt-${hue(l.name)}`} aria-hidden="true" /><strong>USD {num(p.v)}</strong> {l.name}<small>{p.refs.join(', ')}</small></span>)}</div>}
    </div>
  </div>
}
