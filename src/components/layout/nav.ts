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
  /** Shown only for this company. Left out means both. */
  only?: CompanyKind
  /** A different label for a company (the same page is Accounts at Kinetic and Invoicing at RKS). */
  labelFor?: Partial<Record<CompanyKind, string>>
  /** Side rail group (spec section 2): main (no heading), FINANCE, NETWORK, CONTROL. */
  group?: 'main' | 'finance' | 'network' | 'control'
  /** Shown to Admins only (no staff role ever sees it, whatever its ticks). */
  adminOnly?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/home', icon: House, module: 'home', group: 'main' },
  // K3: Kinetic has ONE Bookings item (All / NVOCC / Freight forwarding); /nvocc and /freight still open from inside it and by link.
  { label: 'Bookings', path: '/bookings', icon: Boxes, module: 'home', only: 'kinetic', group: 'main' },
  { label: 'Freight FWD', path: '/freight', icon: Boxes, module: 'freight', only: 'rks', labelFor: { rks: 'Bookings' }, group: 'main' },
  { label: 'MNR (Container)', path: '/mnr', icon: Container, module: 'mnr', only: 'kinetic' },
  // RKS Finance section (owner dashboard, profit, reports): Admin only, RKS only.
  { label: 'Finance', path: '/finance', icon: Landmark, module: 'accounts', only: 'rks', group: 'finance', adminOnly: true },
  { label: 'Accounts', path: '/accounts', icon: Wallet, module: 'accounts', labelFor: { rks: 'Invoicing' }, group: 'finance' },
  { label: 'Master data', path: '/master', icon: Database, module: 'master', group: 'control' },
  { label: 'Approvals', path: '/approvals', icon: ClipboardCheck, module: 'approvals', badgeKey: 'approvals', group: 'control' },
  // Portal requests sit beside Approvals rather than inside it: an approval
  // is a decision on something that already exists, whereas a request is a
  // proposal that becomes a record only once it is approved.
  { label: 'Requests', path: '/requests', icon: Inbox, module: 'approvals', only: 'kinetic' },
  { label: 'Customers', path: '/customers', icon: Users, module: 'customers', group: 'network' },
  // K11: Kinetic's own agent page (agreements, SOA) is the shared /agents; this older page keeps the agents' portal logins and documents.
  { label: 'Agent logins', path: '/portal/agent', icon: UserCog, module: 'agents', only: 'kinetic' },
  { label: 'SOA', path: '/soa', icon: FileSpreadsheet, module: 'soa', group: 'finance' },
  { label: 'Agents', path: '/agents', icon: UserCog, module: 'rks_agents', group: 'network' },
  { label: 'Reports', path: '/reports', icon: FileBarChart2, module: 'reports', group: 'control' },
  { label: 'Settings', path: '/settings', icon: Settings, module: 'settings', only: 'rks', group: 'control' },
  { label: 'HR', path: '/hr', icon: Contact, module: 'hr', only: 'kinetic' },
  { label: 'Users and Roles', path: '/admin/users', icon: ShieldCheck, module: 'users', labelFor: { rks: 'Users and Permissions' }, group: 'control' },
  { label: 'Bin and year close', path: '/admin/safety', icon: Trash2, module: 'users', only: 'rks', group: 'control' },
  { label: 'Workbook library', path: '/admin/database', icon: Database, module: 'users', only: 'rks', group: 'control' },
  // N2: Help is open to everyone signed in (tutorials; content comes later).
  { label: 'Help', path: '/help', icon: LifeBuoy, module: 'settings', only: 'rks', group: 'control' },
  { label: 'Tracker', path: '/tracker', icon: Route, module: 'tracker', group: 'main' },
]
