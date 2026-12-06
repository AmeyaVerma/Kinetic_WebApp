import type { ReactNode } from 'react'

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
      {/* left: logo, promise, address. On a phone this is a thin band: logo and heading only. */}
      <div className="flex shrink-0 flex-col justify-between bg-[#0f3d3a] p-6 text-white md:w-[55%] md:p-16">
        <div className="flex items-center gap-4 md:block">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-white md:h-16 md:w-16">
            <img src="/icons/icon-192.png" alt="RKS Global Logistics" className="w-9 md:w-[50px]" />
          </div>
          <div>
            <h1 className="font-sans text-xl font-bold leading-[1.15] text-white md:mb-3.5 md:mt-7 md:text-[40px]">Every shipment,<br className="max-md:hidden" /> one clear picture.</h1>
            <p className="hidden max-w-[440px] text-base leading-normal opacity-80 md:block">Bookings, documents, containers and money, in one place.</p>
          </div>
        </div>
        <div className="hidden text-xs opacity-70 md:block">RKS Global Logistics Pvt. Ltd. · Saki Naka, Andheri East, Mumbai</div>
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
