import type { ReactNode } from 'react'
import { TradeGlobe } from '../brand/TradeGlobe'
import { hostCompanyKind, loginBrand } from '../../lib/loginBrand'

/** The shared frame of the sign-in, reset-request, "check your inbox", OTP and new-password screens (K1).
 *  Glass look (Siddharth, 20 Dec; styles/auth-glass.css): the company's gradient hero with the globe on the left, the form on a glass
 *  card on the right. On a phone the hero fills the screen behind the card. Colours: neutral navy glass on shippingdesk.in itself; a company
 *  address keeps its own (RKS blue and red, Kinetic teal, Fedrex amber), in light and dark. No logo here (Ameya, 16 Dec). */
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
  return (
    <div className="sd-auth flex min-h-screen flex-col md:flex-row" data-brand={desk ? 'desk' : brand.kind}>
      {/* left: promise and the rotating trade globe on the company's gradient. Hidden on a phone, where the gradient is the page itself. */}
      <div className="sd-auth-hero relative hidden shrink-0 flex-col overflow-hidden text-white md:flex md:h-screen md:w-[55%] md:p-10 lg:p-14 xl:p-16">
        <div className="relative z-10 shrink-0">
          <h1 className="font-sans text-[34px] font-bold leading-[1.12] tracking-[-0.02em] text-white md:mb-3 md:mt-6 lg:mt-8 lg:text-[40px] xl:text-[42px]">Every shipment,<br /> one clear picture.</h1>
          <p className="max-w-[420px] text-[15px] leading-relaxed text-white/80 lg:text-base">Bookings, documents, containers and finance, in one place.</p>
        </div>
        <div className="relative flex min-h-0 flex-1 items-end justify-end pt-3">
          <TradeGlobe hue={desk ? 14 : brand.globeHue} />
        </div>
      </div>
      {/* right: the form on a glass card */}
      <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 md:px-8">
        <div className="mb-6 w-full max-w-[400px] text-white md:hidden">
          <p className="text-[24px] font-bold leading-[1.15] tracking-[-0.02em]">Every shipment, one clear picture.</p>
          <p className="mt-1.5 text-[13px] text-white/80">Bookings, documents, containers and finance, in one place.</p>
        </div>
        <div className="sd-auth-card rise-in w-full max-w-[400px]">
          <h2 className="mb-1.5 font-sans text-[26px] font-bold leading-tight tracking-[-0.02em]">{title}</h2>
          {subtitle && <p className="sd-auth-muted mb-[22px] text-sm">{subtitle}</p>}
          {!subtitle && <div className="mb-[22px]" />}
          {children}
          {footer && <div className="sd-auth-muted mt-5 text-center text-[12px]">{footer}</div>}
        </div>
      </div>
    </div>
  )
}
