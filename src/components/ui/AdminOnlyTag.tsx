import { Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { useSimpleView } from '../../lib/simpleView'

/** The "Admin only" tag next to money blocks and Admin-only sections (spec section 3). Shows only to an Admin, as a reminder that staff never see the block. */
export function AdminOnlyTag({ label = 'Admin only', className = '' }: { label?: string; className?: string }) {
  const simple = useSimpleView(), rks = useCompanyKind() === 'rks'
  if (simple && rks) return null // audit F182: the MD view is an Admin's own, so the label tells him nothing
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-chip border border-border bg-surface-head px-1.5 py-[2px] text-fs-caption font-medium text-text-muted ${className}`}>
      <Lock size={10} aria-hidden="true" /> {label}
    </span>
  )
}

/** True for an Admin who is not previewing another role. Money blocks render only when this is true until T4's money_visible() check lands. */
export function useIsAdminView(): boolean {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const previewAs = useAuthStore((s) => s.previewAs)
  return String(previewAs?.role ?? viewAsRole ?? user?.role ?? '') === 'admin'
}

/** Renders its children only in the Admin view (money, SOA, rates). Staff get nothing, not a hidden block. */
export function AdminOnly({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return <>{useIsAdminView() ? children : fallback}</>
}
