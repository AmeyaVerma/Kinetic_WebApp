import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { flowFill, flowKeep, flowStand, flowTurn, flowUp } from '../../lib/flow'
import { ShippingScene } from './ShippingScene'
import { CardLogo } from './BootCard'
import { handoffKind, releasePagePaint, veilElapsed, type HandoffKind } from '../../lib/companyHandoff'

const NAME: Record<HandoffKind, string> = { rks: 'RKS Global Logistics', fedrex: 'Fedrex Terminals', kinetic: 'Kinetic Line' }

/**
 * The company veil (Siddharth, 20 Dec, styles/company-handoff.css): the company's own gradient with two slow glows, the logo
 * rising in on the glass, a small shipping scene (ShippingScene) and what is opening. The loading screen and the company intro both draw it, on one clock
 * (veilElapsed), so moving from one to the other never restarts the logo. `leaving` lifts it off the app underneath.
 */
export function CompanyVeil({ kind, leaving = false, waiting = false, onClick }: { kind: HandoffKind; leaving?: boolean; waiting?: boolean; onClick?: () => void }) {
  const [shown] = useState(() => Math.round(veilElapsed()))
  // 30 Dec (kr/132): the liquid is the colour screen. It stands there from the first frame after a reload, turns into this company's colours
  // straight after a sign-in, and rises from the foot of the page when nothing led here (a new tab).
  const [flow] = useState(() => {
    if (flowUp() || handoffKind()) { const ok = flowStand(kind); if (ok) flowTurn(kind); return ok }
    void flowFill(kind, { left: 0, top: window.innerHeight, width: window.innerWidth, height: 0 }, { ms: 750, r: 0 })
    return flowUp()
  })
  useEffect(() => (flow ? flowKeep() : undefined), [flow])
  // the veil now covers the page, so the page gets its own background back (index.html painted the gradient for the reload)
  useEffect(() => { releasePagePaint() }, [])
  const style = { '--veil-t': `-${shown}ms` } as CSSProperties
  return (
    <div
      className={`sd-veil sd-veil-${kind} ${waiting ? 'sd-veil-wait' : ''} ${leaving ? 'sd-veil-leave' : ''} ${flow ? 'is-flow' : ''}`}
      style={style}
      onClick={onClick}
      role={waiting ? 'status' : 'presentation'}
      aria-label={waiting ? `Opening ${NAME[kind]}` : undefined}
      aria-hidden={waiting ? undefined : true}
    >
      <div className="sd-veil-glow sd-veil-glow-a" aria-hidden="true" />
      <div className="sd-veil-glow sd-veil-glow-b" aria-hidden="true" />
      <div className="sd-veil-glow sd-veil-glow-c" aria-hidden="true" />
      {/* the ship (or the CFS truck) crosses the whole foot of the screen, in place of the thin loading line (Siddharth, 23 Dec) */}
      <ShippingScene kind={kind === 'fedrex' ? 'truck' : 'ship'} />
      <div className="sd-veil-core">
        <CardLogo kind={kind} />
        <p className="sd-veil-name">{`Opening ${NAME[kind]}`}</p>
      </div>
    </div>
  )
}

/** A loading step while a company is being opened: the veil instead of a spinner on a plain page. Anything else keeps `children`. */
export function VeilWhileOpening({ children }: { children: ReactNode }) {
  const kind = handoffKind()
  return kind ? <CompanyVeil kind={kind} waiting /> : <>{children}</>
}
