import { useLayoutEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { flowDrain, flowFill, flowStand, flowTurn, flowUp, heroPool } from '../../lib/flow'
import { ShippingScene } from './ShippingScene'
import { CardLogo } from './BootCard'
import { useCompanyKind } from '../../lib/company'
import { handoffKind, releasePagePaint, veilElapsed, type HandoffKind } from '../../lib/companyHandoff'

const NAME: Record<HandoffKind, string> = { rks: 'RKS Global Logistics', fedrex: 'Fedrex Terminals', kinetic: 'Kinetic Line' }

/*
 * One opening screen (siddharth, 31 Dec: "why are the transitions glitching so much"; kr/142). The loading steps and the company's intro used to draw
 * their own copy each, and between two of them the logo and the ship went away. Now they only ask for it (CompanyVeil), and VeilHost at the root of
 * the app draws it once: it stays the same from the first step to the last. When nobody asks any more it waits a moment for the next step,
 * then the logo fades and the liquid runs off, so nobody is ever left behind it.
 */
type Ask = { kind: HandoffKind; leaving: boolean; waiting: boolean; onClick?: () => void }
const NEXT_STEP_MS = 700, LEAVE_MS = 800
let asks: { id: object; ask: Ask }[] = [], shownNow: Ask | null = null, timer: ReturnType<typeof setTimeout> | undefined
const hear = new Set<() => void>()
const tell = (a: Ask | null) => { shownNow = a; hear.forEach((f) => f()) }
function settleAsks() {
  clearTimeout(timer)
  const top = asks[asks.length - 1]?.ask
  if (top) { tell(top); return }
  if (!shownNow) return
  if (shownNow.leaving) { tell(null); return } // it has already left the screen
  const last = shownNow
  timer = setTimeout(() => {
    void flowDrain(heroPool(), LEAVE_MS)
    tell({ ...last, leaving: true, onClick: undefined })
    timer = setTimeout(() => tell(null), LEAVE_MS)
  }, NEXT_STEP_MS)
}

/** Asks for the opening screen while it is mounted; draws nothing itself. `leaving` lifts it off the app underneath. */
export function CompanyVeil({ kind, leaving = false, waiting = false, onClick }: { kind: HandoffKind; leaving?: boolean; waiting?: boolean; onClick?: () => void }) {
  const [id] = useState(() => ({}))
  useLayoutEffect(() => {
    const at = asks.findIndex((a) => a.id === id), mine = { id, ask: { kind, leaving, waiting, onClick } }
    if (at < 0) asks.push(mine); else asks[at] = mine
    settleAsks()
  }) // each time it is drawn: onClick is a new function then
  useLayoutEffect(() => () => { asks = asks.filter((a) => a.id !== id); settleAsks() }, [id])
  return null
}

/** Draws the opening screen, once for the whole app (main.tsx). On the page itself: the liquid sheet lies over the app, and the logo and the ship over the liquid. */
export function VeilHost() {
  const ask = useSyncExternalStore((f) => { hear.add(f); return () => { hear.delete(f) } }, () => shownNow)
  return ask ? createPortal(<VeilView key={ask.kind} {...ask} />, document.body) : null
}

/**
 * The company veil (Siddharth, 20 Dec, styles/company-handoff.css): the company's own gradient with two slow glows, the logo
 * rising in on the glass, a small shipping scene (ShippingScene) and what is opening. The loading screen and the company intro share it, on one clock
 * (veilElapsed). `leaving` lifts it off the app underneath.
 */
function VeilView({ kind, leaving, waiting, onClick }: Ask) {
  const [shown] = useState(() => Math.round(veilElapsed()))
  // 30 Dec (kr/132): the liquid is the colour screen. It stands there from the first frame after a reload, turns into this company's colours
  // straight after a sign-in, and rises from the foot of the page when nothing led here (a new tab).
  const [flow] = useState(() => {
    if (flowUp() || handoffKind()) { const ok = flowStand(kind); if (ok) flowTurn(kind); return ok }
    void flowFill(kind, { left: 0, top: window.innerHeight, width: window.innerWidth, height: 0 }, { ms: 750, r: 0 })
    return flowUp()
  })
  // the veil now covers the page, so the page gets its own background back (index.html painted the gradient for the reload)
  useLayoutEffect(() => { releasePagePaint() }, [])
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

/** A loading step while a company is being opened (picked, or straight after a sign-in): the veil instead of a spinner on a plain page. Anything else keeps `children`. */
export function VeilWhileOpening({ children }: { children: ReactNode }) {
  const own = useCompanyKind(), [covered] = useState(flowUp)
  const kind = handoffKind() ?? (covered ? own : null)
  return kind ? <CompanyVeil kind={kind} waiting /> : <>{children}</>
}
