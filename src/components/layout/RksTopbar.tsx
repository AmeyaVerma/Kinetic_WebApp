import { Menu } from 'lucide-react'
import { GlobalSearch } from './GlobalSearch'
import { RksNotifications } from './RksNotifications'
import { MyTodos } from './MyTodos'
import { MyViews } from './MyViews'
import { RksWarnings } from './RksWarnings'
import { CompanySwitcher } from './CompanySwitcher'
import { ThemeMoonButton } from './ThemeToggle'
import { useUiStore } from '../../store/useUiStore'
import { useAuthStore, type AppUser } from '../../store/useAuthStore'
import { useApprovalCount } from '../../lib/useApprovalCount'
import { useCompanyKind, useRksLook } from '../../lib/company'

/** "Admin view" or "Staff view", next to search (spec section 2). Preview-as-role shows the previewed side. */
export function ViewLabel({ user }: { user: AppUser }) {
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const previewAs = useAuthStore((s) => s.previewAs)
  const role = previewAs?.role ?? viewAsRole ?? user.role
  const admin = String(role) === 'admin'
  return (
    <span data-testid="view-label" className={`hidden shrink-0 whitespace-nowrap rounded-chip px-2 py-[3px] text-fs-caption font-semibold md:inline-flex ${admin ? 'bg-accent-tint text-accent' : 'bg-chip-booked-bg text-chip-booked-fg'}`}>
      {admin ? 'Admin view' : 'Staff view'}
    </span>
  )
}

/** Top bar (spec section 2): 60 px on the card surface. Company switcher, search (Ctrl K) with the Admin / Staff view label, theme, warnings, bell.
 *  The profile menu lives at the foot of the side rail. */
export function RksTopbar({ user }: { user: AppUser }) {
  const { toggleSidebar } = useUiStore()
  const isRks = useCompanyKind() === 'rks'
  const rksLook = useRksLook() // final decisions: the "Admin view" badge is removed for RKS; KR1: and for Kinetic
  const approvalCount = useApprovalCount()
  const pendingApprovals = isRks ? 0 : approvalCount // the Approvals page is gone at RKS, so no waiting count on the menu button (Kinetic keeps its Approvals page, PM answer 1)

  return (
    <header className="sticky top-0 z-30 flex h-topbar shrink-0 items-center gap-2.5 border-b border-border bg-surface px-3 font-sans sm:gap-3.5 sm:px-5 lg:px-page">
      <button
        onClick={toggleSidebar}
        aria-label={pendingApprovals > 0 ? `Menu, ${pendingApprovals} approvals waiting` : 'Menu'}
        className="relative flex h-9 w-9 items-center justify-center rounded-card text-text-muted hover:bg-surface-head lg:hidden"
      >
        <Menu size={20} />
        {pendingApprovals > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-4 text-surface">{pendingApprovals > 9 ? '9+' : pendingApprovals}</span>}
      </button>

      <div className="flex min-w-0 flex-1 items-center gap-2.5"><GlobalSearch />{!rksLook && <ViewLabel user={user} />}</div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        <CompanySwitcher />
        {/* mobile pass 20 Dec: on a phone the theme switch lives in My settings > Appearance, so search keeps its room */}
        <span className="hidden sm:contents"><ThemeMoonButton /></span>
        <RksWarnings />
        <MyViews />
        <MyTodos />
        <RksNotifications />
      </div>
    </header>
  )
}
