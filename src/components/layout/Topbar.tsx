import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Menu, ChevronDown, LogOut, Settings, Building2, Download } from 'lucide-react'
import { GlobalSearch } from './GlobalSearch'
import { NotificationBell } from './NotificationBell'
import { RksNotifications } from './RksNotifications'
import { companyCode, useCompanyKind } from '../../lib/company'
import { useUiStore } from '../../store/useUiStore'
import { useAuthStore } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { ROLE_LABELS, effectiveAccess } from '../../lib/rbac'
import type { AppUser } from '../../store/useAuthStore'
import { canPromptInstall, isIos, isStandalone, promptInstall } from '../../lib/push'

export function Topbar({ user }: { user: AppUser }) {
  const { toggleSidebar, reduceMotion, setReduceMotion } = useUiStore()
  const { signOut, signOutForgetDevice } = useAuthStore()
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const activeCompany = companies.find((c) => c.id === activeCompanyId)
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => { setMenuOpen(false) }, [pathname]) // the menu closes once a page opens
  const companyKind = useCompanyKind()
  // phone: the Approvals count rides on the menu icon, since there is no bottom bar any more
  const pendingApprovals = useDataStore((s) => (companyKind === 'rks' ? s.approvals.filter((a) => a.status === 'Pending').length : 0))
  const canSeeSettings = effectiveAccess(user.role, user.overrides, 'settings') !== 'none'
  const initials = user.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/80 px-4 backdrop-blur-md lg:px-6">
      <button
        onClick={toggleSidebar}
        aria-label={pendingApprovals > 0 ? `Menu, ${pendingApprovals} approvals waiting` : 'Menu'}
        className="relative flex h-9 w-9 items-center justify-center rounded-btn text-[var(--icon)] hover:bg-surface-2 lg:hidden"
      >
        <Menu size={20} />
        {pendingApprovals > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-accent-coral px-1 text-center text-[10px] font-bold leading-4 text-white">{pendingApprovals > 9 ? '9+' : pendingApprovals}</span>}
      </button>

      {activeCompany && (
        <span
          title="The company everything you do belongs to. Switch it from the top of the left menu."
          className="hidden max-w-[10rem] shrink-0 items-center gap-1.5 rounded-badge sm:inline-flex border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary"
        >
          <Building2 size={12} className="shrink-0" /> <span className="truncate">{companyCode(activeCompany.name)}</span>
        </span>
      )}

      <GlobalSearch />

      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        {companyKind === 'rks' ? <RksNotifications /> : <NotificationBell />}

        {/* User menu */}
        <div className="relative border-l border-line pl-2.5 sm:pl-3">
          <button onClick={() => setMenuOpen((v) => !v)} className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
              {initials}
            </div>
            <div className="hidden leading-tight text-left sm:block">
              <p className="text-[13px] font-semibold text-heading">{user.name}</p>
              <p className="text-[11px] text-muted">{ROLE_LABELS[user.role]}</p>
            </div>
            <ChevronDown size={14} className="hidden text-muted sm:block" />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 z-20 mt-2 w-52 overflow-hidden rounded-btn border border-line bg-surface py-1 shadow-card">
                <div className="border-b border-line px-3 py-2">
                  <p className="text-[13px] font-semibold text-heading">{user.name}</p>
                  <p className="font-mono text-[11px] text-muted">{user.email}</p>
                  <p className="mt-1 text-[11px] text-muted">Role: {ROLE_LABELS[user.role]}</p>
                </div>
                {canSeeSettings && (
                  <button
                    onClick={() => { setMenuOpen(false); navigate('/settings') }}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-body hover:bg-surface-2"
                  >
                    <Settings size={14} /> Settings
                  </button>
                )}
                {companyKind === 'rks' && !isStandalone() && (canPromptInstall() || isIos()) && (
                  <button
                    onClick={() => { if (canPromptInstall()) { setMenuOpen(false); void promptInstall() } }}
                    className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-xs font-medium text-body hover:bg-surface-2"
                  >
                    <Download size={14} className="mt-0.5 shrink-0" />
                    <span>Install the app{isIos() && !canPromptInstall() && <span className="block text-[11px] font-normal text-muted">Tap Share, then Add to Home Screen.</span>}</span>
                  </button>
                )}
                <label className="flex w-full cursor-pointer items-center justify-between gap-2 border-t border-line px-3 py-2.5 text-xs font-medium text-body hover:bg-surface-2">
                  <span>Reduce animations</span>
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={reduceMotion}
                    onChange={(e) => setReduceMotion(e.target.checked)}
                  />
                </label>
                <button
                  onClick={() => { setMenuOpen(false); void signOut() }}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-body hover:bg-surface-2"
                >
                  <LogOut size={14} /> Log out
                </button>
                <button
                  onClick={() => { setMenuOpen(false); void signOutForgetDevice() }}
                  title="Also removes this device from your remembered devices, so the next sign-in here starts fresh"
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-body hover:bg-surface-2"
                >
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
