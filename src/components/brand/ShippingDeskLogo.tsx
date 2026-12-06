/**
 * 7 Dec (Phases 1 and 3): the ShippingDesk product mark (shippingdesk.in). A container stack riding a wave inside a rounded tile, plus the
 * wordmark. Pure SVG + text, so it is sharp at any size and follows the colour it is given. Company logos (RKS, Kinetic) stay inside the app.
 */
export function ShippingDeskMark({ size = 40, tone = 'light' }: { size?: number; tone?: 'light' | 'dark' }) {
  const bg = tone === 'light' ? '#ffffff' : '#0f3d3a'
  const ink = tone === 'light' ? '#0f3d3a' : '#ffffff'
  const accent = '#14b8a6'
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="ShippingDesk" className="shrink-0">
      <rect x="0" y="0" width="48" height="48" rx="12" fill={bg} />
      {/* containers */}
      <rect x="13" y="13" width="10" height="7" rx="1.2" fill={accent} />
      <rect x="24.5" y="13" width="10" height="7" rx="1.2" fill={ink} />
      <rect x="18.75" y="21.5" width="10" height="7" rx="1.2" fill={ink} opacity=".85" />
      {/* hull */}
      <path d="M9 30h30l-4.5 6.5H13.5Z" fill={ink} />
      {/* wave */}
      <path d="M7 40.5c3 0 3-2 6-2s3 2 6 2 3-2 6-2 3 2 6 2 3-2 6-2 3 2 4 2" fill="none" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

export function ShippingDeskLogo({ size = 40, tone = 'light', className = '' }: { size?: number; tone?: 'light' | 'dark'; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-3 ${className}`}>
      <ShippingDeskMark size={size} tone={tone} />
      <span className="font-sans font-bold leading-none tracking-tight" style={{ fontSize: Math.round(size * 0.55) }}>
        Shipping<span className="text-[#14b8a6]">Desk</span>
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
