import { useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import { NAV_ITEMS, type NavItem } from './nav'
import { useUiStore } from '../../store/useUiStore'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { ROLE_LABELS, effectiveAccess } from '../../lib/rbac'
import { useTabAccess } from '../../lib/tabAccess'
import { useCompanyBrand } from '../../lib/useCompanyBrand'

/** Order inside each RKS group (the brief's order); anything not listed keeps its place after these. */
const ORDER = ['/home', '/freight', '/accounts', '/tracker', '/soa', '/agents', '/customers', '/approvals', '/reports', '/settings', '/master', '/admin/users', '/admin/safety']
const rank = (p: string) => { const i = ORDER.indexOf(p); return i < 0 ? 99 : i }

const GROUPS: { key: NonNullable<NavItem['group']>; title?: string }[] = [
  { key: 'main' },
  { key: 'network', title: 'SOA / Network' },
  { key: 'control', title: 'Control' },
]

function Brand() {
  const brand = useCompanyBrand()
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? brand.shortName)
  return (
    <div className="flex items-center gap-2.5 px-2 pb-[18px] pt-1.5">
      <div className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-[9px] ${brand.dark ? 'bg-sidea' : 'bg-white'}`}>
        {brand.logoUrl ? <img src={brand.logoUrl} alt={brand.shortName} className="h-[26px] w-[26px] object-contain" /> : <span className="text-[11px] font-bold text-acc">{brand.initials}</span>}
      </div>
      <div className="min-w-0 leading-tight">
        <b className="block truncate text-[13.5px] font-bold text-white" title={companyName}>{companyName}</b>
        <span className="text-[11.5px] text-[#7c8aa3]">Logistics ERP</span>
      </div>
    </div>
  )
}

export function RksSidebarContent() {
  const approvalsPending = useDataStore((s) => s.approvals.filter((a) => a.status === 'Pending').length)
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = viewAsRole ?? user?.role ?? 'admin'
  const overrides = viewAsRole ? undefined : user?.overrides
  const hasTab = useTabAccess()
  const visible = NAV_ITEMS.filter((i) => (!i.only || i.only === 'rks') && effectiveAccess(role, overrides, i.module) !== 'none' && hasTab(i.module))
  const initials = (user?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className="flex h-full flex-col bg-side px-3 py-4 text-sidei">
      <Brand />
      <nav className="-mx-3 flex-1 overflow-y-auto px-3" aria-label="Main">
        {GROUPS.map((g) => {
          const items = visible.filter((i) => (i.group ?? 'control') === g.key).sort((a, b) => rank(a.path) - rank(b.path))
          if (!items.length) return null
          return (
            <div key={g.key}>
              {g.title && <div className="px-2.5 pb-1.5 pt-3.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#5d6b84]">{g.title}</div>}
              {items.map((item) => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    onClick={() => useUiStore.getState().closeSidebar()}
                    className={({ isActive }) => `relative mb-0.5 flex items-center gap-[11px] rounded-[8px] px-2.5 py-[9px] text-[13.5px] font-medium transition-colors ${isActive ? 'bg-sidea text-white' : 'text-sidei hover:bg-sidea hover:text-white'}`}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="nav-bar absolute -left-3 bottom-2 top-2 w-[3px] rounded-r-[3px] bg-acc" />}
                        <Icon size={17} strokeWidth={1.7} className="shrink-0" />
                        <span className="flex-1">{item.labelFor?.rks ?? item.label}</span>
                        {item.badgeKey === 'approvals' && approvalsPending > 0 && (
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
      {user && (
        <div className="mt-2 flex items-center gap-2.5 border-t border-white/10 p-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-acc text-xs font-bold text-accink">{initials}</div>
          <div className="min-w-0 leading-tight">
            <b className="block truncate text-[13px] font-semibold text-white">{user.name}</b>
            <span className="text-[11.5px] text-[#7c8aa3]">{ROLE_LABELS[user.role]}</span>
          </div>
        </div>
      )}
    </div>
  )
}

export function RksSidebar() {
  const { sidebarOpen, closeSidebar } = useUiStore()
  useEffect(() => { if (!sidebarOpen) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSidebar() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [sidebarOpen, closeSidebar])
  return (
    <>
      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 lg:block"><RksSidebarContent /></aside>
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
