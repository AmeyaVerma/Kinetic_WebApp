import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useUiStore } from '../../store/useUiStore'

interface Port {
  code: string
  lat: number
  lon: number
  primary?: boolean
}

const PORTS: Port[] = [
  { code: 'INNSA', lat: 18.95, lon: 72.95, primary: true },
  { code: 'TRMER', lat: 36.8, lon: 34.63, primary: true },
  { code: 'AEJEA', lat: 24.5, lon: 54.4 },
  { code: 'SGSIN', lat: 1.29, lon: 103.85, primary: true },
  { code: 'NLRTM', lat: 51.92, lon: 4.48, primary: true },
  { code: 'ITGOA', lat: 44.41, lon: 8.93 },
  { code: 'CNSHA', lat: 31.23, lon: 121.47 },
  { code: 'ZADUR', lat: -29.85, lon: 31.02 },
  { code: 'USNYC', lat: 40.71, lon: -74.01, primary: true },
  { code: 'BRSSZ', lat: -23.96, lon: -46.33 },
  // more lanes on the globe (Siddharth 20 Dec: "add more of those animations in the globe too")
  { code: 'LKCMB', lat: 6.93, lon: 79.85 },
  { code: 'SAJED', lat: 21.48, lon: 39.17 },
  { code: 'GRPIR', lat: 37.94, lon: 23.64 },
  { code: 'ESALG', lat: 36.13, lon: -5.45 },
  { code: 'KRPUS', lat: 35.1, lon: 129.04 },
  { code: 'USLAX', lat: 33.74, lon: -118.27 },
  { code: 'AUSYD', lat: -33.86, lon: 151.2 },
  { code: 'KEMBA', lat: -4.04, lon: 39.67 },
]

const LANES: [string, string, boolean][] = [
  ['INNSA', 'TRMER', true],
  ['INNSA', 'AEJEA', false],
  ['INNSA', 'NLRTM', true],
  ['INNSA', 'SGSIN', true],
  ['INNSA', 'ZADUR', false],
  ['TRMER', 'ITGOA', false],
  ['SGSIN', 'CNSHA', true],
  ['NLRTM', 'USNYC', true],
  ['USNYC', 'BRSSZ', false],
  ['INNSA', 'LKCMB', false],
  ['LKCMB', 'SGSIN', true],
  ['INNSA', 'SAJED', true],
  ['SAJED', 'ITGOA', false],
  ['TRMER', 'GRPIR', false],
  ['ITGOA', 'ESALG', false],
  ['CNSHA', 'KRPUS', true],
  ['KRPUS', 'USLAX', true],
  ['SGSIN', 'AUSYD', false],
  ['INNSA', 'KEMBA', false],
]

const FEATURED_ROUTES = [
  'INNSA → TRMER',
  'INNSA → SAJED',
  'KRPUS → USLAX',
  'INNSA → NLRTM',
  'INNSA → SGSIN',
  'NLRTM → USNYC',
  'SGSIN → CNSHA',
]

// Simplified continent coastline loops [lat, lon]
const CONTINENTS: [number, number][][] = [
  // Europe & Mediterranean
  [
    [36, -9], [43, -9], [48, -4], [51, 2], [54, 9], [58, 6], [62, 5], [70, 20],
    [68, 32], [60, 29], [54, 19], [48, 22], [44, 28], [41, 29], [37, 27],
    [38, 22], [41, 16], [44, 12], [43, 5], [38, 0], [36, -5],
  ],
  // Africa
  [
    [35, -6], [37, 10], [32, 15], [31, 32], [22, 37], [12, 44], [11, 51],
    [2, 45], [-10, 40], [-25, 33], [-34, 25], [-34, 18], [-22, 14], [-8, 13],
    [4, 9], [5, -5], [14, -17], [26, -14],
  ],
  // Arabian Peninsula + India + Asia
  [
    [30, 32], [33, 36], [37, 36], [36, 42], [30, 48], [26, 56], [22, 59],
    [13, 45], [13, 43],
  ],
  [
    [25, 67], [23, 69], [20, 72.8], [15, 74], [8, 77.5], [13, 80.3], [20, 86],
    [22, 91], [16, 97], [8, 98], [1.3, 103.8], [8, 105], [16, 108], [22, 114],
    [31, 121.5], [38, 121], [40, 124], [43, 132], [54, 140], [64, 170],
    [70, 120], [72, 80], [66, 60], [55, 55], [45, 50], [37, 54], [30, 50],
  ],
  // Australia
  [
    [-12, 131], [-12, 142], [-20, 149], [-28, 153], [-37, 150], [-38, 140],
    [-33, 134], [-34, 115], [-22, 114], [-15, 125],
  ],
  // North America
  [
    [15, -92], [20, -105], [32, -117], [48, -124], [60, -148], [70, -160],
    [70, -100], [62, -76], [52, -56], [44, -66], [40.7, -74], [30, -81],
    [25, -80], [28, -96], [20, -90],
  ],
  // South America
  [
    [10, -75], [10, -62], [4, -50], [-6, -35], [-23, -43], [-35, -56],
    [-54, -68], [-42, -74], [-18, -71], [-4, -81], [7, -78],
  ],
]

const DEG = Math.PI / 180

function toCartesian(lat: number, lon: number): [number, number, number] {
  const la = lat * DEG
  const lo = lon * DEG
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]
}

function projectPoint(
  lat: number,
  lon: number,
  rotLon: number,
  tiltX: number,
  r: number,
  cx: number,
  cy: number,
  alt = 1,
) {
  const [x0, y0, z0] = toCartesian(lat, lon - rotLon)
  // Rotate around X axis (axial tilt)
  const cosT = Math.cos(tiltX)
  const sinT = Math.sin(tiltX)
  const y1 = y0 * cosT - z0 * sinT
  const z1 = y0 * sinT + z0 * cosT
  return {
    x: cx + x0 * r * alt,
    y: cy - y1 * r * alt,
    z: z1,
  }
}

function greatCirclePoints(p1: Port, p2: Port, steps = 28): { lat: number; lon: number; alt: number }[] {
  const v1 = toCartesian(p1.lat, p1.lon)
  const v2 = toCartesian(p2.lat, p2.lon)
  const dot = Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]))
  const omega = Math.acos(dot)
  const sinO = Math.sin(omega) || 1e-6
  const out: { lat: number; lon: number; alt: number }[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const a = Math.sin((1 - t) * omega) / sinO
    const b = Math.sin(t * omega) / sinO
    const x = a * v1[0] + b * v2[0]
    const y = a * v1[1] + b * v2[1]
    const z = a * v1[2] + b * v2[2]
    const lat = Math.atan2(y, Math.hypot(x, z)) / DEG
    const lon = Math.atan2(x, z) / DEG
    const alt = 1 + Math.sin(Math.PI * t) * Math.min(0.16, 0.05 + omega * 0.065)
    out.push({ lat, lon, alt })
  }
  return out
}

const PRECOMPUTED_LANES = LANES.map(([from, to, major]) => {
  const p1 = PORTS.find((p) => p.code === from)!
  const p2 = PORTS.find((p) => p.code === to)!
  return { from, to, major, pts: greatCirclePoints(p1, p2) }
})

/** where the last globe on the page had turned to, so the next one picks up there */
const spin = { rot: 50, phase: 0 }

function drawRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/**
 * Rotating 3D Orthographic Maritime Trade Globe shown inside the remaining lower-right hero region.
 * Dynamically resizes via ResizeObserver so it fits cleanly below the headline on any browser, zoom,
 * or laptop viewport height without overlapping typography.
 */
/** hue: degrees to turn the globe's teal toward the company's colour (final decisions, Login: different colours per company). */
/** maxSize: the largest the globe draws (490 beside a form; larger as a page background). pills: the route and status labels (off as a background). */
/** bodyAlpha: how strongly the globe's fills (halo, sphere shading, land) are drawn, its lines stay as they are; glow: routes, moving lights and ports glow (page background use). */
export function TradeGlobe({ hue = 0, maxSize = 490, pills = true, bodyAlpha = 1, glow = false }: { hue?: number; maxSize?: number; pills?: boolean; bodyAlpha?: number; glow?: boolean } = {}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reduceMotion = useUiStore((s) => s.reduceMotion)
  const [routeIdx, setRouteIdx] = useState(0)
  const [boxSize, setBoxSize] = useState(460)

  // measured before the first paint (stability check 20 Dec), so the globe never shows at 460 and then jumps to its real size
  useLayoutEffect(() => {
    const el = hostRef.current?.parentElement
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const next = Math.round(Math.max(240, Math.min(rect.width - 8, rect.height + 28, maxSize)))
      setBoxSize((prev) => (Math.abs(prev - next) >= 4 ? next : prev))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [maxSize])

  useEffect(() => {
    const sysReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion || sysReduced) return
    const timer = window.setInterval(() => setRouteIdx((i) => (i + 1) % FEATURED_ROUTES.length), 3800)
    return () => window.clearInterval(timer)
  }, [reduceMotion])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const sysReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const still = reduceMotion || sysReduced

    const size = boxSize
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = size * dpr
    canvas.height = size * dpr

    const cx = size * 0.52
    const cy = size * 0.54
    const R = size * 0.415
    const tilt = 21 * DEG
    // Siddharth 20 Dec: a new globe (sign-in -> signed-in screen -> its copy over the picker) carries on from where the last one was
    let rotLon = spin.rot // first start: centred on India (73E) <-> Mediterranean (35E)
    let animPhase = spin.phase
    let raf = 0
    let lastTs = performance.now()

    const portMap = new Map(PORTS.map((p) => [p.code, p]))

    const drawFrame = (now: number) => {
      const dt = Math.max(0, Math.min((now - lastTs) / 1000, 0.1))
      lastTs = now
      if (!still) {
        rotLon = (rotLon + dt * 9.5) % 360
        animPhase += dt
        spin.rot = rotLon; spin.phase = animPhase
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size, size)

      // the globe's fills (halo, sphere, land) at bodyAlpha; its lines (grid, coastlines, rim) stay as they are
      ctx.globalAlpha = bodyAlpha
      ctx.shadowBlur = 0
      // Atmospheric outer glow
      const halo = ctx.createRadialGradient(cx + R * 0.14, cy - R * 0.18, R * 0.4, cx, cy, R * 1.15)
      halo.addColorStop(0, 'rgba(45, 212, 191, 0.24)')
      halo.addColorStop(0.65, 'rgba(13, 148, 136, 0.08)')
      halo.addColorStop(1, 'rgba(7, 25, 27, 0)')
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2)
      ctx.fill()

      // Clip interior to globe sphere
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.clip()

      // Sphere shading
      const sphereGrad = ctx.createRadialGradient(cx + R * 0.28, cy - R * 0.34, R * 0.1, cx, cy, R * 1.05)
      sphereGrad.addColorStop(0, 'rgba(20, 184, 166, 0.22)')
      sphereGrad.addColorStop(0.55, 'rgba(11, 48, 46, 0.55)')
      sphereGrad.addColorStop(1, 'rgba(4, 20, 22, 0.88)')
      ctx.fillStyle = sphereGrad
      ctx.fillRect(0, 0, size, size)

      ctx.globalAlpha = 1
      // Latitude & Longitude Graticules
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.09)'
      ctx.lineWidth = 1
      for (let lat = -60; lat <= 60; lat += 30) {
        ctx.beginPath()
        let drawing = false
        for (let lon = -180; lon <= 180; lon += 6) {
          const p = projectPoint(lat, lon, rotLon, tilt, R, cx, cy)
          if (p.z > 0) {
            if (!drawing) { ctx.moveTo(p.x, p.y); drawing = true } else ctx.lineTo(p.x, p.y)
          } else drawing = false
        }
        ctx.stroke()
      }
      for (let lon = 0; lon < 360; lon += 30) {
        ctx.beginPath()
        let drawing = false
        for (let lat = -84; lat <= 84; lat += 6) {
          const p = projectPoint(lat, lon, rotLon, tilt, R, cx, cy)
          if (p.z > 0) {
            if (!drawing) { ctx.moveTo(p.x, p.y); drawing = true } else ctx.lineTo(p.x, p.y)
          } else drawing = false
        }
        ctx.stroke()
      }

      // Continents
      ctx.fillStyle = 'rgba(45, 212, 191, 0.095)'
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.25)'
      ctx.lineWidth = 1
      for (const poly of CONTINENTS) {
        ctx.beginPath()
        let started = false
        for (let i = 0; i <= poly.length; i++) {
          const [la, lo] = poly[i % poly.length]
          const p = projectPoint(la, lo, rotLon, tilt, R, cx, cy)
          if (p.z > -0.1) {
            if (!started) { ctx.moveTo(p.x, p.y); started = true } else ctx.lineTo(p.x, p.y)
          }
        }
        if (started) {
          ctx.closePath()
          ctx.globalAlpha = bodyAlpha
          ctx.fill()
          ctx.globalAlpha = 1
          ctx.stroke()
        }
      }

      ctx.restore()

      // Horizon rim
      const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
      rim.addColorStop(0, 'rgba(94, 234, 212, 0.65)')
      rim.addColorStop(0.5, 'rgba(20, 184, 166, 0.28)')
      rim.addColorStop(1, 'rgba(15, 61, 58, 0.08)')
      ctx.strokeStyle = rim
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.stroke()

      // routes, lights and ports at full strength, with a glow when asked
      ctx.globalAlpha = 1
      // Speed (stability check 20 Dec): a canvas shadow blur on each of the ~500 short route strokes, every frame, under the page's
      // frosted glass made the sign-in screen stutter on laptops. The routes now get a soft wide stroke underneath instead (the same
      // look, a small fraction of the work); only the few pulses and ports below keep the real blur.
      ctx.shadowBlur = 0
      // Elevated Shipping Route Arcs
      PRECOMPUTED_LANES.forEach((lane, idx) => {
        const projected = lane.pts.map((pt) => projectPoint(pt.lat, pt.lon, rotLon, tilt, R, cx, cy, pt.alt))
        ctx.save()
        ctx.lineCap = 'round'
        for (let i = 1; i < projected.length; i++) {
          const a = projected[i - 1]
          const b = projected[i]
          const depth = Math.min(a.z, b.z)
          if (depth < -0.02) continue
          const vis = Math.min(1, Math.max(0.18, depth * 1.45))
          // with glow (page background): every route drawn alike, as the major ones (Siddharth 20 Dec: "why is it glowing differently")
          const major = glow || lane.major
          ctx.strokeStyle = major
            ? `rgba(94, 234, 212, ${0.78 * vis})`
            : `rgba(45, 212, 191, ${0.42 * vis})`
          if (glow) {
            ctx.save()
            ctx.strokeStyle = `rgba(45, 212, 191, ${0.16 * vis})`
            ctx.lineWidth = 7
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
            ctx.stroke()
            ctx.restore()
          }
          ctx.lineWidth = major ? 2 : 1.25
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
        if (glow) { ctx.shadowColor = 'rgba(45, 212, 191, 0.9)'; ctx.shadowBlur = 12 }

        // Moving vessel light pulse along lane
        const pulseT = Math.abs((animPhase * (glow || lane.major ? 0.26 : 0.19) + idx * 0.27) % 1)
        const pIdx = Math.max(0, Math.min(projected.length - 1, Math.floor(pulseT * (projected.length - 1))))
        const pulse = projected[pIdx]
        if (pulse && pulse.z > 0.05) {
          ctx.fillStyle = 'rgba(45, 212, 191, 0.38)'
          ctx.beginPath()
          ctx.arc(pulse.x, pulse.y, glow || lane.major ? 5.5 : 3.8, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = '#ECFDF5'
          ctx.beginPath()
          ctx.arc(pulse.x, pulse.y, glow || lane.major ? 2.4 : 1.7, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      })

      // Port Nodes & UN/LOCODE Labels (the glow is back on for these, as before)
      if (glow) { ctx.shadowColor = 'rgba(45, 212, 191, 0.9)'; ctx.shadowBlur = 12 }
      const fontSize = size < 340 ? 9.5 : 10.5
      ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
      ctx.textBaseline = 'middle'
      PORTS.forEach((port, idx) => {
        const p = projectPoint(port.lat, port.lon, rotLon, tilt, R, cx, cy)
        if (p.z < 0.14) return
        const alpha = Math.min(1, (p.z - 0.14) / 0.32)

        const ringT = Math.abs((animPhase * 0.45 + idx * 0.31) % 1)
        const ringR = 3 + ringT * (size < 340 ? 8 : 10)
        ctx.strokeStyle = `rgba(94, 234, 212, ${(1 - ringT) * 0.65 * alpha})`
        ctx.lineWidth = 1.1
        ctx.beginPath()
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2)
        ctx.stroke()

        ctx.fillStyle = `rgba(45, 212, 191, ${0.3 * alpha})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, glow || port.primary ? 5.5 : 4.2, 0, Math.PI * 2)
        ctx.fill()

        ctx.fillStyle = `rgba(204, 251, 241, ${alpha})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, glow || port.primary ? 2.8 : 2.1, 0, Math.PI * 2)
        ctx.fill()

        if (portMap.has(port.code)) {
          const textW = ctx.measureText(port.code).width
          const lx = p.x + 7
          const ly = p.y - 9
          ctx.fillStyle = `rgba(6, 26, 28, ${0.84 * alpha})`
          ctx.strokeStyle = `rgba(94, 234, 212, ${0.32 * alpha})`
          ctx.lineWidth = 1
          drawRoundRect(ctx, lx, ly, textW + 9, 16, 4.5)
          ctx.fill()
          ctx.stroke()

          ctx.fillStyle = glow || port.primary
            ? `rgba(230, 255, 250, ${alpha})`
            : `rgba(153, 246, 228, ${0.92 * alpha})`
          ctx.fillText(port.code, lx + 4.5, ly + 8.5)
        }
      })

      if (!still) raf = window.requestAnimationFrame(drawFrame)
    }

    drawFrame(performance.now())
    return () => window.cancelAnimationFrame(raf)
  }, [reduceMotion, boxSize, bodyAlpha, glow])

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none relative -mb-8 select-none"
      style={{ width: boxSize, height: boxSize }}
    >
      {/* glow (page background): a frosted glass disc under the drawn globe, so the page shows through softly like the glass cards */}
      {glow && (
        <div
          className="sd-globe-glass absolute rounded-full"
          style={{ left: boxSize * (0.52 - 0.415), top: boxSize * (0.54 - 0.415), width: boxSize * 0.83, height: boxSize * 0.83 }}
        />
      )}
      <canvas ref={canvasRef} style={{ width: boxSize, height: boxSize, filter: hue ? `hue-rotate(${hue}deg)` : undefined }} className="relative block" />

      {pills && <>
      {/* Live rotating corridor pill anchored cleanly beside upper-left rim */}
      <div
        className="sd-pill-float absolute flex items-center gap-2 rounded-lg border border-[#5EEAD4]/25 bg-[#071D1F]/85 px-3 py-1.5 text-[12px] font-medium tracking-wide text-[#E6FFFA] shadow-[0_8px_24px_rgba(0,0,0,0.4)] backdrop-blur-md"
        style={{ left: -12, top: Math.round(boxSize * 0.1) }}
      >
        <span className="h-2 w-2 rounded-full bg-[#2DD4BF] shadow-[0_0_8px_#2DD4BF]" />
        <span>{FEATURED_ROUTES[routeIdx]}</span>
      </div>

      {/* Status pill positioned cleanly inside lower-right edge */}
      <div
        className="sd-pill-float-slow absolute flex items-center gap-2 rounded-lg border border-[#5EEAD4]/20 bg-[#071D1F]/85 px-3 py-1.5 text-[12px] font-medium tracking-wide text-[#CCFBF1] shadow-[0_8px_24px_rgba(0,0,0,0.4)] backdrop-blur-md"
        style={{ right: 8, bottom: Math.round(boxSize * 0.15) }}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#5EEAD4]" />
        <span>Vessel Sailed</span>
      </div>
      </>}
    </div>
  )
}
