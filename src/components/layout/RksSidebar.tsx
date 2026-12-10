import { useAccess, moduleOpenByTicks } from '../../lib/access'
import { useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { LogOut, Download, ChevronUp, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { canPromptInstall, isIos, isStandalone, promptInstall } from '../../lib/push'
import { NAV_ITEMS, type NavItem } from './nav'
import { useUiStore } from '../../store/useUiStore'
import { useApprovalCount } from '../../lib/useApprovalCount'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { staffLabel, effectiveAccess } from '../../lib/rbac'
import { useTabAccess } from '../../lib/tabAccess'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useCompanyKind } from '../../lib/company'

/** Order inside each RKS group (the brief's order); anything not listed keeps its place after these. */
const ORDER = ['/home', '/bookings', '/freight', '/tracker', '/accounts', '/mnr', '/soa', '/agents', '/portal/agent', '/customers', '/approvals', '/requests', '/reports', '/settings', '/master', '/hr', '/admin/users', '/admin/safety']
const rank = (p: string) => { const i = ORDER.indexOf(p); return i < 0 ? 99 : i }

const GROUPS: { key: NonNullable<NavItem['group']>; title?: string }[] = [
  { key: 'main' },
  { key: 'network', title: 'SOA / Network' },
  { key: 'control', title: 'Control' },
]

/** Kinetic's extra items have no group of their own in nav.ts; they sit where RKS would put the nearest thing. */
const KINETIC_GROUP: Record<string, NonNullable<NavItem['group']>> = { '/mnr': 'main', '/portal/agent': 'network', '/requests': 'control', '/hr': 'control' }
const groupOf = (i: NavItem, kind: string) => i.group ?? (kind === 'kinetic' ? KINETIC_GROUP[i.path] : undefined) ?? 'control'

function Brand({ collapsed = false }: { collapsed?: boolean }) {
  const brand = useCompanyBrand()
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? brand.shortName)
  return (
    <div className={`flex items-center gap-2.5 pb-[18px] pt-1.5 ${collapsed ? 'justify-center' : 'px-2'}`}>
      <div className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-[9px] ${brand.dark ? 'bg-sidea' : 'bg-white'}`}>
        {brand.logoUrl ? <img src={brand.logoUrl} alt={brand.shortName} className="h-[26px] w-[26px] object-contain" /> : <span className="text-[11px] font-bold text-acc">{brand.initials}</span>}
      </div>
      {!collapsed && <div className="min-w-0 leading-tight">
        <b className="block truncate text-[13.5px] font-bold text-white" title={companyName}>{companyName}</b>
        <span className="text-[11.5px] text-[#7c8aa3]">Logistics ERP</span>
      </div>}
    </div>
  )
}

export function RksSidebarContent({ collapsed = false, onToggleCollapsed }: { collapsed?: boolean; onToggleCollapsed?: () => void } = {}) {
  const approvalsPending = useApprovalCount()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = viewAsRole ?? user?.role ?? 'admin'
  const overrides = viewAsRole ? undefined : user?.overrides
  const hasTab = useTabAccess()
  const kind = useCompanyKind()
  const access = useAccess()
  // 7 Dec (Phase 20): under Control only Settings shows to non-Admins.
  const visible = NAV_ITEMS.filter((i) => (!i.only || i.only === kind) && (kind === 'rks' && (i.module === 'accounts' || i.module === 'soa' || i.module === 'rks_agents' || i.module === 'reports' || i.module === 'master' || (i.module === 'approvals' && i.path === '/approvals') || i.path === '/admin/safety') && role !== 'admin' ? (i.path === '/approvals' ? access.can('appr.page.view') : i.path === '/admin/safety' ? access.any((k) => k.startsWith('settings.safety_') && k.endsWith('.view')) : i.module === 'master' ? access.any((k) => k.startsWith('master.') && k.endsWith('.view')) : i.module === 'reports' ? ['rep.bookings.view', 'rep.gp.view', 'rep.receivables.view', 'rep.shipments.view', 'rep.overdue.view', 'rep.exceptions.view'].some((k) => access.can(k)) : access.can(i.module === 'soa' ? 'soa.page.view' : i.module === 'rks_agents' ? 'agents.list.view' : 'acc.invoices.view')) : (viewAsRole ? effectiveAccess(role, overrides, i.module) !== 'none' : moduleOpenByTicks(i.module, role, access)) && hasTab(i.module)) && (kind !== 'rks' || role === 'admin' || i.group !== 'control' || i.path === '/settings' || i.path === '/reports' || i.path === '/master' || i.path === '/approvals' || i.path === '/admin/safety'))
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => { setMenuOpen(false) }, [pathname])
  const { reduceMotion, setReduceMotion } = useUiStore()
  const { signOut, signOutForgetDevice } = useAuthStore()
  const nav = useNavigate()
  const initials = (user?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className={`flex h-full flex-col bg-side py-4 text-sidei ${collapsed ? 'px-2' : 'px-3'}`}>
      <Brand collapsed={collapsed} />
      <nav className="-mx-3 flex-1 overflow-y-auto px-3" aria-label="Main">
        {GROUPS.map((g) => {
          const items = visible.filter((i) => groupOf(i, kind) === g.key).sort((a, b) => rank(a.path) - rank(b.path))
          if (!items.length) return null
          return (
            <div key={g.key}>
              {g.title && !collapsed && <div className="px-2.5 pb-1.5 pt-3.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#5d6b84]">{g.title}</div>}
              {items.map((item) => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    onClick={() => useUiStore.getState().closeSidebar()}
                    title={collapsed ? (item.labelFor?.[kind] ?? item.label) : undefined}
                    className={({ isActive }) => `relative mb-0.5 flex items-center gap-[11px] rounded-[8px] py-[9px] ${collapsed ? 'justify-center px-0' : 'px-2.5'} text-[13.5px] font-medium transition-colors ${isActive ? 'bg-sidea text-white' : 'text-sidei hover:bg-sidea hover:text-white'}`}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="nav-bar absolute -left-3 bottom-2 top-2 w-[3px] rounded-r-[3px] bg-acc" />}
                        <Icon size={17} strokeWidth={1.7} className="shrink-0" />
                        {!collapsed && <span className="flex-1">{item.labelFor?.[kind] ?? item.label}</span>}
                        {collapsed && item.badgeKey === 'approvals' && approvalsPending > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-acc" />}
                        {!collapsed && item.badgeKey === 'approvals' && approvalsPending > 0 && (
                          <span className="rounded-full bg-acc px-[7px] py-px text-[11px] font-bold text-accink">{approvalsPending}</span>
                        )}
                      </>
                    )}
                  </NavLink>
                )
              })}
            </div>
          )
        })}
      </nav>
      {onToggleCollapsed && (
        <button type="button" onClick={onToggleCollapsed} title={collapsed ? 'Expand the menu' : 'Collapse the menu to icons'} aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}
          className={`mt-1 flex items-center gap-2 rounded-[8px] px-2.5 py-2 text-xs text-[#7c8aa3] hover:bg-sidea hover:text-white ${collapsed ? 'justify-center' : ''}`}>
          {collapsed ? <ChevronsRight size={16} /> : <><ChevronsLeft size={16} /> Collapse menu</>}
        </button>
      )}
      {user && (
        <div className="relative mt-2 border-t border-white/10">
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className={`absolute bottom-full left-0 z-20 mb-2 ${collapsed ? 'w-56' : 'right-0'} overflow-hidden rounded-[8px] border border-line bg-card py-1 shadow-card`}>
                <div className="border-b border-line px-3 py-2">
                  <p className="truncate text-[13px] font-semibold text-ink">{user.name}</p>
                  <p className="truncate font-mono text-[11px] text-mut">{user.email}</p>
                  <p className="mt-1 text-[11px] text-mut">Role: {staffLabel(user.role, true)}</p>
                </div>
                {!isStandalone() && (canPromptInstall() || isIos()) && (
                  <button onClick={() => { if (canPromptInstall()) { setMenuOpen(false); void promptInstall() } }} className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                    <Download size={14} className="mt-0.5 shrink-0" />
                    <span>Install the app{isIos() && !canPromptInstall() && <span className="block text-[11px] font-normal text-mut">Tap Share, then Add to Home Screen.</span>}</span>
                  </button>
                )}
                <button onClick={() => { setMenuOpen(false); nav('/me') }} className="flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">My page</button>
                {access.can('mail.inbox.view') && <button onClick={() => { setMenuOpen(false); nav('/inbox') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">Mail and documents</button>}
                {user.role === 'admin' && <button onClick={() => { setMenuOpen(false); nav('/admin/database') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">Admin database</button>}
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
          <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-label="Profile menu" aria-expanded={menuOpen} className="relative z-20 mt-2 flex w-full items-center gap-2.5 rounded-[8px] p-2.5 text-left hover:bg-sidea">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-acc text-xs font-bold text-accink">{initials}</div>
            {!collapsed && <div className="min-w-0 flex-1 leading-tight">
              <b className="block truncate text-[13px] font-semibold text-white">{user.name}</b>
              <span className="text-[11.5px] text-[#7c8aa3]">{staffLabel(user.role, true)}</span>
            </div>}
            {!collapsed && <ChevronUp size={14} className={`shrink-0 text-[#7c8aa3] transition-transform ${menuOpen ? '' : 'rotate-180'}`} />}
          </button>
        </div>
      )}
    </div>
  )
}

export function RksSidebar() {
  const { sidebarOpen, closeSidebar } = useUiStore()
  // P3: the desktop menu collapses to icons; the choice is remembered for each person (per sign-in on this device)
  const uid = useCurrentUser()?.id ?? 'anon'
  const key = `sd.sidebar.collapsed.${uid}`
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  useEffect(() => { try { setCollapsed(localStorage.getItem(key) === '1') } catch { /* private mode */ } }, [key])
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem(key, c ? '0' : '1') } catch { /* private mode */ } return !c })
  useEffect(() => { if (!sidebarOpen) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSidebar() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [sidebarOpen, closeSidebar])
  return (
    <>
      <aside className={`sticky top-0 hidden h-screen shrink-0 transition-[width] lg:block ${collapsed ? 'w-[68px]' : 'w-[232px]'}`}><RksSidebarContent collapsed={collapsed} onToggleCollapsed={toggle} /></aside>
      {/* phone: a drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-label="Menu">
          <div className="absolute inset-0 bg-black/40" onClick={closeSidebar} />
          <aside className="absolute left-0 top-0 h-full w-[260px] max-w-[85vw] shadow-xl"><RksSidebarContent /></aside>
        </div>
      )}
    </>
  )
}
