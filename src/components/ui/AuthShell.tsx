import { useState, type ReactNode } from 'react'
import { glowClock } from '../../lib/glowClock'
import { TradeGlobe } from '../brand/TradeGlobe'
import { ShippingDeskLogo } from '../brand/ShippingDeskLogo'
import { hostCompanyKind, loginBrand } from '../../lib/loginBrand'
import { brandedLoginKind } from '../../lib/companyAddress'
import { CompanyMark } from '../auth/CompanyMark'

/** The shared frame of the sign-in, reset-request, "check your inbox", OTP and new-password screens (K1).
 *  Glass look (Siddharth, 20 Dec; styles/auth-glass.css): the company's gradient hero with the globe on the left, the form on a glass
 *  card on the right. On a phone the hero fills the screen behind the card. Colours: neutral navy glass on shippingdesk.in itself; a company
 *  address keeps its own (RKS blue and red, Kinetic teal, Fedrex amber), in light and dark. Siddharth 20 Dec: ShippingDesk logo and name at the top, card in the middle, globe faded into the background. */
export const authInput = 'sd-auth-input text-sm max-md:text-base'
export const authLabel = 'sd-auth-label mb-1.5 mt-3.5 block text-xs font-semibold'
/** The sign-in button in the company's colour (gradient in dark), presses to .97 */
export const authButton =
  'sd-auth-btn press mt-[22px] w-full rounded-[8px] px-3 py-[13px] text-center text-sm font-semibold transition-transform duration-150 disabled:opacity-60'

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
}) {
  const brand = loginBrand()
  // Siddharth 20 Dec: the ShippingDesk sign-in (shippingdesk.in, www, previews) wears navy to teal glass from the ShippingDesk mark, not a company's colours.
  // A company address (rks., kinetic., fedrex.) keeps that company's colours.
  const desk = !hostCompanyKind()
  const [clock] = useState(glowClock)
  // Subdomains v2 (22 Dec): on rks. / kinetic. / fedrex.shippingdesk.in the company's own logo and name replace the ShippingDesk mark
  // at the top, and "Powered by ShippingDesk" sits small under the card. Off (as before) until VITE_SHARED_SESSION is set.
  const own = brandedLoginKind()
  return (
    <div className="sd-auth flex min-h-screen flex-col" data-brand={desk ? 'desk' : brand.kind} style={clock}>
      {/* Siddharth 20 Dec 2:31 PM: the globe becomes part of the background (large, faded, half off the bottom-right corner, no labels),
          the ShippingDesk logo and name sit at the top, and the sign-in card is in the middle. */}
      <div className="sd-auth-globe" aria-hidden="true">
        <TradeGlobe hue={desk ? 0 : brand.globeHue} maxSize={760} pills={false} bodyAlpha={0.14} glow />
      </div>
      <header className="relative z-10 flex shrink-0 items-center px-6 pt-6 md:px-10 md:pt-8">
        {own ? <CompanyMark kind={own} size={38} nameClass="text-white" onDark /> : <ShippingDeskLogo size={34} tone="dark" className="whitespace-nowrap text-white" />}
      </header>
      {/* UI v2 (Siddharth, 22 Dec): the page gradient drifts slowly under the glows (shared-v2.css); colours as before */}
      <div className="sd-bg-move" aria-hidden="true" />
      {/* UI v2 layout (22 Dec mockup): headline on the left, the card on the right on a wide screen; stacked on a phone.
          Siddharth 1:11 AM: "remove the description for shipping desk and the company names on the login page", so the headline stands alone. */}
      <main className="sd-auth-main relative z-10 mx-auto flex w-full max-w-[1180px] flex-1 flex-col items-center justify-center gap-7 px-5 pb-16 pt-6 lg:flex-row lg:justify-between lg:gap-14 lg:px-10">
        <div className="sd-auth-head w-full max-w-[460px] text-center lg:max-w-[560px] lg:text-left">
          <h1 className="text-[28px] font-bold leading-[1.1] tracking-[-0.02em] md:text-[32px]">Every shipment,<br className="hidden lg:block" /> <span className="sd-auth-head-accent">one clear picture.</span></h1>
        </div>
        <div className="sd-auth-card rise-in w-full max-w-[420px] shrink-0">
          <h2 className="mb-1.5 font-sans text-[26px] font-bold leading-tight tracking-[-0.02em]">{title}</h2>
          {subtitle && <p className="sd-auth-muted mb-[22px] text-sm">{subtitle}</p>}
          {!subtitle && <div className="mb-[22px]" />}
          {children}
          {footer && <div className="sd-auth-muted mt-5 text-center text-[12px]">{footer}</div>}
          {own && <div className="sd-auth-muted mt-5 text-center text-[11px]" data-testid="powered-by">Powered by ShippingDesk</div>}
        </div>
      </main>
    </div>
  )
}
