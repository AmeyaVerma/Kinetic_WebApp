import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Menu, LogOut, Settings, Download, ChevronDown } from 'lucide-react'
import { GlobalSearch } from './GlobalSearch'
import { RksNotifications } from './RksNotifications'
import { CompanySwitcher } from './CompanySwitcher'
import { ThemeToggle } from './ThemeToggle'
import { useUiStore } from '../../store/useUiStore'
import { useAuthStore } from '../../store/useAuthStore'
import type { AppUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { ROLE_LABELS, effectiveAccess } from '../../lib/rbac'
import { canPromptInstall, isIos, isStandalone, promptInstall } from '../../lib/push'

/** RKS top bar (U1): 60 px, card background, company switcher, search with Ctrl K, theme toggle, bell, profile menu. */
export function RksTopbar({ user }: { user: AppUser }) {
  const { toggleSidebar, reduceMotion, setReduceMotion } = useUiStore()
  const { signOut, signOutForgetDevice } = useAuthStore()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => { setMenuOpen(false) }, [pathname])
  const pendingApprovals = useDataStore((s) => s.approvals.filter((a) => a.status === 'Pending').length)
  const canSeeSettings = effectiveAccess(user.role, user.overrides, 'settings') !== 'none'
  const initials = user.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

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
        <span className="hidden sm:inline-flex"><ThemeToggle compact /></span>
        <RksNotifications />
        <div className="relative">
          <button onClick={() => setMenuOpen((v) => !v)} aria-label="Profile menu" aria-expanded={menuOpen} className="flex items-center gap-2 rounded-[8px] p-0.5 hover:bg-hov">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-acc text-xs font-bold text-accink">{initials}</div>
            <ChevronDown size={14} className="hidden text-mut sm:block" />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 z-20 mt-2 w-60 overflow-hidden rounded-[8px] border border-line bg-card py-1 shadow-card">
                <div className="border-b border-line px-3 py-2">
                  <p className="text-[13px] font-semibold text-ink">{user.name}</p>
                  <p className="font-mono text-[11px] text-mut">{user.email}</p>
                  <p className="mt-1 text-[11px] text-mut">Role: {ROLE_LABELS[user.role]}</p>
                </div>
                <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
                  <span className="text-xs font-medium text-ink">Theme</span>
                  <ThemeToggle compact />
                </div>
                {canSeeSettings && (
                  <button onClick={() => { setMenuOpen(false); navigate('/settings') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                    <Settings size={14} /> Settings
                  </button>
                )}
                {!isStandalone() && (canPromptInstall() || isIos()) && (
                  <button onClick={() => { if (canPromptInstall()) { setMenuOpen(false); void promptInstall() } }} className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                    <Download size={14} className="mt-0.5 shrink-0" />
                    <span>Install the app{isIos() && !canPromptInstall() && <span className="block text-[11px] font-normal text-mut">Tap Share, then Add to Home Screen.</span>}</span>
                  </button>
                )}
                <label className="flex w-full cursor-pointer items-center justify-between gap-2 border-t border-line px-3 py-2.5 text-xs font-medium text-ink hover:bg-hov">
                  <span>Reduce animations</span>
                  <input type="checkbox" className="accent-[var(--acc)]" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} />
                </label>
                <button onClick={() => { setMenuOpen(false); void signOut() }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                  <LogOut size={14} /> Log out
                </button>
                <button onClick={() => { setMenuOpen(false); void signOutForgetDevice() }} title="Also removes this device from your remembered devices, so the next sign-in here starts fresh" className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                  <LogOut size={14} /> Log out and forget this device
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  )
}
