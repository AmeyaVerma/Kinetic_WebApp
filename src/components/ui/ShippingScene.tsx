import type { CSSProperties } from 'react'
import { useAfter } from './Loading'
import { SeasonDeck, SeasonSky } from './Season'
import './shippingScene.css'

/**
 * Shipping loading scenes (Siddharth, 23 Dec: "add some animation shipping related" to the loading screens). Flat drawings, no pictures to
 * download, so they show at once on a slow line:
 *   ship   a container ship being loaded box by box, then sailing (RKS, Kinetic, and before the company is known)
 *   truck  a trailer taking two boxes from the yard, then driving (Fedrex, the CFS)
 * The colours come from CSS (.ss-*). `--veil-t` moves the clock back when one loading screen takes over from another, so the loading never
 * starts again half way. Reduce motion: the finished picture, standing still.
 */
const COLS = [76, 100, 124, 148, 172]
const BOXES = [...COLS.map((x, i) => ({ x, y: 47, c: i % 3 })), ...COLS.map((x, i) => ({ x, y: 36, c: (i + 1) % 3 })), ...COLS.slice(0, 3).map((x, i) => ({ x, y: 25, c: (i + 2) % 3 }))]

function Box({ x, y, w, h, c, i }: { x: number; y: number; w: number; h: number; c: number; i: number }) {
  const ribs = Array.from({ length: Math.floor(w / 5) - 1 }, (_, k) => x + (k + 1) * (w / Math.floor(w / 5)))
  return (
    <g className="ss-box" style={{ '--i': i } as CSSProperties}>
      <rect x={x} y={y} width={w} height={h} rx="1.2" className={`ss-c${c}`} />
      {ribs.map((r) => <line key={r} x1={r} x2={r} y1={y + 2} y2={y + h - 2} className="ss-rib" />)}
    </g>
  )
}

/** The whole screen: sea (or road) from edge to edge along the bottom, the port far behind, the ship (or truck) in the middle. Put it in a
 *  full-screen box; the logo and words sit above it (.ss-top). Siddharth, 23 Dec: the water must not end in a square. */
export function ShippingScene({ kind = 'ship' }: { kind?: 'ship' | 'truck' }) {
  if (kind === 'truck') return (
    <div className="ss ss-land" aria-hidden="true">
      <SeasonSky />
      <div className="ss-port-far" />
      <div className="ss-ground" /><div className="ss-lane-marks" />
      <svg viewBox="26 28 182 54" className="ss-vehicle" focusable="false">
        <g className="ss-shake">
          <Box x={34} y={34} w={62} h={30} c={0} i={2} />
          <Box x={98} y={34} w={62} h={30} c={1} i={7} />
          <rect x="30" y="65" width="150" height="4.5" rx="1.5" className="ss-hull" />
          <path d="M168 69.5 V42 Q168 38 172 38 H188 Q191 38 193 41 L202 54 Q204 57 204 60 V69.5 Z" className="ss-hull" />
          <path d="M178 43 H187 L195 55 H178 Z" className="ss-window" />
          <SeasonDeck kind="truck" />
        </g>
        {[48, 64, 148, 190].map((x) => <g key={x} className="ss-wheel" style={{ transformOrigin: `${x}px 74px` }}><circle cx={x} cy="74" r="7" className="ss-hull" /><circle cx={x} cy="74" r="2.6" className="ss-window" /><line x1={x - 5} x2={x + 5} y1="74" y2="74" className="ss-spoke" /></g>)}
      </svg>
    </div>
  )
  return (
    <div className="ss" aria-hidden="true">
      <SeasonSky />
      <div className="ss-port-far" />
      <div className="ss-sea ss-sea-back" />
      <svg viewBox="26 2 196 80" className="ss-vehicle" focusable="false">
        <g className="ss-bob">
          <circle cx="57" cy="14" r="2.4" className="ss-puff" /><circle cx="57" cy="14" r="2.4" className="ss-puff ss-puff-2" />
          <rect x="53" y="18" width="8" height="12" rx="1" className="ss-c0" />
          <rect x="46" y="29" width="22" height="29" rx="2" className="ss-hull" />
          {[50, 56, 62].map((x) => <rect key={x} x={x} y="34" width="3.4" height="3.4" rx=".8" className="ss-window" />)}
          {BOXES.map((b, i) => <Box key={i} {...b} w={22} h={10} i={i} />)}
          <path d="M36 58 H200 L214 52 L200 80 H50 Q42 80 40 72 Z" className="ss-hull" />
          <path d="M39 68 H206" className="ss-band" />
          <SeasonDeck kind="ship" />
        </g>
      </svg>
      <div className="ss-sea ss-sea-front" />
    </div>
  )
}

/** Before the company is known (a refresh, "Loading your companies"): the scene on the app's own page colour, with what is happening under it. */
export function ShippingBoot({ text }: { text?: string }) {
  const slow = useAfter(6000)
  return (
    <div className="ss-boot" role="status" aria-live="polite" data-testid="shipping-boot">
      <ShippingScene />
      <div className="ss-top">
        <p className="ss-boot-text">{(text ?? 'Loading').replace(/[….]+$/, '')}</p>
        <p className="ss-boot-slow">{slow ? 'Still working. Your connection may be slow.' : '\u00a0'}</p>
      </div>
    </div>
  )
}

/** Inside the app while a page opens: a small ship crossing from one port to the other, above the grey placeholders. */
export function VoyageLine() {
  return (
    <div className="ss-voyage" aria-hidden="true">
      <span className="ss-port" /><span className="ss-lane"><span className="ss-lane-ship">
        <svg viewBox="0 0 34 18"><rect x="3" y="4" width="5" height="8" rx="1" className="ss-hull" /><rect x="10" y="7" width="5" height="4" className="ss-c0" /><rect x="16" y="7" width="5" height="4" className="ss-c1" /><rect x="22" y="7" width="5" height="4" className="ss-c2" /><rect x="10" y="2.4" width="5" height="4" className="ss-c2" /><rect x="16" y="2.4" width="5" height="4" className="ss-c0" /><path d="M1 12 H29 L33 10 L29 17 H4 Q1.5 17 1 12 Z" className="ss-hull" /></svg>
      </span></span><span className="ss-port" />
    </div>
  )
}
