import { useEffect, useState, useRef } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Home, FileText, ArrowRight, Anchor, Warehouse, ShieldCheck, LogOut as Out, Receipt, ShoppingBag, BarChart3, Database, Check, ClipboardCheck, User, Landmark, Settings, LogOut, ChevronUp, Table2, Wallet, Ship, Undo2, type LucideIcon } from 'lucide-react'
import { useUiStore } from '../../store/useUiStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useYard } from '../../lib/cfs/yard'
import { useRows } from '../../lib/cfs/core'
import { useProformaStates } from '../../lib/cfs/proformaApproval'
import { useDismiss } from '../../lib/useDismiss'

export interface FxItem { label: string; path: string; icon: LucideIcon; key?: string; any?: string[]; admin?: boolean; badge?: 'jo' | 'pipeline' | 'port' | 'incfs' | 'appr' | 'inv' }
type Item = FxItem
/** Fedrex menu (20 Dec, the RKS model): the top bar shows groups with a title as dropdowns, the rest as links; the phone drawer lists them all. */
export const GROUPS: { title?: string; items: Item[] }[] = [
  { items: [{ label: 'Home', path: '/home', icon: Home, key: 'cfs.home.view' }] },
  { items: [{ label: 'Job orders', path: '/cfs/job-orders', icon: FileText, key: 'cfs.jo.view', badge: 'jo' }] },
  { items: [{ label: 'DSR', path: '/cfs/dsr', icon: Table2, any: ['cfs.jo.view', 'cfs.reports.view'] }] },
  { title: 'Operation update', items: [
    { label: 'Pipeline', path: '/cfs/pipeline', icon: ArrowRight, key: 'cfs.pipeline.view', badge: 'pipeline' },
    { label: 'Port pendency', path: '/cfs/port', icon: Anchor, key: 'cfs.port.view', badge: 'port' },
    { label: 'In CFS', path: '/cfs/in-cfs', icon: Warehouse, key: 'cfs.incfs.view', badge: 'incfs' },
    { label: 'Customs status', path: '/cfs/customs', icon: ShieldCheck, key: 'cfs.customs.view' },
    { label: 'CFS OUT', path: '/cfs/out', icon: Out, key: 'cfs.out.view' },
    { label: 'Empty return', path: '/cfs/empty', icon: Undo2, key: 'cfs.out.view' }] },
  { title: 'Billing', items: [
    { label: 'Sales invoices', path: '/cfs/invoices', icon: Receipt, any: ['cfs.invoices.view', 'cfs.notes.view'] },
    { label: 'Invoice approvals', path: '/cfs/invoice-approvals', icon: ClipboardCheck, key: 'cfs.invoices.view', badge: 'inv' },
    { label: 'Purchase bills', path: '/cfs/bills', icon: ShoppingBag, key: 'cfs.bills.view' }] },
  { items: [{ label: 'Finance', path: '/cfs/finance', icon: Wallet, any: ['cfs.invoices.view', 'cfs.bills.view', 'cfs.bank.view'] }] },
  { items: [{ label: 'Reports', path: '/cfs/reports', icon: BarChart3, any: ['cfs.reports.view', 'cfs.unbilled.view'] }] },
  { title: 'Control', items: [
    { label: 'Masters and tariffs', path: '/cfs/masters', icon: Database, key: 'cfs.masters.view' },
    { label: 'Vessels and voyages', path: '/cfs/vessels', icon: Ship, key: 'cfs.masters.view' },
    { label: 'Approvals', path: '/cfs/approvals', icon: Check, key: 'cfs.approvals.view', badge: 'appr' },
    { label: 'Users and roles', path: '/cfs/users', icon: User, admin: true },
    { label: 'Bank (view only)', path: '/cfs/bank', icon: Landmark, key: 'cfs.bank.view' },
    { label: 'Settings', path: '/cfs/settings', icon: Settings, any: ['cfs.settings.view', 'cfs.zoho.view', 'cfs.readiness.view'] }] },
]

export function FedrexSidebarContent() {
  const user = useCurrentUser()
  const access = useAccess()
  const y = useYard()
  const appr = useRows<{ id: string }>('cfs_approvals', { build: (q) => q.eq('status', 'pending'), limit: 500 })
  const { pathname } = useLocation()
  const pro = useProformaStates(pathname)
  const count = { jo: y.list.length, pipeline: y.pipeline.length, port: y.port.length, incfs: y.inCfs.length, appr: appr.rows.length, inv: pro.approver ? pro.rows.filter((r) => r.status === 'Waiting').length : 0 }
  const [menu, setMenu] = useState(false)
  useEffect(() => { setMenu(false) }, [pathname])
  const menuBox = useRef<HTMLDivElement>(null)
  useDismiss(menu, () => setMenu(false), menuBox)
  const { signOut } = useAuthStore()
  const initials = (user?.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const show = (i: Item) => (i.admin ? user?.role === 'admin' : i.key ? access.can(i.key) : i.any ? i.any.some((k) => access.can(k)) : true)
  return (
    <div className="flex h-full flex-col bg-side px-3 py-4 text-sidei">
      {/* RKS rule (FINAL_A): the header is the logo alone, on a white tile */}
      <div className="flex items-center px-2 pb-[18px] pt-1.5">
        <div className="fx-logo-tile inline-flex items-center rounded-[8px] bg-white px-2.5 py-1.5"><img src="/brand/fedrex-mark.png" alt="Fedrex Terminals" className="h-[20px] w-auto object-contain" /></div>
      </div>
      <nav className="-mx-3 flex-1 overflow-y-auto px-3" aria-label="Main">
        {GROUPS.map((g, gi) => {
          const items = g.items.filter(show)
          if (!items.length) return null
          return (
            <div key={gi}>
              {g.title && <div className="px-2.5 pb-1.5 pt-3.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#5d6b84]">{g.title}</div>}
              {items.map((i) => {
                const Icon = i.icon
                const n = i.badge ? count[i.badge] : 0
                return (
                  <NavLink key={i.path} to={i.path} onClick={() => useUiStore.getState().closeSidebar()} className={({ isActive }) => `relative mb-0.5 flex items-center gap-[11px] rounded-[8px] px-2.5 py-[9px] text-[13.5px] font-medium transition-colors ${isActive ? 'bg-sidea text-white' : 'text-sidei hover:bg-sidea hover:text-white'}`}>
                    {({ isActive }) => (<>
                      {isActive && <span className="nav-bar absolute -left-3 bottom-2 top-2 w-[3px] rounded-r-[3px] bg-acc" />}
                      <Icon size={17} strokeWidth={1.7} className="shrink-0" /><span className="flex-1">{i.label}</span>
                      {n > 0 && <span className="rounded-full bg-acc px-[7px] py-px text-[11px] font-bold text-accink">{n}</span>}
                    </>)}
                  </NavLink>
                )
              })}
            </div>
          )
        })}
      </nav>
      {user && (
        <div ref={menuBox} className="relative mt-2 border-t border-white/10">
          {menu && (<>
            <div className="absolute bottom-full left-0 right-0 z-20 mb-2 overflow-hidden rounded-[8px] border border-line bg-card py-1 shadow-card">
              <div className="border-b border-line px-3 py-2"><p className="truncate text-[13px] font-semibold text-ink">{user.name}</p><p className="truncate font-mono text-[11px] text-mut">{user.email}</p></div>
              <button onClick={() => { setMenu(false); void signOut() }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-ink hover:bg-hov"><LogOut size={14} /> Log out</button>
            </div>
          </>)}
          <button type="button" onClick={() => setMenu((v) => !v)} aria-label="Profile menu" className="relative z-20 mt-2 flex w-full items-center gap-2.5 rounded-[8px] p-2.5 text-left hover:bg-sidea">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-acc text-xs font-bold text-accink">{initials}</div>
            <div className="min-w-0 flex-1 leading-tight"><b className="block truncate text-[13px] font-semibold text-white">{user.name}</b><span className="text-[11.5px] text-[#7c8aa3]">{user.role === 'admin' ? 'Admin' : 'Staff'}</span></div>
            <ChevronUp size={14} className={`shrink-0 text-[#7c8aa3] transition-transform ${menu ? '' : 'rotate-180'}`} />
          </button>
        </div>
      )}
    </div>
  )
}

export function FedrexSidebar({ drawerOnly = false }: { drawerOnly?: boolean } = {}) {
  const { sidebarOpen, closeSidebar } = useUiStore()
  useEffect(() => { if (!sidebarOpen) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSidebar() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [sidebarOpen, closeSidebar])
  return (<>
    {!drawerOnly && <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 lg:block print:hidden"><FedrexSidebarContent /></aside>}
    {sidebarOpen && (
      <div className={`fixed inset-0 z-40 ${drawerOnly ? 'xl:hidden' : 'lg:hidden'}`} role="dialog" aria-label="Menu">
        <div className="absolute inset-0 bg-black/40" onClick={closeSidebar} />
        <aside className="absolute left-0 top-0 h-full w-[260px] max-w-[85vw] shadow-xl"><FedrexSidebarContent /></aside>
      </div>
    )}
  </>)
}
