import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { RksGlassLogo } from '../layout/RksGlassLogo'
import { handoffKind, releasePagePaint, veilElapsed, type HandoffKind } from '../../lib/companyHandoff'

const NAME: Record<HandoffKind, string> = { rks: 'RKS Global Logistics', fedrex: 'Fedrex Terminals', kinetic: 'Kinetic Line' }

/**
 * The company veil (Siddharth, 20 Dec, styles/company-handoff.css): the company's own gradient with two slow glows, the logo
 * rising in on the glass, its name, and a thin line. The loading screen and the company intro both draw it, on one clock
 * (veilElapsed), so moving from one to the other never restarts the logo. `leaving` lifts it off the app underneath.
 */
export function CompanyVeil({ kind, leaving = false, waiting = false, onClick }: { kind: HandoffKind; leaving?: boolean; waiting?: boolean; onClick?: () => void }) {
  const [shown] = useState(() => Math.round(veilElapsed()))
  // the veil now covers the page, so the page gets its own background back (index.html painted the gradient for the reload)
  useEffect(() => { releasePagePaint() }, [])
  const style = { '--veil-t': `-${shown}ms` } as CSSProperties
  return (
    <div
      className={`sd-veil sd-veil-${kind} ${waiting ? 'sd-veil-wait' : ''} ${leaving ? 'sd-veil-leave' : ''}`}
      style={style}
      onClick={onClick}
      role={waiting ? 'status' : 'presentation'}
      aria-label={waiting ? `Opening ${NAME[kind]}` : undefined}
      aria-hidden={waiting ? undefined : true}
    >
      <div className="sd-veil-glow sd-veil-glow-a" aria-hidden="true" />
      <div className="sd-veil-glow sd-veil-glow-b" aria-hidden="true" />
      <div className="sd-veil-glow sd-veil-glow-c" aria-hidden="true" />
      <div className="sd-veil-core">
        {kind === 'rks'
          ? <RksGlassLogo className="sd-veil-logo sd-veil-logo-rks" />
          : kind === 'kinetic'
            ? <img src="/brand/kinetic-line-light.png" alt="Kinetic Line" className="sd-veil-logo sd-veil-logo-kl" draggable={false} />
            : <img src="/brand/fedrex-mark-white.png" alt="Fedrex Terminals" className="sd-veil-logo sd-veil-logo-fx" draggable={false} />}
        <p className="sd-veil-name">{NAME[kind]}</p>
        <div className="sd-veil-line" aria-hidden="true"><span /></div>
      </div>
    </div>
  )
}

/** A loading step while a company is being opened: the veil instead of a spinner on a plain page. Anything else keeps `children`. */
export function VeilWhileOpening({ children }: { children: ReactNode }) {
  const kind = handoffKind()
  return kind ? <CompanyVeil kind={kind} waiting /> : <>{children}</>
}
