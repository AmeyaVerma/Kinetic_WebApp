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

export { TradeGlobe } from './TradeGlobe'
