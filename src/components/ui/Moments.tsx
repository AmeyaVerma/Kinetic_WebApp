import type { ReactNode } from 'react'
import { useMoments, type MomentKind } from '../../lib/moments'
import './moments.css'

/** Drawings for the step animations (lib/moments.ts) and the calm pictures on empty lists. Flat SVG, no files to download. */
const Ribs = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => <>{Array.from({ length: Math.round(w / 6) - 1 }, (_, i) => <line key={i} x1={x + (i + 1) * 6} x2={x + (i + 1) * 6} y1={y + 3} y2={y + h - 3} className="mo-rib" />)}</>
const Box = ({ x, y, c, w = 54, h = 23 }: { x: number; y: number; c: string; w?: number; h?: number }) => <><rect x={x} y={y} width={w} height={h} rx="1.5" className={c} /><Ribs x={x} y={y} w={w} h={h} /></>
/** A trailer facing right, wheels on y = 100 */
const Truck = ({ children }: { children?: ReactNode }) => (
  <>
    {children}
    <rect x="0" y="86" width="74" height="4" rx="1.5" className="mo-ink" />
    <path d="M62 92 V68 Q62 65 65 65 H77 Q80 65 81.5 68 L88 79 Q89 81 89 83 V92 Z" className="mo-ink" /><path d="M69 69 H77 L82 78 H69 Z" className="mo-pane" />
    {[12, 26, 74].map((x) => <g key={x} className="mo-wheel"><circle cx={x} cy="94" r="6" className="mo-ink" /><circle cx={x} cy="94" r="2.2" className="mo-pane" /><line x1={x - 4.5} x2={x + 4.5} y1="94" y2="94" className="mo-spoke" /></g>)}
  </>
)
const Gate = ({ x }: { x: number }) => (
  <><rect x={x} y="62" width="7" height="38" rx="1.5" className="mo-ink" /><g className="mo-arm" style={{ transformOrigin: `${x + 3}px 68px` }}><rect x={x - 62} y="65.5" width="66" height="5" rx="2.5" className="mo-c1" />{[0, 1, 2, 3].map((i) => <rect key={i} x={x - 54 + i * 14} y="65.5" width="6" height="5" className="mo-paper" />)}</g></>
)
const Ground = () => <rect x="0" y="100" width="320" height="30" className="mo-ground" />

const SCENES: Record<MomentKind, ReactNode> = {
  // kr/133: the paper folds itself into a ship and sails off to who approves it
  sent: (
    <>
      <g className="mo-fold"><rect x="116" y="8" width="88" height="86" rx="4" className="mo-paper mo-line" />{[24, 36, 48, 60].map((y) => <rect key={y} x="130" y={y} width={y === 24 ? 34 : 60} height="4" rx="2" className="mo-c0" />)}</g>
      <g className="mo-boat"><path d="M160 20 L190 74 H130 Z" className="mo-paper mo-line" /><path d="M160 20 V74" className="mo-line" /><path d="M96 72 L130 74 H190 L224 72 L200 104 H120 Z" className="mo-paper mo-line" /><path d="M112 95 H208" className="mo-band" /></g>
      <g className="mo-sea"><path d={'M-40 101' + ' q10 -7 20 0 t20 0'.repeat(11) + ' V130 H-40 Z'} className="mo-water" /></g>
    </>
  ),
  // the delivery order opens the lock
  unlocked: (
    <>
      <Ground /><Box x={96} y={54} c="mo-c0" w={128} h={46} />
      <g className="mo-lock"><path d="M146 58 V44 Q146 30 160 30 Q174 30 174 44 V58" className="mo-shackle" /><rect x="138" y="56" width="44" height="34" rx="7" className="mo-ink" /><circle cx="160" cy="70" r="4.5" className="mo-pane" /><rect x="158" y="71" width="4" height="10" rx="2" className="mo-pane" /></g>
    </>
  ),
  booked: (
    <>
      <g className="mo-drop"><path d="M160 -60 V14 M147 24 L160 14 L173 24" className="mo-rope" /><Box x={133} y={24} c="mo-c1" /></g>
      <g className="mo-bob">
        <rect x="62" y="40" width="24" height="38" rx="2" className="mo-ink" /><rect x="70" y="28" width="9" height="13" rx="1" className="mo-c0" />
        {[66, 73, 80].map((x) => <rect key={x} x={x} y="46" width="4" height="4" rx="1" className="mo-pane" />)}
        <Box x={92} y={54} c="mo-c0" /><Box x={148} y={54} c="mo-c2" />
        <path d="M50 77 H214 L232 69 L214 108 H66 Q55 108 53 97 Z" className="mo-ink" /><path d="M53 90 H222" className="mo-band" />
      </g>
      <g className="mo-sea"><path d={'M-40 101' + ' q10 -7 20 0 t20 0'.repeat(11) + ' V130 H-40 Z'} className="mo-water" /></g>
    </>
  ),
  approved: (
    <>
      <g className="mo-sheet"><rect x="112" y="12" width="96" height="112" rx="5" className="mo-paper" /><rect x="124" y="24" width="38" height="7" rx="2" className="mo-ink" />{[42, 52, 62].map((y) => <g key={y}><rect x="124" y={y} width="46" height="4" rx="2" className="mo-faint" /><rect x="180" y={y} width="16" height="4" rx="2" className="mo-faint" /></g>)}<rect x="166" y="70" width="30" height="5" rx="2" className="mo-ink" /></g>
      <g className="mo-stamp"><rect x="114" y="86" width="98" height="28" rx="5" className="mo-stamp-ring" /><text x="163" y="105" textAnchor="middle" className="mo-stamp-text">APPROVED</text></g>
    </>
  ),
  mailed: (
    <>
      <Ground />
      <g className="mo-drive">
        <Truck><path d="M2 86 V64 H56 V86" className="mo-bed" /></Truck>
        <g className="mo-letter"><rect x="8" y="58" width="42" height="27" rx="2.5" className="mo-paper mo-line" /><g className="mo-page"><rect x="14" y="42" width="30" height="22" rx="2" className="mo-paper mo-line" />{[47, 52, 57].map((y) => <rect key={y} x="19" y={y} width="20" height="2.5" rx="1" className="mo-faint" />)}</g><path d="M8 60 V83 Q8 85 10 85 H48 Q50 85 50 83 V60 L29 75 Z" className="mo-paper mo-line" /><path d="M9 59 H49 L29 76 Z" className="mo-paper mo-line mo-flap" /><circle cx="29" cy="75" r="4" className="mo-c1 mo-seal" /></g>
      </g>
    </>
  ),
  gatein: (
    <>
      <Ground /><Box x={254} y={77} c="mo-c2" /><Gate x={112} />
      <g className="mo-in-truck"><Truck /></g>
      <g className="mo-in-box"><Box x={0} y={63} c="mo-c0" /></g>
    </>
  ),
  gateout: (
    <>
      <Ground /><Box x={12} y={77} c="mo-c2" /><Gate x={272} />
      <g className="mo-out-truck"><Truck /></g>
      <g className="mo-out-box"><Box x={0} y={63} c="mo-c0" /></g>
    </>
  ),
  emptied: (
    <>
      <Ground /><rect x="70" y="26" width="104" height="74" rx="3" className="mo-ink" /><rect x="76" y="32" width="92" height="66" className="mo-inside" />
      {[0, 1, 2].map((i) => <g key={i} className={`mo-carton mo-carton-${i}`}><rect x={i === 2 ? 216 : 200 + i * 34} y={i === 2 ? 44 : 72} width="30" height="28" rx="2" className="mo-carton-f" /><path d={`M${(i === 2 ? 216 : 200 + i * 34) + 15} ${i === 2 ? 44 : 72} v9`} className="mo-spoke" /></g>)}
      <g className="mo-door-l"><rect x="76" y="32" width="46" height="66" className="mo-c0" /><Ribs x={76} y={32} w={46} h={66} /></g>
      <g className="mo-door-r"><rect x="122" y="32" width="46" height="66" className="mo-c0" /><Ribs x={122} y={32} w={46} h={66} /></g>
    </>
  ),
}

/** Draws the current step animation near the top of the page; clicks pass through it. Mounted once, in Layout. */
export function MomentHost() {
  const m = useMoments((s) => s.now)
  if (!m) return null
  return (
    <div key={m.id} className={`mo mo-${m.kind}`} role="status" data-testid={`moment-${m.kind}`}>
      <svg viewBox="0 0 320 130" aria-hidden="true" focusable="false">{SCENES[m.kind]}</svg>
      <div className="mo-words">
        <svg viewBox="0 0 24 24" className="mo-tick" aria-hidden="true"><circle cx="12" cy="12" r="11" /><path d="M7 12.5 L10.5 16 L17 9" /></svg>
        <p className="min-w-0"><b>{m.title}</b>{m.sub && <span>{m.sub}</span>}</p>
      </div>
    </div>
  )
}

/** A calm picture for an empty list: a ship at anchor, a yard with its crane at rest, a closed gate, an empty tray. It stands still. */
export type EmptyArtKind = 'ship' | 'yard' | 'gate' | 'tray'
export function EmptyArt({ kind }: { kind: EmptyArtKind }) {
  return (
    <svg viewBox="0 0 200 92" className="mo-empty" aria-hidden="true" focusable="false">
      {kind === 'ship' && <><circle cx="158" cy="22" r="9" className="mo-soft" /><rect x="66" y="30" width="16" height="24" rx="2" className="mo-mid" /><rect x="71" y="22" width="6" height="9" rx="1" className="mo-soft" /><path d="M56 53 H134 L146 48 L134 72 H66 Q59 72 58 66 Z" className="mo-mid" /><path d="M136 58 L150 78" className="mo-chain" /><path d={'M0 72' + ' q8 -5 16 0 t16 0'.repeat(7) + ' V92 H0 Z'} className="mo-soft" /></>}
      {kind === 'yard' && <><path d="M44 82 V26 H50 V82 Z M126 82 V26 H132 V82 Z M30 20 H160 V27 H30 Z" className="mo-mid" /><path d="M88 27 V42 M78 48 L88 42 L98 48" className="mo-chain" /><rect x="74" y="48" width="28" height="3" rx="1" className="mo-mid" />{[60, 88].map((x) => <rect key={x} x={x} y="67" width="26" height="14" rx="1.5" className="mo-dash" />)}<rect x="10" y="82" width="180" height="4" rx="2" className="mo-soft" /></>}
      {kind === 'gate' && <><rect x="138" y="34" width="26" height="48" rx="3" className="mo-soft" /><rect x="144" y="42" width="14" height="12" rx="1.5" className="mo-hole" /><rect x="124" y="48" width="8" height="34" rx="2" className="mo-mid" /><rect x="34" y="52" width="94" height="6" rx="3" className="mo-mid" />{[44, 62, 80, 98].map((x) => <rect key={x} x={x} y="52" width="8" height="6" className="mo-hole" />)}<rect x="38" y="58" width="4" height="24" className="mo-soft" /><rect x="10" y="82" width="180" height="4" rx="2" className="mo-soft" /></>}
      {kind === 'tray' && <><path d="M62 48 L74 24 H126 L138 48 V74 Q138 80 132 80 H68 Q62 80 62 74 Z" className="mo-soft" /><path d="M62 48 H84 Q87 60 100 60 Q113 60 116 48 H138 V74 Q138 80 132 80 H68 Q62 80 62 74 Z" className="mo-mid" /></>}
    </svg>
  )
}

/** Free days as a bar: opens full and green, then drains to what is left, turning amber and red on the way (Fedrex). `left` below 0: over. */
export function FreeDaysBar({ left, total, warn }: { left: number; total: number; warn: number }) {
  const pct = left < 0 ? 1 : total > 0 ? Math.max(0.06, Math.min(1, left / total)) : 0.06
  return <span className="mo-free" aria-hidden="true"><span className={left < 0 ? 'is-over' : left <= warn ? 'is-warn' : 'is-ok'} style={{ ['--mo-to' as string]: pct }} /></span>
}
