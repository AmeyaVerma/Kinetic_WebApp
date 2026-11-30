import type { ReactNode } from 'react'

/** The shared frame of the sign-in, reset-request, "check your inbox" and new-password screens (Launch kit C2/E, from LAUNCH_KIT_samples.html). */
export const authInput = 'w-full rounded-[14px] border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-heading placeholder:text-muted focus:border-primary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-primary/30'
export const authLabel = 'mb-1.5 block text-[12.5px] font-semibold text-heading'

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-surface-2 to-bg px-4 py-10">
      <div className="w-full max-w-[380px]">
        <div className="rise-in rounded-[20px] border border-line bg-surface p-[26px] shadow-[0_8px_30px_rgba(15,23,42,0.08)]">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-gradient-to-br from-primary to-primary-hover font-display text-[13px] font-extrabold text-white" aria-hidden="true">RK</span>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">RKS Global Logistics</span>
          </div>
          <h1 className="font-display text-xl font-bold text-heading">{title}</h1>
          {subtitle && <p className="mt-1 text-[13px] text-muted">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-[11px] text-muted">{footer}</div>}
      </div>
    </div>
  )
}
