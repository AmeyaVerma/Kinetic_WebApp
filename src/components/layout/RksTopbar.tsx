import { Menu } from 'lucide-react'
import { GlobalSearch } from './GlobalSearch'
import { RksNotifications } from './RksNotifications'
import { CompanySwitcher } from './CompanySwitcher'
import { ThemeMoonButton } from './ThemeToggle'
import { useUiStore } from '../../store/useUiStore'
import type { AppUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'

/** RKS top bar (U1): 60 px, card background, company switcher, search with Ctrl K, moon button, bell (the profile menu lives in the sidebar). */
export function RksTopbar(_props: { user: AppUser }) {
  const { toggleSidebar } = useUiStore()
  const pendingApprovals = useDataStore((s) => s.approvals.filter((a) => a.status === 'Pending').length)

  return (
    <header className="sticky top-0 z-30 flex h-[60px] shrink-0 items-center gap-2.5 border-b border-line bg-card px-3 sm:gap-3.5 sm:px-5 lg:px-7">
      <button
        onClick={toggleSidebar}
        aria-label={pendingApprovals > 0 ? `Menu, ${pendingApprovals} approvals waiting` : 'Menu'}
        className="relative flex h-9 w-9 items-center justify-center rounded-[8px] text-mut hover:bg-hov lg:hidden"
      >
        <Menu size={20} />
        {pendingApprovals > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-er px-1 text-center text-[10px] font-bold leading-4 text-white">{pendingApprovals > 9 ? '9+' : pendingApprovals}</span>}
      </button>

      <CompanySwitcher />
      <div className="flex min-w-0 flex-1"><GlobalSearch /></div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        <ThemeMoonButton />
        <RksNotifications />
      </div>
    </header>
  )
}
