import { useAfter } from './Loading'
import { LiquidBack } from './Liquid'
import { VoyageLine } from './ShippingScene'
import { KineticLogo } from '../brand/KineticLogo'
import { ShippingDeskLogo } from '../brand/ShippingDeskLogo'
import { RksGlassLogo } from '../layout/RksGlassLogo'
import type { CompanyKind } from '../../lib/companyKind'

/** A company's logo in its own colours for a white (or dark) card: the opening screen and the loading screens. */
export function CardLogo({ kind }: { kind: CompanyKind | null }) {
  if (kind === 'rks') return <RksGlassLogo className="sd-card-logo sd-card-logo-rks" />
  if (kind === 'kinetic') return <KineticLogo className="sd-card-logo sd-card-logo-kl" />
  if (kind === 'fedrex') return <span className="sd-card-logo sd-card-logo-fx"><img src="/brand/fedrex-clear.png" width={640} height={140} alt="Fedrex Terminals" className="dark:hidden" draggable={false} /><img src="/brand/fedrex-mark-white.png" alt="Fedrex Terminals" className="hidden dark:block" draggable={false} /></span>
  return <ShippingDeskLogo size={34} className="sd-card-logo whitespace-nowrap" />
}

/**
 * The loading screen before the app shows: a refresh, "Loading your companies", checking the sign-in (siddharth, 30 Dec: "the loading screens dont
 * match the ui anymore, make them match the ui for every company"; kr/132). The app's own white page with one card that has the company's liquid in it,
 * like the sign-in card, the chooser's cards and the banner. ShippingDesk's colours until the company is known. It fades in after a moment,
 * so a quick refresh does not flash it.
 */
export function BootCard({ kind, text }: { kind: CompanyKind | null; text?: string }) {
  const slow = useAfter(6000)
  return (
    <div className="sd-boot" data-co={kind ?? 'desk'} role="status" aria-live="polite" data-testid="boot-card">
      <div className="sd-boot-card">
        <LiquidBack />
        <CardLogo kind={kind} />
        <VoyageLine truck={kind === 'fedrex'} />
        <p className="sd-boot-text">{(text ?? 'Loading').replace(/[….]+$/, '')}</p>
        <p className="sd-boot-slow">{slow ? 'Still working. Your connection may be slow.' : '\u00a0'}</p>
      </div>
    </div>
  )
}
