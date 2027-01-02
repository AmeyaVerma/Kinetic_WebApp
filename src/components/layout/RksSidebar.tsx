import { useAccess, moduleOpenByTicks, bookingListOpen, useRoleOnlyView } from '../../lib/access'
import { useEffect, useRef, useState } from 'react'
import { useDismiss } from '../../lib/useDismiss'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { LogOut, Download, ChevronUp, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { canPromptInstall, isIos, isStandalone, promptInstall } from '../../lib/push'
import { NAV_ITEMS, navShownFor, simpleNav, type NavItem, KL_NAV, KL_NAV_GROUPS, klActivePath, klMdNav, type KlNavItem } from './nav'
import { useUiStore } from '../../store/useUiStore'
import { useApprovalCount } from '../../lib/useApprovalCount'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { staffLabel, effectiveAccess } from '../../lib/rbac'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useCompanyKind, rksLook as rksLookOf } from '../../lib/company'
import { openReportProblem } from '../ui/reportStore'
import { MyViewsRail } from './MyViews'
import { useExit } from '../ui/motionKit'
import { useMdParts, useMdView, useSimpleView } from '../../lib/simpleView'
import { useInboxLive } from '../../lib/inboxLive'
import { simplePageOpen } from '../../lib/simplePages'
import { useFeature, type FeatureKey } from '../../lib/features'

/** Order inside each RKS group (the brief's order); anything not listed keeps its place after these. */
const ORDER = ['/home', '/profit', '/rates', '/customers', '/agents', '/money', '/nvocc', '/enquiries', '/freight', '/mnr-tracking', '/delivery-orders', '/inbox', '/dnd', '/tracker', '/fleet', '/mnr', '/bl', '/do', '/finance', '/accounts', '/invoice-approvals', '/local-charges', '/soa', '/agreements', '/portal/agent', '/approvals', '/requests', '/reports', '/master', '/hr', '/admin/users', '/settings', '/admin/safety', '/admin/database', '/help']
export const rksNavRank = (p: string) => { const i = ORDER.indexOf(p); return i < 0 ? 99 : i }

export const RKS_NAV_GROUPS: { key: NonNullable<NavItem['group']>; title?: string }[] = [
  { key: 'main' },
  { key: 'equipment', title: 'Equipment' },
  { key: 'documents', title: 'Documents' },
  { key: 'figures', title: 'Figures' },
  { key: 'finance', title: 'Finance' },
  { key: 'network', title: 'Network' },
  { key: 'control', title: 'Control' },
]

const groupOf = (i: NavItem) => i.group ?? 'control'
const RKS_HIDDEN = new Set(['/tracker', '/agents', '/customers', '/approvals', '/admin/safety', '/admin/database', '/help'])
const RKS_ADMIN_HIDDEN = new Set([...RKS_HIDDEN].filter((p) => p !== '/agents' && p !== '/customers'))
const NONE = new Set<string>()
/** KR1 (16 Dec): Kinetic = RKS menu, except Approvals stays (PM answer 1: Kinetic keeps the Approvals page for its NVOCC approval types). */
const KL_HIDDEN = new Set([...RKS_HIDDEN].filter((p) => p !== '/approvals'))

function Brand({ collapsed = false }: { collapsed?: boolean }) {
  const brand = useCompanyBrand()
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? brand.shortName)
  // Final decisions (Shell): RKS shows its original logo on a white tile, never recoloured, and no company name text beside it
  if (brand.kind === 'rks') return (
    <div className={`flex items-center pb-[18px] pt-1.5 ${collapsed ? 'justify-center' : 'px-1'}`} data-testid="rks-brand">
      <div className={`flex items-center justify-center overflow-hidden rounded-card bg-[#FFFFFF] ${collapsed ? 'h-[40px] w-[44px] p-1' : 'h-[48px] w-full px-3 py-1.5'}`}>
        {brand.logoUrl ? <img src={brand.logoUrl} alt="RKS Global Logistics" className="max-h-full max-w-full object-contain" /> : <span className="text-fs-caption font-bold tracking-wide text-[#0A3FB4]">{collapsed ? 'RKS' : 'RKS Global Logistics'}</span>}
      </div>
    </div>
  )
  return (
    <div className={`flex items-center gap-2.5 pb-[18px] pt-1.5 ${collapsed ? 'justify-center' : 'px-2'}`}>
      {/* no letter placeholder: an empty tile of the same size until the logo is known (spec section 3, no logo letter flash) */}
      <div className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-card ${brand.dark ? 'bg-rail-active' : 'bg-surface'}`}>
        {brand.logoUrl ? <img src={brand.logoUrl} alt={brand.shortName} className="h-[26px] w-[26px] object-contain" /> : null}
      </div>
      {!collapsed && <div className="min-w-0 leading-tight">
        <b className="block truncate text-fs-section font-semibold text-[color:var(--rail-text-active)]" title={companyName}>{companyName}</b>
        <span className="text-fs-caption text-rail-caption">Logistics ERP</span>
      </div>}
    </div>
  )
}

/** The RKS menu items this person may open, by the same rules the side rail uses (shared with the RKS top bar). */
/** Order of two items in a group: an item's own rank first (simple view), else the usual order of its address. */
export const byNavRank = (a: Pick<NavItem, 'path' | 'rank'>, b: Pick<NavItem, 'path' | 'rank'>) => (a.rank ?? 100 + rksNavRank(a.path)) - (b.rank ?? 100 + rksNavRank(b.path))

export function useRksNav() {
  const approvalsPending = useApprovalCount()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const previewAs = useAuthStore((s) => s.previewAs)
  const roleOnly = useRoleOnlyView() // a preview of one person goes by that person's ticks
  const role = viewAsRole ?? user?.role ?? 'admin'
  const overrides = viewAsRole ? undefined : user?.overrides
  const kind = useCompanyKind()
  const isRks = kind === 'rks'
  const rksLook = rksLookOf(kind) // P0: Kinetic shares the RKS rail rules (ticks per page, Control for Admin)
  const access = useAccess()
  // 7 Dec (Phase 20): under Control only Settings shows to non-Admins.
  // 12 Dec: Finance opens for Admin, or for anyone with at least one Finance View box in Detailed access (a preview shows the previewed person's boxes).
  const financeOpen = rksLook && ((role === 'admin' && !previewAs) || access.any((k) => k.startsWith('fin.') && k.endsWith('.view')))
  // Final decisions (menu, RKS only): Tracker removed (121), Agents and Customers out of the menu so the Network heading goes (162),
  // Approvals page removed (231), Bin and year close and Workbook library are Settings tabs (241, 251), Help moved to the profile menu (32, 247).
  // January change 42: Customers and Agents in figures stand in the Admins' Figures menu; staff keep theirs as it was
  const figures = isRks && role === 'admin' && !previewAs
  const rksGone = figures ? RKS_ADMIN_HIDDEN : isRks ? RKS_HIDDEN : rksLook ? KL_HIDDEN : NONE
  // RKS final (241): Settings is company settings only, so staff (who keep their own settings under My settings) see it only when they hold a Bin and year close box.
  // 20 Dec (page plan): at RKS Settings also holds Lifecycle steps and Deleted invoices, so their boxes open it for staff too
  const staffSettings = !rksLook || (role === 'admin' && !previewAs) || access.any((k) => k.startsWith('settings.safety_') && k.endsWith('.view'))
    || (isRks && (access.can('master.lifecycle_steps.view') || access.can('acc.invoice.restore.use')))
  // RKS HR (SQL 2050): Admins, and whoever holds the HR box (Chitra); a preview shows the previewed person's boxes.
  const hrOpen = isRks && ((role === 'admin' && !previewAs) || access.can('hr.rks.view'))
  const localOpen = (role === 'admin' && !previewAs) || access.can('local_charges.page.view') // SQL 3600: one named right
  // Access plan 22 Dec: the Bookings list (and its menu entry) only for those ticked for the list
  const allowed = NAV_ITEMS.filter((i) => !rksGone.has(i.path)).filter((i) => roleOnly || (i.path !== '/freight' && i.path !== '/nvocc' && i.path !== '/enquiries') || bookingListOpen(i.module, role, access)).filter((i) => i.path !== '/settings' || staffSettings).filter((i) => i.path === '/hr' ? hrOpen : i.path === '/finance' ? financeOpen : i.path === '/local-charges' ? localOpen && navShownFor(i, kind) : ((!i.adminOnly || (role === 'admin' && !previewAs)) && navShownFor(i, kind) && (rksLook && (i.module === 'accounts' || i.module === 'soa' || i.module === 'rks_agents' || i.module === 'reports' || i.module === 'master' || (i.module === 'approvals' && i.path === '/approvals') || i.path === '/admin/safety') && role !== 'admin' ? (i.path === '/approvals' ? access.can('appr.page.view') : i.path === '/admin/safety' ? access.any((k) => k.startsWith('settings.safety_') && k.endsWith('.view')) : i.module === 'master' ? access.any((k) => k.startsWith('master.') && k.endsWith('.view')) : i.module === 'reports' ? ['rep.bookings.view', 'rep.gp.view', 'rep.receivables.view', 'rep.shipments.view', 'rep.overdue.view', 'rep.exceptions.view'].some((k) => access.can(k)) : access.can(i.module === 'soa' ? 'soa.page.view' : i.module === 'rks_agents' ? 'agents.list.view' : 'acc.invoices.view')) : (roleOnly ? effectiveAccess(role, overrides, i.module) !== 'none' : moduleOpenByTicks(i.module, role, access))) && (!rksLook || role === 'admin' || i.group !== 'control' || i.path === '/settings' || i.path === '/help' || i.path === '/reports' || i.path === '/master' || i.path === '/approvals' || i.path === '/admin/safety')))
  // Simple view (22 Dec): Invoicing in Inbox's place and Reports on the main row, for a person an Admin switched it on for
  const simple = useSimpleView()
  // audit F178: Inbox only once something can be in it. F187: Delivery orders for whoever sees a booking's Lifecycle.
  // Mockups 3 and 4: staff get Reports and Master data on the row itself, not inside Control
  const company = useAuthStore((s) => s.activeCompanyId)
  const inbox = useInboxLive(company, isRks && !simple)
  const staffRow = isRks && role !== 'admin'
  const visible = simple ? simpleNav(allowed) : allowed.filter((i) => i.path !== '/customer-summary').map((i) => (figures && (i.path === '/agents' || i.path === '/customers') ? { ...i, group: 'figures' as const } : i))
    .filter((i) => !isRks || (i.path !== '/inbox' || inbox) && (i.path !== '/delivery-orders' || role === 'admin' || access.can('rb.lifecycle.view')))
    // documents staff (Invoicing is their only Finance page): Invoicing keeps its place on the row and Master data stays in Control, so a 1280 wide screen still fits
    .map((i) => (staffRow && (i.path === '/reports' || (i.path === '/master' && allowed.filter((x) => x.group === 'finance').length !== 1)) ? { ...i, group: 'main' as const } : i))
  return { approvalsPending, user, roleOnly, previewAs, role, overrides, kind, isRks, rksLook, access, financeOpen, staffSettings, visible }
}

/** The Kinetic menu items this person may open (KL_NAV), by the rail's rules. Shared by the Kinetic rail and the top bar (21 Dec). */
export function useKlNav() {
  const nav = useRksNav()
  const { roleOnly, previewAs, role, overrides, kind, access, financeOpen, staffSettings } = nav
  // Kinetic rail (audit rows 003/004): its own list and groups (KL_NAV). Each item opens by the same rules as above, for any of its modules;
  // Admin-only items (SOA & settlement, People and Permissions) never show to staff. RKS keeps the list above, unchanged.
  const isKl = kind === 'kinetic'
  const doOn = useFeature('delivery_orders'), blOn = useFeature('bl_approval_screen'), md = useMdView(), mdParts = useMdParts()
  const features = new Set<FeatureKey>([...(doOn ? ['delivery_orders' as const] : []), ...(blOn ? ['bl_approval_screen' as const] : [])])
  const adminNow = role === 'admin' && !previewAs
  const klOpenOne = (path: string, module: NavItem['module']): boolean => {
    if (path === '/finance') return financeOpen
    if (path === '/local-charges' || path === '/local-charges/lines') return adminNow || access.can('local_charges.page.view') || (path === '/local-charges' && access.can('acc.receipts.use')) // SQL 4024: Accounts for the terminal tariff
    if (path === '/bl-approvals') return adminNow || access.can('kb.documents.use')
    if (path === '/settings' && !staffSettings) return false
    if ((module === 'accounts' || module === 'soa' || module === 'reports' || module === 'master' || (module === 'approvals' && path === '/approvals')) && role !== 'admin') {
      return module === 'approvals' ? access.can('appr.page.view') : module === 'master' ? access.any((k) => k.startsWith('master.') && k.endsWith('.view')) : module === 'reports' ? ['rep.bookings.view', 'rep.gp.view', 'rep.receivables.view', 'rep.shipments.view', 'rep.overdue.view', 'rep.exceptions.view'].some((k) => access.can(k)) : access.can(module === 'soa' ? 'soa.page.view' : 'acc.invoices.view')
    }
    if (!roleOnly && (path === '/freight' || path === '/nvocc' || path === '/enquiries')) return bookingListOpen(module, role, access)
    return roleOnly ? effectiveAccess(role, overrides, module) !== 'none' : moduleOpenByTicks(module, role, access)
  }
  const klVisible: KlNavItem[] = isKl ? KL_NAV.filter((i) => (!i.feature || features.has(i.feature)) && (i.path !== '/delivery-orders' || adminNow || access.can('rb.lifecycle.view')) && (!i.adminOnly || adminNow) && i.modules.some((m) => klOpenOne(i.path, m)) && (role === 'admin' || i.group !== 'control' || ['/settings', '/reports', '/master', '/approvals'].includes(i.path))) : []
  // Access plan (22 Dec): Kinetic simple view (Capt. Khurana): data pages only, as at RKS (lib/simplePages.ts)
  const simple = useSimpleView()
  const klShown = isKl && md ? klMdNav(klVisible, mdParts.includes('agents')) : simple ? klVisible.filter((i) => simplePageOpen(i.path.split('?')[0], '/invoice-approvals')) : klVisible
  return { ...nav, isKl, klVisible: klShown }
}

export function RksSidebarContent({ collapsed = false, onToggleCollapsed }: { collapsed?: boolean; onToggleCollapsed?: () => void } = {}) {
  const { approvalsPending, user, kind, isRks, rksLook, access, visible } = useRksNav()
  const { isKl, klVisible } = useKlNav()
  const { pathname, search } = useLocation()
  const klActive = isKl ? klActivePath(pathname, search, klVisible) : null
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => { setMenuOpen(false) }, [pathname])
  const menuBox = useRef<HTMLDivElement>(null)
  useDismiss(menuOpen, () => setMenuOpen(false), menuBox)
  const { reduceMotion, setReduceMotion } = useUiStore()
  // E5 (menu_fit): portal requests and mail stand in this menu only once something can be in them
  const fit = useFeature('menu_fit') && isKl, inbox = useInboxLive(useAuthStore((s) => s.activeCompanyId), fit, true), portalOn = !fit || inbox
  const { signOut, signOutForgetDevice } = useAuthStore()
  const nav = useNavigate()
  const initials = (user?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

  return (
    <div className={`flex h-full flex-col bg-rail py-4 font-sans text-rail-text ${collapsed ? 'px-2' : 'px-3'}`}>
      <Brand collapsed={collapsed} />
      <nav className="-mx-3 flex-1 overflow-y-auto px-3" aria-label="Main">
        {!collapsed && <MyViewsRail onOpen={() => useUiStore.getState().closeSidebar()} />}
        {isKl && KL_NAV_GROUPS.map((g) => {
          const items = klVisible.filter((i) => i.group === g.key)
          if (!items.length) return null
          return (
            <div key={g.key} data-testid={`kl-rail-${g.key}`}>
              {g.title && !collapsed && <div className="px-2.5 pb-1.5 pt-4 text-fs-caption font-semibold uppercase tracking-[0.08em] text-rail-caption">{g.title}</div>}
              {(g.divider || (g.title && collapsed)) && <div className="mx-2 my-2 border-t border-[color:var(--rail-active)]" aria-hidden="true" />}
              {items.map((item) => {
                const Icon = item.icon
                const isActive = klActive === item.path
                return (
                  <NavLink key={item.path} to={item.path} onClick={() => useUiStore.getState().closeSidebar()} title={collapsed ? item.label : undefined} aria-current={isActive ? 'page' : undefined}
                    className={`relative mb-0.5 flex items-center gap-[11px] rounded-card py-2 ${collapsed ? 'justify-center px-0' : 'px-2.5'} text-fs-body font-medium transition-colors ${isActive ? 'bg-rail-active text-[color:var(--rail-text-active)]' : 'text-rail-text hover:bg-rail-active hover:text-[color:var(--rail-text-active)]'}`}>
                    {isActive && <span className="nav-bar absolute -left-3 bottom-2 top-2 w-[3px] rounded-r-[3px] bg-accent" />}
                    <Icon size={17} strokeWidth={1.7} className="shrink-0" />
                    {!collapsed && <span className="flex-1">{item.label}</span>}
                    {collapsed && item.badgeKey === 'approvals' && approvalsPending > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />}
                    {!collapsed && item.badgeKey === 'approvals' && approvalsPending > 0 && <span className="rounded-chip bg-accent px-1.5 py-px text-fs-caption font-semibold text-accent-ink">{approvalsPending}</span>}
                  </NavLink>
                )
              })}
            </div>
          )
        })}
        {!isKl && RKS_NAV_GROUPS.map((g) => {
          const items = visible.filter((i) => groupOf(i) === g.key).sort(byNavRank)
          if (!items.length) return null
          return (
            <div key={g.key}>
              {g.title && !collapsed && <div className="px-2.5 pb-1.5 pt-4 text-fs-caption font-semibold uppercase tracking-[0.08em] text-rail-caption">{g.title}</div>}
              {g.title && collapsed && <div className="mx-2 my-2 border-t border-[color:var(--rail-active)]" aria-hidden="true" />}
              {items.map((item) => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    onClick={() => useUiStore.getState().closeSidebar()}
                    title={collapsed ? (item.labelFor?.[kind] ?? item.label) : undefined}
                    className={({ isActive }) => `relative mb-0.5 flex items-center gap-[11px] rounded-card py-2 ${collapsed ? 'justify-center px-0' : 'px-2.5'} text-fs-body font-medium transition-colors ${isActive ? (isRks ? 'bg-[color:var(--rks-blue)] text-white' : 'bg-rail-active text-[color:var(--rail-text-active)]') : 'text-rail-text hover:bg-rail-active hover:text-[color:var(--rail-text-active)]'}`}
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (isRks ? <span className="nav-bar absolute bottom-0 left-0 top-0 w-[4px] rounded-l-card bg-[color:var(--rks-red)]" /> : <span className="nav-bar absolute -left-3 bottom-2 top-2 w-[3px] rounded-r-[3px] bg-accent" />)}
                        <Icon size={17} strokeWidth={1.7} className="shrink-0" />
                        {!collapsed && <span className="flex-1">{item.labelFor?.[kind] ?? item.label}</span>}
                        {collapsed && item.badgeKey === 'approvals' && approvalsPending > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-accent" />}
                        {!collapsed && item.badgeKey === 'approvals' && approvalsPending > 0 && (
                          <span className="rounded-chip bg-accent px-1.5 py-px text-fs-caption font-semibold text-accent-ink">{approvalsPending}</span>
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
          className={`mt-1 flex items-center gap-2 rounded-card px-2.5 py-2 text-fs-caption text-rail-caption hover:bg-rail-active hover:text-[color:var(--rail-text-active)] ${collapsed ? 'justify-center' : ''}`}>
          {collapsed ? <ChevronsRight size={16} /> : <><ChevronsLeft size={16} /> Collapse menu</>}
        </button>
      )}
      {user && (
        <div ref={menuBox} className="relative mt-2 border-t border-[color:var(--rail-active)]">
          {menuOpen && (
            <>
              <div className={`absolute bottom-full left-0 z-20 mb-2 ${collapsed ? 'w-56' : 'right-0'} overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card`}>
                {/* Siddharth 157: name and role already show on the button below; the menu repeats them only when the rail is collapsed to icons. */}
                <div className="border-b border-line px-3 py-2">
                  {collapsed && <p className="truncate text-[13px] font-semibold text-ink">{user.name}</p>}
                  <p className="truncate font-mono text-[11px] text-mut">{user.email}</p>
                  {collapsed && !rksLook && <p className="mt-1 text-[11px] text-mut">Role: {staffLabel(user.role, true)}</p>}
                </div>
                {!isStandalone() && (canPromptInstall() || isIos()) && (
                  <button onClick={() => { if (canPromptInstall()) { setMenuOpen(false); void promptInstall() } }} className="flex w-full items-start gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                    <Download size={14} className="mt-0.5 shrink-0" />
                    <span>Install the app{isIos() && !canPromptInstall() && <span className="block text-[11px] font-normal text-mut">Tap Share, then Add to Home Screen.</span>}</span>
                  </button>
                )}
                <button onClick={() => { setMenuOpen(false); nav('/me') }} className="flex w-full items-center gap-2 border-t border-line px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">My page</button>
                {/* Final decisions (Settings 241, 247): RKS keeps Profile, Appearance, Security and Notifications on My settings; Help and Report a problem sit here. KR1: Kinetic too */}
                {rksLook && <button onClick={() => { setMenuOpen(false); nav('/my-settings') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov" data-testid="menu-my-settings">My settings</button>}
                {rksLook && <button onClick={() => { setMenuOpen(false); nav('/help') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">Help</button>}
                {rksLook && <button onClick={() => { setMenuOpen(false); openReportProblem() }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov" data-testid="menu-report-problem">Report a problem</button>}
                {rksLook && <button onClick={() => { setMenuOpen(false); nav('/my-requests') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">My requests</button>}
                {/* 20 Dec (page plan): at RKS these two are the Inbox item on the main menu; Kinetic keeps them here */}
                {rksLook && !isRks && portalOn && <button onClick={() => { setMenuOpen(false); nav('/portal-requests') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">{isKl ? 'Portal requests' : 'Customer portal requests'}</button>}
                {!isRks && portalOn && access.can('mail.inbox.view') && <button onClick={() => { setMenuOpen(false); nav('/inbox') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">Mail and documents</button>}
                {!rksLook && user.role === 'admin' && !visible.some((i) => i.path === '/admin/database') && <button onClick={() => { setMenuOpen(false); nav('/admin/database') }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">Workbook library</button>}
                {/* 20 Dec (page plan): RKS drops this switch here; My settings > Appearance has it */}
                {!isRks && <label className="flex w-full cursor-pointer items-center justify-between gap-2 border-t border-line px-3 py-2.5 text-xs font-medium text-ink hover:bg-hov">
                  <span>Reduce animations</span>
                  <input type="checkbox" className="accent-[var(--acc)]" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} />
                </label>}
                <button onClick={() => { setMenuOpen(false); void signOut() }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov">
                  <LogOut size={14} /> Log out
                </button>
                <button onClick={() => { setMenuOpen(false); void signOutForgetDevice() }} title="Also removes this device from your remembered devices, so the next sign-in here starts fresh" className="flex w-full items-center gap-2 px-3 pb-2.5 pl-[34px] text-left text-[11px] text-mut hover:bg-hov hover:text-ink">
                  Also forget this device
                </button>
              </div>
            </>
          )}
          <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-label="Profile menu" aria-expanded={menuOpen} className="relative z-20 mt-2 flex w-full items-center gap-2.5 rounded-card p-2.5 text-left hover:bg-rail-active">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-fs-caption font-semibold text-accent-ink">{initials}</div>
            {!collapsed && <div className="min-w-0 flex-1 leading-tight">
              <b className="block truncate text-fs-body font-semibold text-[color:var(--rail-text-active)]">{user.name}</b>
              {!rksLook && <span className="text-fs-caption text-rail-caption">{staffLabel(user.role, true)}</span>}
            </div>}
            {!collapsed && <ChevronUp size={14} className={`shrink-0 text-rail-caption transition-transform ${menuOpen ? '' : 'rotate-180'}`} />}
          </button>
        </div>
      )}
    </div>
  )
}

/** drawerOnly (RKS glass design, 20 Dec): the desktop menu is the top bar, so only the phone drawer is kept. */
export function RksSidebar({ drawerOnly = false }: { drawerOnly?: boolean } = {}) {
  const { sidebarOpen, closeSidebar } = useUiStore()
  // P3: the desktop menu collapses to icons; the choice is remembered for each person (per sign-in on this device)
  const uid = useCurrentUser()?.id ?? 'anon'
  const key = `sd.sidebar.collapsed.${uid}`
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  useEffect(() => { try { setCollapsed(localStorage.getItem(key) === '1') } catch { /* private mode */ } }, [key])
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem(key, c ? '0' : '1') } catch { /* private mode */ } return !c })
  const drawer = useExit(sidebarOpen, 200)
  useEffect(() => { if (!sidebarOpen) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSidebar() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [sidebarOpen, closeSidebar])
  return (
    <>
      {!drawerOnly && <aside className={`sticky top-0 hidden h-screen shrink-0 transition-[width] lg:block ${collapsed ? 'w-[68px]' : 'w-rail'}`}><RksSidebarContent collapsed={collapsed} onToggleCollapsed={toggle} /></aside>}
      {/* phone: a drawer */}
      {drawer.show && (
        <div className={`fixed inset-0 z-40 ${drawerOnly ? 'xl:hidden' : 'lg:hidden'} ${drawer.closing ? 'pointer-events-none' : ''}`} role="dialog" aria-label="Menu">
          <div className={`absolute inset-0 bg-[color:var(--overlay)] ${drawer.closing ? 'm-x-fade' : 'm-fade'}`} onClick={closeSidebar} />
          <aside className={`absolute left-0 top-0 h-full w-[260px] max-w-[85vw] shadow-xl ${drawer.closing ? 'm-x-slide-l' : 'm-slide-l'}`}><RksSidebarContent /></aside>
        </div>
      )}
    </>
  )
}
