/* ── Role-Based Access Control (RBAC) ────────────────────────────
   Single source of truth for who-can-see-what. The UI reads this to
   filter the sidebar, guard routes and disable actions. When the
   Supabase backend lands, this same matrix becomes the RLS policy —
   UI hiding is convenience, RLS is the real fence.                 */

import type { Role } from './types'

export type ModuleKey =
  | 'nvocc'
  | 'freight'
  | 'mnr'
  | 'accounts'
  | 'master'
  | 'approvals'
  | 'customers'
  | 'agents'
  | 'rks_agents'
  | 'soa'
  | 'reports'
  | 'hr'
  | 'settings'
  | 'users'
  | 'tracker'
  | 'home'
  // Kinetic NVOCC (P0/P2–P8): fleet K08–K11, free days and D&D K13, BL and manifest K14, DO desk K15, agency agreements K16 (Admin only)
  | 'fleet'
  | 'dnd'
  | 'bl_manifest'
  | 'do_desk'
  | 'agreements'

/** full = create/edit/act · view = read-only · none = hidden */
export type Access = 'full' | 'view' | 'none'

export interface ModuleDef {
  key: ModuleKey
  label: string
  path: string
}

/** Module registry — path ties each module to its route + nav item. */
export const MODULES: ModuleDef[] = [
  { key: 'nvocc', label: 'NVOCC', path: '/nvocc' },
  { key: 'freight', label: 'Freight FWD', path: '/freight' },
  { key: 'mnr', label: 'MNR (Container)', path: '/mnr' },
  { key: 'accounts', label: 'Accounts', path: '/accounts' },
  { key: 'master', label: 'Master Data', path: '/master' },
  { key: 'approvals', label: 'Approvals', path: '/approvals' },
  { key: 'customers', label: 'Customers', path: '/customers' },
  { key: 'agents', label: 'Agents', path: '/portal/agent' },
  { key: 'rks_agents', label: 'Agents', path: '/agents' },
  { key: 'soa', label: 'SOA', path: '/soa' },
  { key: 'reports', label: 'Reports', path: '/reports' },
  { key: 'hr', label: 'HR', path: '/hr' },
  { key: 'settings', label: 'Settings', path: '/settings' },
  { key: 'users', label: 'Users & Roles', path: '/admin/users' },
  { key: 'tracker', label: 'Tracker', path: '/tracker' },
  { key: 'home', label: 'Home', path: '/home' },
  { key: 'fleet', label: 'Fleet', path: '/fleet' },
  { key: 'dnd', label: 'Free days & D&D', path: '/dnd' },
  { key: 'bl_manifest', label: 'BL & manifest', path: '/bl' },
  { key: 'do_desk', label: 'DO desk', path: '/do' },
  { key: 'agreements', label: 'Agency agreements', path: '/agreements' },
]

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  ops: 'Operations',
  staff: 'Staff',
  finance: 'Finance',
  sales: 'Sales / BD',
  mnr: 'MNR',
  hr: 'HR',
  documentation: 'Documentation',
  management: 'Admin (read-only)',
  customer: 'Customer',
  agent: 'Agent',
}

/** A8b: at RKS the only roles people see are Admin and Staff (what a Staff person can do is ticked per person by an Admin). */
export const staffLabel = (role: Role | string, rks: boolean): string =>
  rks && role !== 'admin' && role !== 'customer' && role !== 'agent' ? 'Staff' : (ROLE_LABELS as Record<string, string>)[role] ?? String(role)

export const INTERNAL_ROLES: Role[] = ['admin', 'staff']
export const EXTERNAL_ROLES: Role[] = ['customer', 'agent']

export function isExternal(role: Role): boolean {
  return EXTERNAL_ROLES.includes(role)
}

/** 1212 (Ameya 15 Dec, "no approval needed for this"): any company staff login sets container dates (empty pickup, stuffed, gate-in and the rest),
 *  with no Admin tick. Customers and agents never do. The database (set_ff_container_dates) decides by the same rule. */
export function canSetContainerDates(role: Role | string | null | undefined): boolean {
  return !!role && !isExternal(role as Role)
}

const F: Access = 'full'
const V: Access = 'view'
const N: Access = 'none'

/** The access matrix (design §2). External roles get no shell modules
    — they land in the scoped portal instead. */
export const ROLE_MATRIX: Record<Role, Record<ModuleKey, Access>> = {
  admin: {
    nvocc: F, freight: F, mnr: F, accounts: F, master: F,
    approvals: F, customers: F, agents: F, rks_agents: F, soa: F, reports: F, hr: F, settings: F, users: F, tracker: F, home: F,
    fleet: F, dnd: F, bl_manifest: F, do_desk: F, agreements: F,
  },
  ops: {
    nvocc: F, freight: F, mnr: V, accounts: N, master: F,
    approvals: F, customers: V, agents: V, rks_agents: V, soa: N, reports: F, hr: N, settings: V, users: N, tracker: F, home: F,
    fleet: V, dnd: V, bl_manifest: V, do_desk: V, agreements: N,
  },
  // Staff: the ticks decide everything (KP7); the old matrix is only the Admin 'view as role' preview and gives Staff just Home and Settings.
  staff: {
    nvocc: N, freight: N, mnr: N, accounts: N, master: N,
    approvals: N, customers: N, agents: N, rks_agents: N, soa: N, reports: N, hr: N, settings: V, users: N, tracker: N, home: F,
    fleet: N, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
  finance: {
    nvocc: V, freight: V, mnr: V, accounts: F, master: V,
    approvals: F, customers: V, agents: V, rks_agents: V, soa: N, reports: F, hr: V, settings: V, users: N, tracker: V, home: F,
    fleet: V, dnd: V, bl_manifest: V, do_desk: V, agreements: N,
  },
  sales: {
    nvocc: F, freight: F, mnr: N, accounts: N, master: V,
    approvals: N, customers: F, agents: N, rks_agents: N, soa: N, reports: F, hr: N, settings: V, users: N, tracker: F, home: F,
    fleet: N, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
  mnr: {
    nvocc: V, freight: N, mnr: F, accounts: N, master: V,
    approvals: F, customers: N, agents: N, rks_agents: N, soa: N, reports: F, hr: N, settings: V, users: N, tracker: V, home: F,
    fleet: V, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
  hr: {
    nvocc: N, freight: N, mnr: N, accounts: N, master: N,
    approvals: F, customers: N, agents: N, rks_agents: N, soa: N, reports: F, hr: F, settings: V, users: N, tracker: N, home: N,
    fleet: N, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
  // Documentation (spec V2 p36): bookings' document tabs, Master Data, Approvals.
  // The database lets this role write only document tables, masters and approvals.
  documentation: {
    nvocc: F, freight: F, mnr: V, accounts: N, master: F,
    approvals: F, customers: N, agents: N, rks_agents: F, soa: N, reports: V, hr: N, settings: V, users: N, tracker: V, home: F,
    fleet: V, dnd: V, bl_manifest: V, do_desk: V, agreements: N,
  },
  // Management: read-only dashboards and reports in both companies.
  management: {
    nvocc: V, freight: V, mnr: V, accounts: V, master: V,
    approvals: V, customers: V, agents: V, rks_agents: N, soa: N, reports: V, hr: N, settings: V, users: N, tracker: V, home: F,
    fleet: N, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
  // External — shell modules all hidden; scoped portal handled separately.
  customer: {
    nvocc: N, freight: N, mnr: N, accounts: N, master: N,
    approvals: N, customers: N, agents: N, rks_agents: N, soa: N, reports: N, hr: N, settings: N, users: N, tracker: N, home: N,
    fleet: N, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
  agent: {
    nvocc: N, freight: N, mnr: N, accounts: N, master: N,
    approvals: N, customers: N, agents: N, rks_agents: N, soa: N, reports: N, hr: N, settings: N, users: N, tracker: N, home: N,
    fleet: N, dnd: N, bl_manifest: N, do_desk: N, agreements: N,
  },
}

/** Where each role lands after login. */
export const LANDING: Record<Role, string> = {
  admin: '/home',
  ops: '/home',
  staff: '/home',
  finance: '/home',
  sales: '/home',
  mnr: '/home',
  hr: '/hr',
  documentation: '/home',
  management: '/home',
  customer: '/portal',
  agent: '/portal',
}

export type Override = Partial<Record<ModuleKey, Access>>

/** Effective access = per-user override (if set) else the role default. */
export function effectiveAccess(role: Role, overrides: Override | undefined, key: ModuleKey): Access {
  const ov = overrides?.[key]
  if (ov) return ov
  return ROLE_MATRIX[role][key]
}

export function moduleForPath(path: string): ModuleKey | null {
  // longest-prefix match so /nvocc/:id maps to nvocc
  const hit = MODULES.filter((m) => path === m.path || path.startsWith(m.path + '/'))
    .sort((a, b) => b.path.length - a.path.length)[0]
  return hit?.key ?? null
}

export const ACCESS_LABEL: Record<Access, string> = { full: 'Full', view: 'View', none: '—' }
