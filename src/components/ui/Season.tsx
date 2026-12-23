import { useEffect, useState, type CSSProperties } from 'react'
import { season, type Season } from '../../lib/season'
import './season.css'

/** The season now. A tab left open changes over by itself: looked at every ten minutes and whenever the tab is shown. */
export function useSeason(): Season | null {
  const [now, setNow] = useState(season)
  useEffect(() => {
    const look = () => setNow(season())
    const t = setInterval(look, 600_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [])
  return now
}

const BURSTS = [{ x: 14, y: 30, r: 58, d: 0 }, { x: 82, y: 24, r: 74, d: 1.1 }, { x: 64, y: 46, r: 44, d: 2.2 }, { x: 34, y: 16, r: 50, d: 3.1 }]
const RAYS = Array.from({ length: 16 }, (_, i) => { const a = (i * Math.PI) / 8, k = i % 2 ? 34 : 46; return { x: Math.cos(a), y: Math.sin(a), k } })

/** Snow (Christmas) or small fireworks (New Year), with a string of lights along `lightsAt` px. Decoration only: drawn in CSS and SVG, nothing to
 *  download or press, hidden from screen readers and print, still under "Reduce motion". Put it in a positioned box; it fills it. */
export function SeasonSky({ lightsAt, className = '' }: { lightsAt?: number; className?: string }) {
  const s = useSeason()
  if (!s) return null
  return (
    <div className={`sx sx-${s} ${className}`} aria-hidden="true" data-testid="season-sky">
      {s === 'christmas' ? <><div className="sx-snow" /><div className="sx-snow sx-snow-near" /></> : BURSTS.map((b, i) => (
        <svg key={i} viewBox="-50 -50 100 100" className={`sx-burst sx-burst-${i % 2}`} style={{ left: `${b.x}%`, top: `${b.y}%`, width: b.r * 2, height: b.r * 2, margin: -b.r, '--d': `${b.d}s` } as CSSProperties}>
          {RAYS.map((r, k) => <line key={k} x1={r.x * r.k * 0.5} y1={r.y * r.k * 0.5} x2={r.x * r.k} y2={r.y * r.k} />)}
          {RAYS.map((r, k) => <circle key={`c${k}`} cx={r.x * (r.k + 3)} cy={r.y * (r.k + 3)} r="1.3" />)}
        </svg>
      ))}
      {lightsAt !== undefined && <div className="sx-lights" style={{ top: lightsAt }}><i /><i /></div>}
    </div>
  )
}

/** A small Santa hat on the corner of the company logo in the top bar (Christmas only). `left` is where on the logo it sits. */
export function SeasonHat({ left }: { left: string }) {
  return useSeason() === 'christmas' ? <svg viewBox="0 0 24 18" className="sx-hat" style={{ left }} aria-hidden="true"><HatShape /></svg> : null
}
function HatShape() {
  return <><path d="M4 13 C5 5 11 1 17 3 C20 4 21 7 21 9 C19 7 17.5 7 17 8 L18.5 13 Z" fill="#E23B3B" /><rect x="2.5" y="12" width="17.5" height="4.5" rx="2.2" fill="#fff" /><circle cx="21" cy="10" r="2.3" fill="#fff" /></>
}

const wire = (n: number, at: (t: number) => [number, number]) => Array.from({ length: n }, (_, i) => at((i + 0.5) / n))
/** Lights on the loading ship (from the funnel to a small tree on the boxes) or along the truck's containers, with a hat on its cab. */
export function SeasonDeck({ kind }: { kind: 'ship' | 'truck' }) {
  const s = useSeason()
  if (!s) return null
  const pts = kind === 'ship' ? wire(9, (t) => [(1 - t) ** 2 * 57 + 2 * t * (1 - t) * 120 + t * t * 183, (1 - t) ** 2 * 17 + 2 * t * (1 - t) * 24 + t * t * 18]) : wire(12, (t) => [34 + t * 126, 36.5 + Math.abs(Math.sin(t * Math.PI * 4)) * 4])
  return (
    <g className={`sx-deck sx-${s}`}>
      {kind === 'ship' ? <path d="M57 17 Q120 24 183 18" className="sx-wire" /> : <path d="M34 36 q15.75 9 31.5 0 q15.75 9 31.5 0 q15.75 9 31.5 0 q15.75 9 31.5 0" className="sx-wire" />}
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y + 1.2} r="1.7" className={`sx-b sx-b${i % 4}`} />)}
      {kind === 'ship' && (s === 'christmas'
        ? <g><rect x="181.8" y="32.5" width="2.4" height="3.5" fill="#8A5A34" /><path d="M183 18 L189 25.5 H186.5 L191 33 H175 L179.5 25.5 H177 Z" fill="#1F9D61" /><circle cx="183" cy="18" r="2" className="sx-star" /></g>
        : <g><path d="M183 36 V17" className="sx-wire" /><path d="M183 12.5 l1.5 3.2 3.5 .4 -2.6 2.4 .7 3.5 -3.1 -1.7 -3.1 1.7 .7 -3.5 -2.6 -2.4 3.5 -.4 Z" className="sx-star" /></g>)}
      {kind === 'truck' && s === 'christmas' && <g transform="translate(169 24.5) scale(.95)"><HatShape /></g>}
    </g>
  )
}
