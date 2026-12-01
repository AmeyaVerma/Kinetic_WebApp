import {
  Anchor,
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
  FileText,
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
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/home', icon: House, module: 'home' },
  { label: 'NVOCC', path: '/nvocc', icon: Anchor, module: 'nvocc', only: 'kinetic' },
  { label: 'Freight FWD', path: '/freight', icon: Boxes, module: 'freight', labelFor: { rks: 'Bookings' } },
  { label: 'Quotations', path: '/freight/quotations', icon: FileText, module: 'freight', only: 'rks' },
  { label: 'MNR (Container)', path: '/mnr', icon: Container, module: 'mnr', only: 'kinetic' },
  { label: 'Accounts', path: '/accounts', icon: Wallet, module: 'accounts', labelFor: { rks: 'Invoicing' } },
  { label: 'Master Data', path: '/master', icon: Database, module: 'master' },
  { label: 'Approvals', path: '/approvals', icon: ClipboardCheck, module: 'approvals', badgeKey: 'approvals' },
  // Portal requests sit beside Approvals rather than inside it: an approval
  // is a decision on something that already exists, whereas a request is a
  // proposal that becomes a record only once it is approved.
  { label: 'Requests', path: '/requests', icon: Inbox, module: 'approvals', only: 'kinetic' },
  { label: 'Customers', path: '/portal/customer', icon: Users, module: 'customers' },
  { label: 'Agents', path: '/portal/agent', icon: UserCog, module: 'agents', only: 'kinetic' },
  { label: 'Agents', path: '/agents', icon: UserCog, module: 'rks_agents', only: 'rks' },
  { label: 'SOA', path: '/soa', icon: FileSpreadsheet, module: 'soa', only: 'rks' },
  { label: 'Reports', path: '/reports', icon: FileBarChart2, module: 'reports' },
  { label: 'HR', path: '/hr', icon: Contact, module: 'hr', only: 'kinetic' },
  { label: 'Users & Roles', path: '/admin/users', icon: ShieldCheck, module: 'users' },
  { label: 'Bin & year close', path: '/admin/safety', icon: ShieldCheck, module: 'users', only: 'rks' },
  // Last in the menu (V2 p5-6).
  { label: 'Tracker', path: '/tracker', icon: Route, module: 'tracker' },
]
