import { useEffect, type CSSProperties } from 'react'
import { useScenes, type Scene } from '../../lib/scenes'
import { MTick } from '../ui/motionKit'
import '../ui/shippingScene.css'
import './scenes.css'

const LIFE = 1400, DO_LIFE = 2100 // the lock opens first, then the truck goes
const MOST = 8

/** One small card over the page for 1.4 s. It takes no clicks and is hidden from screen readers: the page's own message says what was saved. */
export function SceneHost() {
  const { scene, at } = useScenes()
  useEffect(() => {
    if (!scene) return
    const t = window.setTimeout(() => useScenes.setState({ scene: null }), scene.kind === 'do' ? DO_LIFE : LIFE)
    return () => window.clearTimeout(t)
  }, [scene, at])
  if (!scene) return null
  return <div key={at} className={`scn ${scene.kind === 'do' ? 'scn-do' : ''}`} aria-hidden="true" data-testid="scene">{scene.kind === 'do' ? <DoOut /> : <Empties s={scene} />}</div>
}

const ribs = (x: number, y: number, w: number, h: number) => Array.from({ length: Math.floor(w / 6) - 1 }, (_, i) => x + ((i + 1) * w) / Math.floor(w / 6)).map((r) => <line key={r} x1={r} x2={r} y1={y + 2} y2={y + h - 2} className="ss-rib" />)

/** The bar at the gate goes up and a truck drives out with its container. */
function DoOut() {
  return (
    <>
      <svg viewBox="0 0 300 92" focusable="false">
        <rect x="272" y="42" width="20" height="38" rx="2" className="ss-hull" /><rect x="276" y="48" width="12" height="9" rx="1.5" className="ss-window" />
        <rect x="268" y="37" width="28" height="6" rx="2" className="ss-c1" />
        <rect x="0" y="80" width="300" height="3" rx="1.5" className="scn-floor" />
        <g className="scn-truck">
          <g>
            <rect x="50" y="34" width="64" height="30" rx="1.5" className="ss-c0" />{ribs(50, 34, 64, 30)}
            <g className="scn-lock"><path d="M75 47 V41 Q75 33 82 33 Q89 33 89 41 V47" className="scn-shackle" /><rect x="70" y="46" width="24" height="17" rx="4" className="ss-c1" /><circle cx="82" cy="53" r="2.4" fill="#fff" /><rect x="81" y="53.5" width="2" height="5" rx="1" fill="#fff" /></g>
            <rect x="48" y="65" width="100" height="4.5" rx="1.5" className="ss-hull" />
            <path d="M119 69 V44 Q119 40 123 40 H136 Q139 40 141 43 L149 55 Q151 58 151 61 V69 Z" className="ss-hull" />
            <path d="M127 45 H135 L142 56 H127 Z" className="ss-window" />
          </g>
          {[62, 78, 134].map((x) => <g key={x}><circle cx={x} cy="73" r="6.6" className="ss-hull" /><circle cx={x} cy="73" r="2.4" className="ss-window" /></g>)}
        </g>
        <rect x="257" y="56" width="7" height="24" rx="1.5" className="ss-hull" />
        <g className="scn-bar">
          <rect x="196" y="58" width="64" height="5" rx="2.5" className="ss-c1" />
          {[204, 220, 236].map((x) => <rect key={x} x={x} y="58" width="7" height="5" className="scn-stripe" />)}
        </g>
        <circle cx="260.5" cy="60.5" r="3.6" className="ss-window" />
      </svg>
      <p className="scn-say">DO released</p>
    </>
  )
}

/** As many containers as were just entered land on a stack (8 at most, the rest as a number); the row fills up, and ends in a tick when the last one is back. */
function Empties({ s }: { s: Extract<Scene, { kind: 'empties' }> }) {
  const n = Math.min(MOST, s.added), more = s.added - n, all = s.back >= s.total
  const cols = Math.min(4, n), left = 150 - (cols * 50 - 4) / 2
  return (
    <>
      <svg viewBox="0 0 300 74" focusable="false">
        <rect x="30" y="64" width="240" height="3" rx="1.5" className="scn-floor" />
        {Array.from({ length: n }, (_, i) => {
          const x = left + (i % 4) * 50, y = i < 4 ? 43 : 21
          return <g key={i} className="scn-drop" style={{ '--i': i } as CSSProperties}><rect x={x} y={y} width="46" height="20" rx="1.5" className={`ss-c${(i + (i > 3 ? 1 : 0)) % 3}`} />{ribs(x, y, 46, 20)}</g>
        })}
        {more > 0 && <text x="260" y="46" className="scn-more" data-testid="scene-more">+{more}</text>}
      </svg>
      <div className="scn-row">
        <span className="scn-track"><span className={`scn-fill ${all ? 'is-all' : ''}`} style={{ '--from': (s.back - s.added) / s.total, '--to': s.back / s.total } as CSSProperties} /></span>
        {all && <span className="scn-tick"><MTick size={13} /></span>}
      </div>
      <p className="scn-say">{s.back} of {s.total} back</p>
    </>
  )
}
