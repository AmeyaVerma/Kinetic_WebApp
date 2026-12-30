import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAccess, moduleOpenByTicks, bookingListOpen, useRoleOnlyView } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { masterPlace } from '../../lib/masterAccess'
import { KINETIC_ONLY_EXACT, KINETIC_ONLY_PATHS, useCompanyKind, useRksLook, useTicksOn } from '../../lib/company'
import { effectiveAccess, LANDING, type ModuleKey } from '../../lib/rbac'
import { NoAccessNote } from '../ui/LockPage'
import { PageLoading } from '../ui/Loading'
import { KL_ADMIN_ONLY_PATHS } from './nav'

/** Route guards (moved out of App.tsx on 17 Dec so the merged Kinetic pages can guard each tab the same way). */

/** RKS Control modules open only for Admin (Settings is the exception and stays open to everyone). */
const RKS_ADMIN_ONLY_MODULES: ModuleKey[] = ['approvals', 'reports', 'master', 'users']

/** `list`: the bookings list page (access plan 22 Dec): only people ticked for the list open it; one booking still opens by the module. */
export function Guard({ module, children, list = false }: { module: ModuleKey; children: ReactNode; list?: boolean }) {
  const user = useCurrentUser()
  const access = useAccess()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const previewAs = useAuthStore((s) => s.previewAs)
  const roleOnly = useRoleOnlyView() // a preview of one person goes by that person's ticks
  const kind = useCompanyKind()
  const ticks = useTicksOn()
  const rksLook = useRksLook()
  const location = useLocation()
  // Siddharth 168–171: on RKS (and Kinetic, P0) a page the person can't open shows a short note in place, never a jump to Home.
  const deny = (to = '/home') => rksLook ? <NoAccessNote /> : <Navigate to={to} replace state={{ noAccess: location.pathname }} />
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  // Fedrex has its own screens under /cfs: none of the RKS or Kinetic modules open there, even by typing the address.
  // Its own Users and roles page takes the old address, which notices about members link to.
  if (kind === 'fedrex') return location.pathname === '/admin/users' ? <Navigate to="/cfs/users" replace /> : <NoAccessNote />
  // RKS has no carrier, container, HR or agent modules: those paths never open there, even by typing the address.
  if (kind === 'rks' && (KINETIC_ONLY_EXACT.includes(location.pathname) || KINETIC_ONLY_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(p + '/')))) {
    return deny()
  }
  const role = viewAsRole ?? user.role
  const overrides = viewAsRole ? undefined : user.overrides
  // Row 003c (Kinetic audit, Ameya 17 Dec 17:58): at Kinetic, SOA & settlement, People and Permissions, HR, person pages and Agency agreements
  // open for Admins only, even by a typed address or an old link (a "Preview as" counts as the previewed staff member). RKS is not touched.
  if (kind === 'kinetic' && !(role === 'admin' && !previewAs) && KL_ADMIN_ONLY_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(p + '/'))) return deny()
  // A8: at RKS the Approvals queue and the Bin/year-close page open by their keys.
  if (ticks && role !== 'admin' && (location.pathname === '/approvals' || location.pathname.startsWith('/admin/safety'))) {
    if (!access.loaded) return <PageLoading />
    const ok = location.pathname === '/approvals' ? access.can('appr.page.view') : access.any((k) => k.startsWith('settings.safety_') && k.endsWith('.view'))
    return ok ? <>{children}</> : deny()
  }
  // A7: at RKS each Master Data page opens by its own View key; a person with View but not Use sees it read-only.
  if (ticks && module === 'master' && role !== 'admin') {
    if (!access.loaded) return <PageLoading />
    const place = masterPlace(location.pathname)
    // Siddharth 182: Import from Excel is never open to staff on RKS, even by typing its address.
    if (rksLook && location.pathname.startsWith('/master/import')) return deny()
    if (!place.ids.some((id) => access.can('master.' + id + '.view'))) return deny()
    const viewOnly = place.use ? !access.can(place.use) : false
    return <>{viewOnly && <div className="mb-4 rounded-md border border-border bg-subtle px-3 py-2 text-sm text-muted">You can look at this list but not change it. Ask an Admin if you need to.</div>}{children}</>
  }
  // A6: at RKS Reports opens when the person holds any report view key.
  if (ticks && module === 'reports' && role !== 'admin') {
    if (!access.loaded) return <PageLoading />
    return ['rep.bookings.view', 'rep.gp.view', 'rep.receivables.view', 'rep.shipments.view', 'rep.overdue.view', 'rep.exceptions.view'].some((k) => access.can(k)) ? <>{children}</> : deny()
  }
  // A4: at RKS the Invoicing area (invoices, ageing, payables) opens by its own ticks, not by role.
  if (ticks && (module === 'accounts' || module === 'soa' || module === 'rks_agents') && role !== 'admin') {
    const key = module === 'soa' ? 'soa.page.view' : module === 'rks_agents' ? 'agents.list.view' : location.pathname.startsWith('/payables') ? 'acc.payables.view' : location.pathname.startsWith('/accounts/ageing') ? 'acc.ageing.view' : 'acc.invoices.view'
    if (!access.loaded) return <PageLoading />
    return access.can(key) ? <>{children}</> : deny()
  }
  // KP7 step 2: ticks open the module (the old role matrix is kept only for the Admin "view as role" preview)
  if (!roleOnly && !access.loaded) return null
  if (roleOnly ? effectiveAccess(role, overrides, module) === 'none' : !moduleOpenByTicks(module, role, access)) {
    return deny(LANDING[role])
  }
  if (list && !roleOnly && !bookingListOpen(module, role, access)) return deny(LANDING[role])
  // 7 Dec (Phase 20): at RKS the Control pages (Approvals, Reports, Master Data, Users & Roles, Bin & year close) are Admin only, even by link.
  if (ticks && RKS_ADMIN_ONLY_MODULES.includes(module) && role !== 'admin') {
    return deny()
  }
  return <>{children}</>
}
