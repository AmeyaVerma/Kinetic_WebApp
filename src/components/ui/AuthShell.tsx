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
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-[#E6EEF3] via-[#D6E6EA] to-[#C4E0DC] px-4 py-8 dark:from-[#0B1220] dark:via-[#0F1A2E] dark:to-[#10243A]">
      {/* Soft colour blobs the glass blurs over */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-24 h-[420px] w-[420px] rounded-full bg-[#5EC4B6]/50 blur-3xl dark:bg-[#0E7490]/40" />
        <div className="absolute -bottom-32 -right-20 h-[460px] w-[460px] rounded-full bg-[#7FA8E0]/50 blur-3xl dark:bg-[#4338CA]/30" />
        <div className="absolute left-1/2 top-1/3 h-[300px] w-[300px] -translate-x-1/2 rounded-full bg-[#A7E3C8]/50 blur-3xl dark:bg-[#047857]/30" />
      </div>

      <div className="auth-glass rise-in relative w-full max-w-[420px] overflow-hidden rounded-[24px] px-6 py-8 sm:px-8">
        <div className="relative">
          <div className="mb-5 flex justify-center">
            <span className="rounded-[14px] bg-white px-3 py-1.5 shadow-sm ring-1 ring-black/5">
              <img src="/icons/icon-192.png" alt="RKS Global Logistics" className="h-14 w-auto" />
            </span>
          </div>
          <h1 className="text-center font-display text-2xl font-bold text-heading">{title}</h1>
          {subtitle && <p className="mt-1 text-center text-[13px] text-muted">{subtitle}</p>}
          <div className="mt-5">{children}</div>
          {footer && <div className="mt-5 text-center text-[11px] text-muted">{footer}</div>}
        </div>
      </div>
    </div>
  )
}
