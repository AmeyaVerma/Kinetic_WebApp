import type { ReactNode } from 'react'

/** The shared frame of the sign-in, reset-request, "check your inbox" and new-password screens. */
export const authInput =
  'w-full rounded-[12px] border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-heading placeholder:text-muted focus:border-primary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-primary/30'
export const authLabel = 'mb-1.5 block text-[12.5px] font-semibold text-heading'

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
    <div className="flex min-h-screen items-center justify-center bg-[#DCE6EC] px-4 py-8 dark:bg-[#0B111A]">
      <div className="rise-in grid w-full max-w-[960px] grid-cols-1 gap-4 rounded-[26px] border border-[#E1E7EF] bg-surface p-4 shadow-[0_24px_60px_rgba(15,23,42,0.10)] dark:border-[#243247] dark:bg-[#131C2B] sm:gap-6 sm:p-5 md:min-h-[560px] md:grid-cols-[1.05fr_0.95fr]">
        {/* Left side: clean high-resolution container vessel panel */}
        <div className="relative min-h-[200px] overflow-hidden rounded-[18px] md:min-h-full">
          <img
            src="/rks-login-ship.webp"
            alt="Container vessel sailing at sea"
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        </div>

        {/* Right side: sign-in / password reset form */}
        <div className="flex flex-col justify-center px-2 py-3 sm:px-7 sm:py-6">
          <h1 className="font-display text-2xl font-bold text-heading">{title}</h1>
          {subtitle && <p className="mt-1 text-[13px] text-muted">{subtitle}</p>}
          <div className="mt-5">{children}</div>
          {footer && <div className="mt-5 text-center text-[11px] text-muted">{footer}</div>}
        </div>
      </div>
    </div>
  )
}
