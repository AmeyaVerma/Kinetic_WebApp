import type { ReactNode } from 'react'
import { ShippingDeskLogo } from '../brand/ShippingDeskLogo'
import { TradeGlobe } from '../brand/TradeGlobe'

/** The shared frame of the sign-in, reset-request, "check your inbox", OTP and new-password screens (K1): a dark teal panel and a form panel.
 *  Colours are fixed to the design file; the form panel follows light and dark. */
export const authInput =
  'w-full rounded-[8px] border border-[#cbd5e1] bg-white px-3 py-3 text-sm text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/30 dark:border-[#243049] dark:bg-[#131c2e] dark:text-[#f1f5f9] dark:focus:border-[#14b8a6] dark:focus:ring-[#14b8a6]/30 max-md:text-base'
export const authLabel = 'mb-1.5 mt-3.5 block text-xs font-semibold'
/** The solid sign-in button: teal, presses to .97 */
export const authButton =
  'press mt-[22px] w-full rounded-[8px] bg-[#0f766e] px-3 py-[13px] text-center text-sm font-semibold text-white transition-transform duration-150 hover:bg-[#0d6b64] disabled:opacity-60 dark:bg-[#14b8a6] dark:text-[#04201d] dark:hover:bg-[#2dc7b6]'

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
  return (
    <div className="flex min-h-screen flex-col bg-white text-[#0f172a] dark:bg-[#0b1220] dark:text-[#f1f5f9] md:flex-row">
      {/* left: logo, promise, rotating luminous trade globe. On a phone this is a compact header band. */}
      <div
        className="relative flex shrink-0 flex-col overflow-hidden bg-[#0b2b2b] p-6 text-white md:h-screen md:w-[55%] md:p-10 lg:p-14 xl:p-16"
        style={{ backgroundImage: 'radial-gradient(circle at 82% 18%, rgba(20, 184, 166, 0.16), transparent 46%), linear-gradient(145deg, #07191b 0%, #0b2b2b 48%, #0f3d3a 100%)' }}
      >
        <div className="relative z-10 flex shrink-0 items-center gap-4 md:block">
          <ShippingDeskLogo size={44} tone="dark" className="text-white md:hidden" />
          <ShippingDeskLogo size={56} tone="dark" className="hidden text-white md:inline-flex" />
          <div className="max-md:hidden">
            <h1 className="font-sans text-xl font-bold leading-[1.12] tracking-[-0.02em] text-white md:mb-3 md:mt-6 md:text-[34px] lg:mt-8 lg:text-[40px] xl:text-[42px]">Every shipment,<br className="max-md:hidden" /> one clear picture.</h1>
            <p className="hidden max-w-[420px] text-[15px] leading-relaxed text-[#cbd5e1] md:block lg:text-base">Bookings, documents, containers and money, in one place.</p>
          </div>
        </div>
        <div className="relative hidden min-h-0 flex-1 items-end justify-end pt-3 md:flex">
          <TradeGlobe />
        </div>
      </div>
      {/* right: the form */}
      <div className="flex flex-1 items-center justify-center px-6 py-10">
        <div className="rise-in w-full max-w-[360px]">
          <h2 className="mb-1.5 font-sans text-[28px] font-bold leading-tight text-[#0f172a] dark:text-[#f1f5f9]">{title}</h2>
          {subtitle && <p className="mb-[26px] text-sm text-[#64748b] dark:text-[#94a3b8]">{subtitle}</p>}
          {!subtitle && <div className="mb-[26px]" />}
          {children}
          {footer && <div className="mt-5 text-center text-[11px] text-[#64748b] dark:text-[#94a3b8]">{footer}</div>}
        </div>
      </div>
    </div>
  )
}
