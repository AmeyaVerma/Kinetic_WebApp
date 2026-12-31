import './kineticLogo.css'
import type { CSSProperties } from 'react'

/**
 * The Kinetic Line logo from its real artwork, in four stacked layers (three arrows and the wordmark), so it can be revealed in steps.
 * - tone "auto": black wordmark on light screens, white in dark mode; "light": always white (for dark backgrounds such as the intro).
 * - play: the arrows slide in one after another, then the wordmark fades in. "Reduce motion" shows the finished logo at once.
 */
export function KineticLogo({ play = false, tone = 'auto', width, className = '' }: { play?: boolean; tone?: 'auto' | 'light'; width?: number; className?: string }) {
  return (
    <span className={`kl-logo kl-logo-${tone} ${play ? 'kl-logo-play' : ''} ${className}`} style={width ? ({ '--kl-logo-w': `${width}px` } as CSSProperties) : undefined}
      role="img" aria-label="Kinetic Line">
      <img className="kl-logo-a1" src="/brand/kinetic-line-arrow-1.webp" width={1600} height={236} alt="" draggable={false} />
      <img className="kl-logo-a2" src="/brand/kinetic-line-arrow-2.webp" width={1600} height={236} alt="" draggable={false} />
      <img className="kl-logo-a3" src="/brand/kinetic-line-arrow-3.webp" width={1600} height={236} alt="" draggable={false} />
      <img className="kl-logo-word" src="/brand/kinetic-line-word.webp" width={1600} height={236} alt="" draggable={false} />
    </span>
  )
}
