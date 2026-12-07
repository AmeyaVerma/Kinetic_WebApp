import { NavLink } from 'react-router-dom'
import { ChevronsLeft, ChevronsRight } from 'lucide-react'
import { BrandMark } from './BrandMark'
import { NAV_ITEMS } from './nav'
import { useUiStore } from '../../store/useUiStore'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { effectiveAccess } from '../../lib/rbac'
import { useTabAccess } from '../../lib/tabAccess'
import { useCompanyKind } from '../../lib/company'

/** K3: the Kinetic menu follows the RKS order (Home, Bookings, Tracker, Accounts, then Customers and Agents, then Control); anything not listed keeps its place after these. */
const ORDER = ['/home', '/bookings', '/tracker', '/accounts', '/mnr', '/customers', '/portal/agent', '/soa', '/approvals', '/requests', '/reports', '/master', '/hr', '/admin/users']
const rank = (p: string) => { const i = ORDER.indexOf(p); return i < 0 ? 99 : i }

export function SidebarContent({ collapsed = false }: { collapsed?: boolean }) {
  const approvalsPending = useDataStore(
    (s) => s.approvals.filter((a) => a.status === 'Pending').length,
  )
  const { theme, setTheme, toggleCollapsed } = useUiStore()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = viewAsRole ?? user?.role ?? 'admin'
  const overrides = viewAsRole ? undefined : user?.overrides
  const kind = useCompanyKind()
  const hasTab = useTabAccess()
  const visibleItems = NAV_ITEMS.filter(
    (item) => (!item.only || item.only === kind) && effectiveAccess(role, overrides, item.module) !== 'none' && hasTab(item.module),
  ).sort((a, b) => rank(a.path) - rank(b.path))

  return (
    <div className="flex h-full flex-col bg-[var(--rail-bg)]">
      <BrandMark collapsed={collapsed} />

      <nav className="flex-1 space-y-1 overflow-y-auto px-3">
        {visibleItems.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={() => useUiStore.getState().closeSidebar()}
              className={({ isActive }) =>
                `group flex items-center gap-3 rounded-btn px-3 py-2.5 text-[13.5px] font-medium transition-colors ${
                  isActive
                    ? 'bg-primary text-primary-ink shadow-sm'
                    : 'text-[var(--rail-muted)] hover:bg-[var(--rail-hover)] hover:text-[var(--rail-ink)]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    size={18}
                    strokeWidth={2}
                    className={
                      isActive
                        ? 'text-primary-ink'
                        : 'text-[var(--rail-muted)] group-hover:text-[var(--rail-ink)]'
                    }
                  />
                  {!collapsed && <span className="flex-1">{item.labelFor?.[kind] ?? item.label}</span>}
                  {!collapsed && item.badgeKey === 'approvals' && (
                    <span className="rounded-badge bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-ink">
                      {approvalsPending}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          )
        })}
      </nav>

      {/* Theme toggle + collapse */}
      <div className="space-y-3 px-4 pb-5 pt-3">
        {!collapsed && (
          <div className="flex rounded-badge border border-[var(--rail-border)] bg-[var(--rail-hover)] p-1">
            {(['light', 'dark'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                className={`flex-1 rounded-badge py-1.5 text-xs font-medium capitalize transition-colors ${
                  theme === t
                    ? 'bg-primary text-primary-ink'
                    : 'text-[var(--rail-muted)] hover:text-[var(--rail-ink)]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        <button
          onClick={toggleCollapsed}
          className="hidden h-9 w-9 items-center justify-center rounded-full border border-[var(--rail-border)] text-[var(--rail-muted)] transition-colors hover:bg-[var(--rail-hover)] hover:text-[var(--rail-ink)] lg:flex"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>
      </div>
    </div>
  )
}

export function Sidebar() {
  const { sidebarOpen, closeSidebar, sidebarCollapsed } = useUiStore()

  return (
    <>
      {/* Desktop */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 border-r border-[var(--rail-border)] lg:block ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[226px]'
        } transition-[width] duration-200`}
      >
        <SidebarContent collapsed={sidebarCollapsed} />
      </aside>

      {/* Mobile slide-in drawer (no bottom nav, per spec) */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/30"
            onClick={closeSidebar}
          />
          <aside className="absolute left-0 top-0 h-full w-[260px] border-r border-[var(--rail-border)] shadow-xl max-md:w-full">
            <SidebarContent />
          </aside>
        </div>
      )}
    </>
  )
}
