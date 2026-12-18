import {
  Boxes,
  Container,
  Wallet,
  Database,
  ClipboardCheck,
  Users,
  UserCog,
  FileSpreadsheet,
  FileBarChart2,
  Contact,
  ShieldCheck,
  Inbox,
  Route,
  House,
  Settings,
  Trash2,
  LifeBuoy,
  Landmark,
  Clock,
  Ship,
  Truck,
  Wrench,
  FileText,
  Anchor,
  Scale,
  type LucideIcon,
} from 'lucide-react'
import type { ModuleKey } from '../../lib/rbac'
import type { CompanyKind } from '../../lib/company'

export interface NavItem {
  label: string
  path: string
  icon: LucideIcon
  module: ModuleKey
  badgeKey?: 'approvals'
  /** Shown only for this company (or these companies). Left out means every company. */
  only?: CompanyKind | CompanyKind[]
  /** A different label for a company (the same page is Accounts at Kinetic and Invoicing at RKS). */
  labelFor?: Partial<Record<CompanyKind, string>>
  /** Side rail group (spec section 2): main (no heading), FINANCE, NETWORK, CONTROL. */
  group?: 'main' | 'equipment' | 'documents' | 'finance' | 'network' | 'control'
  /** Shown to Admins only (no staff role ever sees it, whatever its ticks). */
  adminOnly?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/home', icon: House, module: 'home', group: 'main' },
  // P0 (12 Dec): Kinetic = RKS + NVOCC. The side rail follows mockup K01: NVOCC bookings, Freight FWD (KLF), Free days & D&D,
  // Equipment (Fleet, Depot moves, M&R), Documents (BL & manifest, DO desk), then the RKS Finance, Network and Control groups.
  { label: 'NVOCC bookings', path: '/nvocc', icon: Ship, module: 'nvocc', only: 'kinetic', group: 'main' },
  { label: 'Freight FWD', path: '/freight', icon: Boxes, module: 'freight', labelFor: { rks: 'Bookings' }, group: 'main' },
  // MNR panel (RKS 16 Dec; Kinetic KR2): freight containers still with MNR. Kinetic's NVOCC repair page is /mnr ("M&R"), a different
  // thing, so at Kinetic this one is called "MNR tracking".
  { label: 'MNR', path: '/mnr-tracking', icon: Container, module: 'freight', only: ['rks', 'kinetic'], labelFor: { kinetic: 'MNR tracking' }, group: 'main' },
  { label: 'Free days & D&D', path: '/dnd', icon: Clock, module: 'dnd', only: 'kinetic', group: 'main' },
  { label: 'Tracker', path: '/tracker', icon: Route, module: 'tracker', group: 'main' },
  { label: 'Fleet', path: '/fleet', icon: Container, module: 'fleet', only: 'kinetic', group: 'equipment' },
  { label: 'Depot moves', path: '/fleet/moves', icon: Truck, module: 'fleet', only: 'kinetic', group: 'equipment' },
  { label: 'M&R', path: '/mnr', icon: Wrench, module: 'mnr', only: 'kinetic', group: 'equipment' },
  { label: 'BL & manifest', path: '/bl', icon: FileText, module: 'bl_manifest', only: 'kinetic', group: 'documents' },
  { label: 'DO desk', path: '/do', icon: Anchor, module: 'do_desk', only: 'kinetic', group: 'documents' },
  // Finance section (owner dashboard, profit, reports): Admin only (or Finance ticks). Shared with Kinetic since P0.
  { label: 'Finance', path: '/finance', icon: Landmark, module: 'accounts', group: 'finance', adminOnly: true },
  { label: 'Invoicing', path: '/accounts', icon: Wallet, module: 'accounts', group: 'finance' },
  { label: 'SOA', path: '/soa', icon: Scale, module: 'soa', labelFor: { kinetic: 'SOA & settlement' }, group: 'finance' },
  { label: 'Agents', path: '/agents', icon: UserCog, module: 'rks_agents', group: 'network' },
  { label: 'Agency agreements', path: '/agreements', icon: FileSpreadsheet, module: 'agreements', only: 'kinetic', group: 'network', adminOnly: true },
  { label: 'Customers', path: '/customers', icon: Users, module: 'customers', group: 'network' },
  // K11: the agents' portal logins and documents; K18 Agents links here for portal users.
  { label: 'Agent logins', path: '/portal/agent', icon: UserCog, module: 'agents', only: 'kinetic', group: 'network' },
  { label: 'Approvals', path: '/approvals', icon: ClipboardCheck, module: 'approvals', badgeKey: 'approvals', group: 'control' },
  // Portal requests sit beside Approvals rather than inside it: an approval
  // is a decision on something that already exists, whereas a request is a
  // proposal that becomes a record only once it is approved.
  { label: 'Requests', path: '/requests', icon: Inbox, module: 'approvals', only: 'kinetic', group: 'control' },
  { label: 'Reports', path: '/reports', icon: FileBarChart2, module: 'reports', group: 'control' },
  { label: 'Master data', path: '/master', icon: Database, module: 'master', group: 'control' },
  { label: 'Users and Roles', path: '/admin/users', icon: ShieldCheck, module: 'users', labelFor: { rks: 'People and Permissions', kinetic: 'People and Permissions' }, group: 'control' },
  { label: 'Settings', path: '/settings', icon: Settings, module: 'settings', group: 'control' },
  { label: 'HR', path: '/hr', icon: Contact, module: 'hr', only: 'kinetic', group: 'control' },
  { label: 'Bin and year close', path: '/admin/safety', icon: Trash2, module: 'users', group: 'control' },
  { label: 'Workbook library', path: '/admin/database', icon: Database, module: 'users', group: 'control' },
  // N2: Help is open to everyone signed in (tutorials; content comes later).
  { label: 'Help', path: '/help', icon: LifeBuoy, module: 'settings', group: 'control' },
]

/** KR2: is a menu item shown for this company? */
export const navShownFor = (item: Pick<NavItem, 'only'>, kind: CompanyKind): boolean =>
  !item.only || (Array.isArray(item.only) ? item.only.includes(kind) : item.only === kind)

/**
 * Kinetic side rail (audit rows 003/004, Ameya 17 Dec 18:02-18:04): Home, then the NVOCC group, then Freight forwarding,
 * then Finance and Control. About 15 items, so nothing scrolls at 992 px height. RKS keeps NAV_ITEMS above, unchanged.
 * Pages folded in (as RKS does): Free days & D&D, MNR tracking and M&R are one page; BL & manifest and DO desk are "Documents";
 * Requests is a tab of Approvals; HR a tab of People and Permissions; Agency agreements and Agent logins tabs of Master data.
 * Tracker, Agents, Customers, Help, Bin and year close and the Workbook library stay where RKS puts them (off the rail:
 * Help in the profile menu, Bin and Workbook library as Settings tabs, Agents and Customers inside Master data).
 */
export type KlNavGroup = 'main' | 'nvocc' | 'ff' | 'finance' | 'control'
export interface KlNavItem {
  label: string
  path: string
  icon: LucideIcon
  /** Shown when any of these modules opens for the person (a merged page opens with any of its tabs). */
  modules: ModuleKey[]
  group: KlNavGroup
  /** Admin only (row 003c): no staff login sees it, whatever its ticks; the route is guarded too. */
  adminOnly?: boolean
  badgeKey?: 'approvals'
  /** Other addresses that belong to this item (old addresses and detail pages), so it stays highlighted there. */
  also?: string[]
}

export const KL_NAV_GROUPS: { key: KlNavGroup; title?: string; divider?: boolean }[] = [
  { key: 'main' },
  { key: 'nvocc', title: 'NVOCC' },
  // one item only, so no heading (it would repeat the item's name); a thin line sets it apart from the NVOCC group
  { key: 'ff', divider: true },
  { key: 'finance', title: 'Finance' },
  { key: 'control', title: 'Control' },
]

export const KL_NAV: KlNavItem[] = [
  { label: 'Home', path: '/home', icon: House, modules: ['home'], group: 'main' },
  { label: 'NVOCC bookings', path: '/nvocc', icon: Ship, modules: ['nvocc'], group: 'nvocc', also: ['/bookings'] },
  { label: 'Fleet', path: '/fleet', icon: Container, modules: ['fleet'], group: 'nvocc', also: ['/master/containers'] },
  { label: 'Depot moves', path: '/fleet/moves', icon: Truck, modules: ['fleet'], group: 'nvocc' },
  { label: 'Free days & M&R', path: '/free-days', icon: Clock, modules: ['dnd', 'freight', 'mnr'], group: 'nvocc', also: ['/dnd', '/mnr-tracking', '/mnr', '/detention'] },
  { label: 'Documents', path: '/documents', icon: FileText, modules: ['bl_manifest', 'do_desk'], group: 'nvocc', also: ['/bl', '/do'] },
  { label: 'Freight forwarding', path: '/freight', icon: Boxes, modules: ['freight'], group: 'ff' },
  { label: 'Finance', path: '/finance', icon: Landmark, modules: ['accounts'], group: 'finance' },
  { label: 'Invoicing', path: '/accounts', icon: Wallet, modules: ['accounts'], group: 'finance', also: ['/payables'] },
  { label: 'SOA & settlement', path: '/soa', icon: Scale, modules: ['soa'], group: 'finance', adminOnly: true },
  { label: 'Approvals', path: '/approvals', icon: ClipboardCheck, modules: ['approvals'], group: 'control', badgeKey: 'approvals', also: ['/requests'] },
  { label: 'Reports', path: '/reports', icon: FileBarChart2, modules: ['reports'], group: 'control' },
  { label: 'Master data', path: '/master', icon: Database, modules: ['master', 'agents', 'agreements'], group: 'control', also: ['/agreements', '/portal/agent', '/agents', '/customers'] },
  { label: 'People and Permissions', path: '/admin/users', icon: ShieldCheck, modules: ['users'], group: 'control', adminOnly: true, also: ['/hr', '/people'] },
  { label: 'Settings', path: '/settings', icon: Settings, modules: ['settings'], group: 'control', also: ['/admin/safety', '/admin/database'] },
]

/** The Kinetic rail item that owns an address: the longest path (or `also` address) it starts with. */
export function klActivePath(pathname: string): string | null {
  let best: string | null = null
  let len = -1
  for (const it of KL_NAV) {
    for (const p of [it.path, ...(it.also ?? [])]) {
      if ((pathname === p || pathname.startsWith(p + '/')) && p.length > len) { best = it.path; len = p.length }
    }
  }
  return best
}

/** Kinetic pages guarded as Admin only on top of their ticks (row 003c). Agency agreements and Finance were Admin only already. */
export const KL_ADMIN_ONLY_PATHS = ['/soa', '/admin/users', '/people', '/hr', '/agreements']
