/**
 * ShippingDesk brand mark (shippingdesk.in): interlocking 45-degree Origin-to-Destination route links
 * with circular port nodes forming a negative-space "S" transit corridor. Pure SVG + text so it stays
 * razor-sharp at any DPI and inherits light/dark contrast via currentColor.
 */
export function ShippingDeskMark({
  size = 40,
  tone,
  badge = false,
}: {
  size?: number
  tone?: 'light' | 'dark'
  badge?: boolean
}) {
  const darkSurface = tone === 'dark'
  const primaryColor = badge ? '#FFFFFF' : darkSurface ? '#FFFFFF' : tone === 'light' ? '#082F2C' : 'currentColor'
  const accentColor = badge || darkSurface ? '#2DD4BF' : '#14B8A6'

  const glyph = (
    <>
      {/* Upper-left route chevron + origin port node */}
      <path
        d="M 19.6 6.5 L 29.8 6.5 Q 30.6 6.5 30.0 7.1 L 17.6 19.5 L 22.8 24.7 Q 23.4 25.3 22.8 25.9 L 17.5 31.2 Q 16.9 31.8 16.3 31.2 L 7.6 22.5 Q 4.9 19.8 7.6 17.1 L 17.6 7.1 Q 18.4 6.5 19.6 6.5 Z"
        fill={primaryColor}
      />
      <circle cx="11.8" cy="36.2" r="5.5" fill={primaryColor} />

      {/* Lower-right mirrored route chevron + destination port node (180° symmetry around 24,24) */}
      <g transform="rotate(180 24 24)">
        <path
          d="M 19.6 6.5 L 29.8 6.5 Q 30.6 6.5 30.0 7.1 L 17.6 19.5 L 22.8 24.7 Q 23.4 25.3 22.8 25.9 L 17.5 31.2 Q 16.9 31.8 16.3 31.2 L 7.6 22.5 Q 4.9 19.8 7.6 17.1 L 17.6 7.1 Q 18.4 6.5 19.6 6.5 Z"
          fill={accentColor}
        />
        <circle cx="11.8" cy="36.2" r="5.5" fill={accentColor} />
      </g>
    </>
  )

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="ShippingDesk" className="shrink-0">
      {badge ? (
        <>
          <rect x="0" y="0" width="48" height="48" rx="12" fill="#082F2C" />
          <g transform="translate(4.8 4.8) scale(0.8)">{glyph}</g>
        </>
      ) : (
        glyph
      )}
    </svg>
  )
}

export function ShippingDeskLogo({
  size = 40,
  tone,
  badge = false,
  className = '',
}: {
  size?: number
  tone?: 'light' | 'dark'
  badge?: boolean
  className?: string
}) {
  const deskCls = tone === 'dark' ? 'text-[#2DD4BF]' : 'text-[#0F766E] dark:text-[#2DD4BF]'
  return (
    <span className={`inline-flex items-center gap-3 ${className}`}>
      <ShippingDeskMark size={size} tone={tone} badge={badge} />
      <span className="font-sans font-bold leading-none tracking-tight" style={{ fontSize: Math.round(size * 0.56) }}>
        Shipping<span className={deskCls}>Desk</span>
      </span>
    </span>
  )
}

const WORDS = ['Tracking', 'Voyage', 'Container', 'Vessel', 'B/L', 'ETA', 'Port', 'ETD', 'Cargo', 'Manifest', 'POL', 'POD', 'Freight', 'CRO', 'VGM', 'Transhipment', 'Customs', 'Reefer', 'Berth', 'Gate-in', 'Seal', 'TEU', 'Delivery', 'Consignee']

/**
 * The login panel's background: rows of translucent shipping words, mixed sizes and weights, each row drifting slowly and endlessly,
 * alternate rows the other way. With "reduce motion" they stay still (index.css). Decorative only: hidden from screen readers.
 */
export function ShippingWords({ rows = 9 }: { rows?: number }) {
  return (
    <div aria-hidden="true" className="sd-words pointer-events-none absolute inset-0 flex select-none flex-col justify-around overflow-hidden">
      {Array.from({ length: rows }, (_, r) => {
        // a different, repeatable order per row
        const line = Array.from({ length: WORDS.length }, (_, i) => WORDS[(i * 7 + r * 5) % WORDS.length])
        const size = [15, 26, 18, 34, 14, 22, 30, 16, 24][r % 9]
        const content = line.map((w, i) => (
          <span key={i} className="mx-5" style={{ fontWeight: (i + r) % 3 === 0 ? 800 : (i + r) % 3 === 1 ? 500 : 300, opacity: 0.05 + ((i * 3 + r) % 7) * 0.008 }}>{w}</span>
        ))
        return (
          <div key={r} className={`sd-row whitespace-nowrap ${r % 2 ? 'sd-row-rev' : ''}`} style={{ fontSize: size, animationDuration: `${70 + (r % 4) * 18}s` }}>
            <span className="inline-block">{content}</span><span className="inline-block">{content}</span>
          </div>
        )
      })}
    </div>
  )
}

/**
 * Luminous Maritime Trade Globe: calm glowing wireframe globe in the lower-right of the login hero panel
 * with animated shipping corridor arcs (Nhava Sheva INNSA -> Mersin TRMER, Europe, Far East) and frosted telemetry pills.
 */
export function TradeGlobe() {
  const ports = [
    { x: 308, y: 252, delay: '0s', r: 3.4 },     // INNSA (Mumbai / Nhava Sheva)
    { x: 246, y: 168, delay: '1.1s', r: 3.2 },   // TRMER (Mersin / Mediterranean)
    { x: 218, y: 134, delay: '2.0s', r: 2.6 },   // N. Europe
    { x: 276, y: 226, delay: '0.6s', r: 2.5 },   // Gulf / Jebel Ali
    { x: 415, y: 275, delay: '1.6s', r: 2.6 },   // Singapore / SE Asia
  ]

  return (
    <div aria-hidden="true" className="pointer-events-none absolute -bottom-12 -right-8 hidden h-[430px] w-[550px] select-none md:block lg:h-[470px] lg:w-[600px]">
      <svg viewBox="0 0 600 460" className="h-full w-full overflow-visible">
        <defs>
          <clipPath id="sdGlobeClip">
            <circle cx="340" cy="295" r="232" />
          </clipPath>
          <radialGradient id="sdGlobeGlow" cx="62%" cy="32%" r="65%">
            <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.24" />
            <stop offset="48%" stopColor="#0D9488" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#041416" stopOpacity="0.35" />
          </radialGradient>
          <linearGradient id="sdRimGrad" x1="25%" y1="0%" x2="85%" y2="100%">
            <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.65" />
            <stop offset="45%" stopColor="#14B8A6" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0F3D3A" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id="sdArcBright" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#2DD4BF" />
            <stop offset="100%" stopColor="#CCFBF1" />
          </linearGradient>
          <filter id="sdSoftGlow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Atmospheric halo behind the sphere */}
        <circle cx="340" cy="295" r="256" fill="url(#sdGlobeGlow)" opacity="0.55" />

        {/* Wireframe + Landmasses clipped inside globe */}
        <g clipPath="url(#sdGlobeClip)">
          <circle cx="340" cy="295" r="232" fill="url(#sdGlobeGlow)" />

          {/* Tilted graticule wireframe */}
          <g transform="rotate(-14 340 295)" fill="none" stroke="#5EEAD4">
            <ellipse cx="340" cy="295" rx="232" ry="86" strokeOpacity="0.11" strokeWidth="1" />
            <ellipse cx="340" cy="240" rx="218" ry="68" strokeOpacity="0.10" strokeWidth="1" />
            <ellipse cx="340" cy="186" rx="184" ry="48" strokeOpacity="0.10" strokeWidth="1" />
            <ellipse cx="340" cy="352" rx="214" ry="66" strokeOpacity="0.08" strokeWidth="1" />

            <ellipse cx="340" cy="295" rx="58" ry="232" strokeOpacity="0.10" strokeWidth="1" />
            <ellipse cx="340" cy="295" rx="122" ry="232" strokeOpacity="0.12" strokeWidth="1" />
            <ellipse cx="340" cy="295" rx="180" ry="232" strokeOpacity="0.10" strokeWidth="1" />
            <line x1="340" y1="63" x2="340" y2="527" strokeOpacity="0.10" strokeWidth="1" />
            <line x1="108" y1="295" x2="572" y2="295" strokeOpacity="0.10" strokeWidth="1" />
          </g>

          {/* Smooth curved landmass silhouettes (Europe, Africa, Middle East, India, East Asia & Archipelago) */}
          <g fill="rgba(45, 212, 191, 0.06)" stroke="rgba(94, 234, 212, 0.2)" strokeWidth="1" strokeLinejoin="round">
            {/* Europe + Mediterranean coast */}
            <path d="M168 158 C184 134 214 118 248 124 C274 130 282 146 266 160 C252 168 232 166 218 156 C204 152 184 164 168 158 Z" />
            {/* Africa */}
            <path d="M150 192 C180 176 226 178 250 192 C264 214 252 254 228 286 C206 306 184 294 168 262 C154 236 142 210 150 192 Z" />
            {/* Arabian Peninsula + India + Eurasia */}
            <path d="M256 176 C280 170 308 178 320 196 C308 216 286 228 272 224 C260 212 254 192 256 176 Z" />
            <path d="M294 216 C312 212 328 220 336 244 C328 266 314 282 304 266 C298 248 292 228 294 216 Z" />
            <path d="M324 168 C374 146 446 156 484 192 C496 224 466 254 432 272 C398 282 362 254 338 222 C328 204 316 184 324 168 Z" />
            {/* Maritime SE Asia / Islands */}
            <path d="M396 290 C416 282 438 292 444 306 C428 318 406 312 396 290 Z" />
            <path d="M452 308 C472 302 486 310 488 324 C470 330 456 322 452 308 Z" />
          </g>
        </g>

        {/* Crisp luminous horizon rim */}
        <circle cx="340" cy="295" r="232" fill="none" stroke="url(#sdRimGrad)" strokeWidth="1.6" />

        {/* Base subtle route paths */}
        <g fill="none" stroke="#2DD4BF" strokeLinecap="round">
          {/* Primary lane: INNSA -> TRMER (elevated smooth maritime arc) */}
          <path d="M 308 252 Q 252 182 246 168" strokeOpacity="0.3" strokeWidth="1.6" />
          {/* Europe feeder */}
          <path d="M 308 252 Q 220 144 218 134" strokeOpacity="0.2" strokeWidth="1.3" />
          {/* Gulf feeder */}
          <path d="M 308 252 Q 286 242 276 226" strokeOpacity="0.24" strokeWidth="1.3" />
          {/* Far East / Singapore lane */}
          <path d="M 308 252 Q 368 232 415 275" strokeOpacity="0.24" strokeWidth="1.4" />
        </g>

        {/* Animated luminous flow traces */}
        <g fill="none" strokeLinecap="round" filter="url(#sdSoftGlow)">
          <path
            d="M 308 252 Q 252 182 246 168"
            stroke="url(#sdArcBright)"
            strokeWidth="2.1"
            strokeDasharray="6 10"
            className="sd-arc-flow"
          />
          <path
            d="M 308 252 Q 220 144 218 134"
            stroke="#5EEAD4"
            strokeOpacity="0.72"
            strokeWidth="1.4"
            strokeDasharray="4 12"
            className="sd-arc-flow"
            style={{ animationDuration: '4.8s' }}
          />
          <path
            d="M 308 252 Q 368 232 415 275"
            stroke="#5EEAD4"
            strokeOpacity="0.68"
            strokeWidth="1.4"
            strokeDasharray="5 11"
            className="sd-arc-flow"
            style={{ animationDuration: '4.2s' }}
          />
        </g>

        {/* Travelling vessel light pulses along primary corridors */}
        <g filter="url(#sdSoftGlow)">
          <circle r="5.5" fill="#2DD4BF" opacity="0.28">
            <animateMotion dur="5.5s" repeatCount="indefinite" path="M 308 252 Q 252 182 246 168" />
          </circle>
          <circle r="2.4" fill="#ECFDF5">
            <animateMotion dur="5.5s" repeatCount="indefinite" path="M 308 252 Q 252 182 246 168" />
          </circle>
          <circle r="2" fill="#99F6E4" opacity="0.9">
            <animateMotion dur="7.2s" begin="-2.4s" repeatCount="indefinite" path="M 308 252 Q 220 144 218 134" />
          </circle>
          <circle r="2" fill="#99F6E4" opacity="0.85">
            <animateMotion dur="6.4s" begin="-1.6s" repeatCount="indefinite" path="M 308 252 Q 368 232 415 275" />
          </circle>
        </g>

        {/* Port beacons */}
        {ports.map((p, idx) => (
          <g key={idx}>
            <circle
              cx={p.x}
              cy={p.y}
              r={p.r + 1.5}
              fill="none"
              stroke="#5EEAD4"
              strokeWidth="1.1"
              className="sd-beacon"
              style={{ animationDelay: p.delay }}
            />
            <circle cx={p.x} cy={p.y} r={p.r + 3} fill="#2DD4BF" opacity="0.18" />
            <circle cx={p.x} cy={p.y} r={p.r} fill="#CCFBF1" />
          </g>
        ))}
      </svg>

      {/* Frosted dark-glass route telemetry pills positioned clear of port beacons */}
      <div
        className="sd-pill-float absolute left-[76px] top-[188px] flex items-center gap-2 rounded-lg border border-[#5EEAD4]/25 bg-[#071D1F]/82 px-3 py-1.5 text-[12px] font-medium tracking-wide text-[#E6FFFA] shadow-[0_8px_24px_rgba(0,0,0,0.38)] backdrop-blur-md"
      >
        <span className="h-2 w-2 rounded-full bg-[#2DD4BF] shadow-[0_0_8px_#2DD4BF]" />
        <span>INNSA → TRMER</span>
      </div>

      <div
        className="sd-pill-float-slow absolute bottom-[106px] right-[88px] flex items-center gap-2 rounded-lg border border-[#5EEAD4]/20 bg-[#071D1F]/82 px-3 py-1.5 text-[12px] font-medium tracking-wide text-[#CCFBF1] shadow-[0_8px_24px_rgba(0,0,0,0.38)] backdrop-blur-md"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#5EEAD4]" />
        <span>Vessel Sailed</span>
      </div>
    </div>
  )
}
