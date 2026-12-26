import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { inrShort } from '../../../lib/companyReport'
import { paidIn, ymWord, type Mis, type MisMonth } from '../../../lib/misReport'

/**
 * Charts of the MIS tab, drawn at the size they stand in so the words never shrink on a phone. Every bar tells its figure on hover and with the keyboard;
 * each card also has the same figures as a table. Colours: mis.css.
 */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return
    const o = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width))); o.observe(el); setW(Math.floor(el.getBoundingClientRect().width))
    return () => o.disconnect()
  }, [])
  return [ref, w]
}
const up = (x: number, y: number, w: number, h: number) => (h <= 0.5 ? `M${x},${y + h}h${w}` : `M${x},${y + h}V${y + Math.min(4, h)}q0,${-Math.min(4, h)} 4,${-Math.min(4, h)}H${x + w - 4}q4,0 4,${Math.min(4, h)}V${y + h}Z`)

interface Tip { x: number; y: number; body: ReactNode }
function Plot({ label, height, children }: { label: string; height: number; children: (w: number, tip: (t: Tip | null) => void) => ReactNode }) {
  const [ref, w] = useWidth(), [t, setT] = useState<Tip | null>(null)
  return <div ref={ref} className="relative" onMouseLeave={() => setT(null)} onKeyDown={(e) => { if (e.key === 'Escape') setT(null) }}>
    {w > 0 ? <svg className="mis-svg" width={w} height={height} role="group" aria-label={label}>{children(w, setT)}</svg> : <div style={{ height }} />}
    {t && <div className="mis-tip" aria-hidden="true" style={{ left: Math.min(Math.max(t.x, 80), Math.max(80, w - 80)), top: t.y - 8 }}>{t.body}</div>}
  </div>
}
const Hit = ({ x, y, w, h, name, tip, at, children }: { x: number; y: number; w: number; h: number; name: string; tip: (t: Tip | null) => void; at: Tip; children?: ReactNode }) =>
  <g tabIndex={0} role="img" aria-label={name} onMouseEnter={() => tip(at)} onFocus={() => tip(at)} onBlur={() => tip(null)}>{children}<rect className="mis-hit" x={x} y={y} width={w} height={h} rx={6} /></g>

export interface Step { name: string; v: number; /** a cost: hangs from the step before */ cost?: boolean }
/** Sales, what it cost, what is left. */
export function stepsOf(m: MisMonth): Step[] {
  if (m.margin === null) return m.salesN ? [{ name: 'Sales', v: m.sales }] : []
  return [{ name: 'Sales', v: m.sales }, { name: 'Lines, vendors', v: -m.buys, cost: true }, { name: 'Margin', v: m.margin }, ...(m.both !== null ? [{ name: 'Office, staff', v: -m.both, cost: true }] : [...(m.office === null ? [] : [{ name: 'Office', v: -m.office, cost: true }]), ...(m.staff === null ? [] : [{ name: 'Staff salaries', v: -m.staff, cost: true }])]),
    ...(m.office === null && !paidIn(m) ? [] : [{ name: paidIn(m) ? 'Left over' : 'Before salaries', v: m.left! }])]
}
export const signed = (v: number) => (v < 0 ? `-${inrShort(-v)}` : inrShort(v))
export function Fall({ steps, label }: { steps: Step[]; label: string }) {
  return <Plot label={label} height={250}>{(W, tip) => {
    const top = 26, bottom = 206
    let run = 0
    const bars = steps.map((s) => { const from = s.cost ? run : 0, to = s.cost ? run + s.v : s.v; run = to; return { ...s, hi: Math.max(from, to), lo: Math.min(from, to), end: to } })
    const max = Math.max(1, ...bars.map((b) => b.hi)), min = Math.min(0, ...bars.map((b) => b.lo)), k = (bottom - top) / (max - min), Y = (v: number) => top + (max - v) * k
    const st = W / steps.length, bw = Math.min(44, st * 0.62)
    // on a phone two amounts side by side would run into each other: the second one stands a line higher
    const at = bars.reduce<number[]>((l, b, i) => { const y = Y(b.hi) - 8; return [...l, i > 0 && st < 66 && Math.abs(y - l[i - 1]) < 13 ? l[i - 1] - 13 : y] }, [])
    return <>
      {bars.map((b, i) => { const x = i * st + st / 2 - bw / 2, y = Y(b.hi), h = Math.max(1.5, (b.hi - b.lo) * k), word = b.name.split(' '), narrow = st < 78
        return <Hit key={b.name} x={i * st + 1} y={top - 22} w={st - 2} h={bottom - top + 60} name={`${b.name} ${signed(b.v)}`} tip={tip} at={{ x: i * st + st / 2, y: y - 14, body: <><b>{signed(b.v)}</b><br />{b.name}</> }}>
          {b.cost || b.v < 0 ? <rect x={x} y={y} width={bw} height={h} rx={3} fill={b.cost ? 'var(--mis-cost)' : 'var(--mis-a2)'} /> : <path d={up(x, y, bw, h)} fill="var(--mis-sales)" />}
          {i < bars.length - 1 && <line x1={x + bw + 2} x2={x + st - 2} y1={Y(b.end)} y2={Y(b.end)} stroke="var(--mis-join)" />}
          <text className="v" x={i * st + st / 2} y={at[i]} textAnchor="middle">{signed(b.v)}</text>
          {narrow && word.length > 1 ? word.map((t, j) => <text key={t} x={i * st + st / 2} y={bottom + 19 + j * 15} textAnchor="middle">{t}</text>) : <text x={i * st + st / 2} y={bottom + 19} textAnchor="middle">{b.name}</text>}
        </Hit> })}
      <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} stroke="var(--mis-base)" />
    </>
  }}</Plot>
}

/** round steps for the axis: 1, 2, 2.5, 5, 10 ... */
export function ticksOf(max: number, n = 4): number[] {
  if (max <= 0) return [0]
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw)!
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}
const unitOf = (max: number) => (max >= 1e7 ? { by: 1e7, word: '₹ crore' } : max >= 1e5 ? { by: 1e5, word: '₹ lakh' } : { by: 1, word: '₹' })
export const trendUnit = (l: MisMonth[]) => unitOf(Math.max(0, ...l.flatMap((m) => [m.sales, m.buys])))
export function Pairs({ months, at, label }: { months: Mis['trend']; at: string; label: string }) {
  const u = trendUnit(months), show = (v: number) => (v / u.by).toLocaleString('en-IN', { maximumFractionDigits: u.by === 1 ? 0 : 1 })
  return <Plot label={label} height={250}>{(W, tip) => {
    const ticks = ticksOf(Math.max(1, ...months.flatMap((m) => [m.sales, m.buys])) / u.by), max = ticks[ticks.length - 1] || 1, top = 22, bottom = 212, L = 10 + Math.max(...ticks.map((t) => t.toLocaleString('en-IN').length)) * 7.5
    const st = (W - L) / months.length, bw = Math.min(22, st * 0.3), Y = (v: number) => bottom - (Math.max(0, v) / u.by / max) * (bottom - top)
    return <>
      {ticks.map((t) => <g key={t} aria-hidden="true"><line x1={L} x2={W} y1={bottom - (t / max) * (bottom - top)} y2={bottom - (t / max) * (bottom - top)} stroke={t ? 'var(--mis-grid)' : 'var(--mis-base)'} /><text x={L - 7} y={bottom - (t / max) * (bottom - top) + 4} textAnchor="end">{t.toLocaleString('en-IN')}</text></g>)}
      {months.map((m, i) => { const x = L + i * st + st / 2, word = ymWord(m.ym, false), sale = m.salesN ? inrShort(m.sales) : 'none', buy = m.buysN ? inrShort(m.buys) : 'not entered'
        return <Hit key={m.ym} x={L + i * st + 1} y={top - 16} w={st - 2} h={bottom - top + 42} name={`${word}: sales ${sale}, lines and vendors ${buy}`} tip={tip} at={{ x, y: Math.min(Y(m.sales), Y(m.buys)), body: <><b>{ymWord(m.ym)}</b><br />Sales {sale}<br />Lines and vendors {buy}</> }}>
          {m.salesN > 0 && <path d={up(x - bw - 1, Y(m.sales), bw, bottom - Y(m.sales))} fill="var(--mis-sales)" />}{m.buysN > 0 && <path d={up(x + 1, Y(m.buys), bw, bottom - Y(m.buys))} fill="var(--mis-cost)" />}
          {m.ym === at && m.salesN > 0 && <text className="v" x={x - bw / 2} y={Y(m.sales) - 7} textAnchor="middle">{show(m.sales)}</text>}
          <text x={x} y={bottom + 20} textAnchor="middle" style={m.ym === at ? { fontWeight: 700, fill: 'var(--text)' } : undefined}>{word.slice(0, 3)}</text>
        </Hit> })}
    </>
  }}</Plot>
}
