import { NavLink } from 'react-router-dom'
import { Bell, ClipboardCheck, Boxes, House, Menu } from 'lucide-react'
import { NAV_ITEMS } from './nav'
import { useUiStore } from '../../store/useUiStore'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { effectiveAccess } from '../../lib/rbac'
import { useTabAccess } from '../../lib/tabAccess'
import { useCompanyKind } from '../../lib/company'

/**
 * Phone bottom bar (RKS, under 768 px): Home, Bookings, Approvals, Alerts, More. Only the tabs this person may open are shown (the same rule as the side menu).
 * Alerts opens the bell panel; More opens the full menu as a sheet. Hidden on tablets and desktops, where the side menu stays as it is.
 */
export const OPEN_ALERTS_EVENT = 'rks:open-alerts'
const TABS = [
  { path: '/home', label: 'Home', icon: House },
  { path: '/freight', label: 'Bookings', icon: Boxes },
  { path: '/approvals', label: 'Approvals', icon: ClipboardCheck },
]

export function MobileTabBar() {
  const kind = useCompanyKind()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const hasTab = useTabAccess()
  const pending = useDataStore((s) => s.approvals.filter((a) => a.status === 'Pending').length)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  if (kind !== 'rks') return null
  const role = viewAsRole ?? user?.role ?? 'admin'
  const overrides = viewAsRole ? undefined : user?.overrides
  const may = (path: string) => {
    const item = NAV_ITEMS.find((n) => n.path === path && (!n.only || n.only === kind))
    return !!item && effectiveAccess(role, overrides, item.module) !== 'none' && hasTab(item.module)
  }
  const base = 'relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[12px] font-medium'
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.08)] md:hidden">
      {TABS.filter((t) => may(t.path)).map((t) => (
        <NavLink key={t.path} to={t.path} end={t.path === '/home'} className={({ isActive }) => `${base} ${isActive ? 'text-primary' : 'text-body'}`}>
          <t.icon size={22} strokeWidth={2} />
          <span>{t.label}</span>
          {t.path === '/approvals' && pending > 0 && <span className="absolute right-[22%] top-1.5 min-w-[16px] rounded-full bg-accent-coral px-1 text-center text-[10px] font-bold text-white">{pending > 9 ? '9+' : pending}</span>}
        </NavLink>
      ))}
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_ALERTS_EVENT))} className={`${base} text-body`}>
        <Bell size={22} strokeWidth={2} /><span>Alerts</span>
      </button>
      <button type="button" onClick={toggleSidebar} className={`${base} text-body`}>
        <Menu size={22} strokeWidth={2} /><span>More</span>
      </button>
    </nav>
  )
}
