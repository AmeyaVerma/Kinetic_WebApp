import { Banknote, CircleDollarSign, Boxes, Container, Wallet, Database, ClipboardCheck, Users, UserCog, FileBarChart2, ShieldCheck, Route, House, Settings, Trash2, LifeBuoy, Landmark, Clock, Ship, FileText, Scale, Handshake, Briefcase, Inbox, Anchor, type LucideIcon, Wrench, MapPin, Tag, TrendingUp } from 'lucide-react'
import type { ModuleKey } from '../../lib/rbac'
import type { CompanyKind } from '../../lib/company'
import type { FeatureKey } from '../../lib/features'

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
  group?: 'main' | 'sales' | 'equipment' | 'documents' | 'figures' | 'finance' | 'network' | 'control'
  /** Shown to Admins only (no staff role ever sees it, whatever its ticks). */
  adminOnly?: boolean
  /** Place inside its group, when it is not the usual one for its address (rksNavRank). */
  rank?: number
}

export const NAV_ITEMS: NavItem[] = [
  { label: 'Home', path: '/home', icon: House, module: 'home', group: 'main' },
  // 18 Dec tidy-up: the Kinetic-only entries (NVOCC bookings, Free days & D&D, Fleet, M&R, BL & manifest, DO desk, Agency agreements,
  // Agent logins, Requests, HR) are gone from this list: Kinetic draws its rail from KL_NAV below, and nothing else read them.
  // RKS change 6 (19 Dec, SQL 1560): Enquiries. Staff record them too since SQL 4087 (January change 35): whoever opens the list of bookings.
  // 19 Dec (his ask): sits directly above Bookings in the main group; the Sales heading went with it.
  { label: 'Enquiries', path: '/enquiries', icon: Handshake, module: 'freight', group: 'main', only: 'rks' },
  { label: 'Freight FWD', path: '/freight', icon: Boxes, module: 'freight', labelFor: { rks: 'Bookings', kinetic: 'Freight forwarding' }, group: 'main' },
  // January change 6: profit of closed bookings by customer, port and line; Admins only, the database refuses the rest
  { label: 'Profit', path: '/profit', icon: TrendingUp, module: 'home', group: 'figures', only: 'rks', adminOnly: true },
  // January changes 7, 15, 17, 33: rate finder, buy trend, missing rates, quote helper; Admins only
  { label: 'Rates', path: '/rates', icon: CircleDollarSign, module: 'home', group: 'figures', only: 'rks', adminOnly: true },
  // January changes 14, 39 and 42: sales and purchase invoices, receipts, Outstanding, funds; Admins only
  { label: 'Money', path: '/money', icon: Banknote, module: 'home', group: 'figures', only: 'rks', adminOnly: true },
  // MNR panel (RKS 16 Dec; Kinetic KR2): freight containers still with MNR. Kinetic's NVOCC repair page is /mnr ("M&R"), a different
  // thing, so at Kinetic this one is called "MNR tracking".
  { label: 'MNR', path: '/mnr-tracking', icon: Container, module: 'freight', only: ['rks', 'kinetic'], labelFor: { kinetic: 'MNR tracking' }, group: 'main' },
  // audit F187: where each delivery order stands and whose turn it is (whoever sees a booking's Lifecycle: RksSidebar)
  { label: 'Delivery orders', path: '/delivery-orders', icon: ClipboardCheck, module: 'freight', group: 'main', only: 'rks' },
  // 20 Dec (page plan, Ameya's pick): Inbox, customer and agent portal requests plus Mail and documents (they were in the profile menu); RKS only.
  // audit F178: off the menu until a customer login or the mailbox is live (RksSidebar, useInboxLive); /inbox still opens
  { label: 'Inbox', path: '/inbox', icon: Inbox, module: 'home', group: 'main', only: 'rks' },
  { label: 'Tracker', path: '/tracker', icon: Route, module: 'tracker', group: 'main' },
  // Finance section (owner dashboard, profit, reports): Admin only (or Finance ticks). Shared with Kinetic since P0.
  { label: 'Finance', path: '/finance', icon: Landmark, module: 'accounts', group: 'finance', adminOnly: true },
  { label: 'Invoicing', path: '/accounts', icon: Wallet, module: 'accounts', group: 'finance' },
  // 22 Dec (Siddharth): the approval screen for Seema, Siddharth and Capt. Khurana; Sudarshan sees his own there too (SQL 2660)
  // Siddharth, 22 Dec: Admins only. Staff send an invoice for approval from the invoice itself and follow it on their Home card.
  { label: 'Invoice approvals', path: '/invoice-approvals', icon: ClipboardCheck, module: 'accounts', group: 'finance', only: ['rks', 'kinetic'], adminOnly: true },
  // 26 Dec (owner): what customers pay per port; Admins, and whoever holds the one named right (RksSidebar)
  { label: 'Local charges', path: '/local-charges', icon: Anchor, module: 'accounts', group: 'finance', only: ['rks', 'kinetic'] },
  { label: 'SOA', path: '/soa', icon: Scale, module: 'soa', labelFor: { kinetic: 'SOA & settlement' }, group: 'finance' },
  { label: 'Agents', path: '/agents', icon: UserCog, module: 'rks_agents', group: 'network' },
  { label: 'Customers', path: '/customers', icon: Users, module: 'customers', group: 'network' },
  { label: 'Approvals', path: '/approvals', icon: ClipboardCheck, module: 'approvals', badgeKey: 'approvals', group: 'control' },
  { label: 'Reports', path: '/reports', icon: FileBarChart2, module: 'reports', group: 'control' },
  { label: 'Master data', path: '/master', icon: Database, module: 'master', group: 'control' },
  // Access plan (Siddharth, 22 Dec): Capt. Khurana's Customer summary, off his Home onto its own page. RKS simple view only (RksSidebar).
  // Siddharth, 23 Dec: the MD's own report on everything in the company; Admins only, second on Capt. Khurana's row
  { label: 'Company report', path: '/company', icon: FileBarChart2, module: 'home', group: 'control', only: 'rks', adminOnly: true },
  { label: 'Customer summary', path: '/customer-summary', icon: FileBarChart2, module: 'home', group: 'main', only: 'rks', adminOnly: true },
  // RKS HR (19 Dec, Ameya: "add a hr tab below the master data"): people, KYC, agreements, attendance and salary. Admins and the box
  // hr.rks.view (Chitra, SQL 2050) see it; the rail and the route check that, and the database enforces it (rks_salary_ok).
  { label: 'HR', path: '/hr', icon: Briefcase, module: 'hr', group: 'control', only: 'rks' },
  // RKS: "change people and permissions to permissions only" (19 Dec). Kinetic keeps People and Permissions.
  { label: 'Users and Roles', path: '/admin/users', icon: ShieldCheck, module: 'users', labelFor: { rks: 'Permissions', kinetic: 'People and Permissions' }, group: 'control' },
  { label: 'Settings', path: '/settings', icon: Settings, module: 'settings', group: 'control' },
  { label: 'Bin and year close', path: '/admin/safety', icon: Trash2, module: 'users', group: 'control' },
  { label: 'Workbook library', path: '/admin/database', icon: Database, module: 'users', group: 'control' },
  // N2: Help is open to everyone signed in (tutorials; content comes later).
  { label: 'Help', path: '/help', icon: LifeBuoy, module: 'settings', group: 'control' },
]

/**
 * The MD view's menu (Siddharth, 22 Dec; mockup "What each person opens", 26 Dec), RKS: Home, Bookings, Local charges, Customers, Invoicing, Everything,
 * Company report, and MNR and SOA as he has them now. Finance, Reports and Customer summary sit inside Company report (MdReportsRow), so the menu stays short; staff
 * pages are off (lib/simplePages.ts). Takes the items already allowed for the person; Customers is an address inside a page the person has.
 * January change 14: twelve items, each page answering one question. Rates here is the rate finder, not a second bookings list.
 *
 * His Invoicing is the invoices sent to him for approval ("he should get the invoices once approved by me"): the Invoice approvals page
 * when the app has it. Without that page, Invoicing opens the full page.
 */
const APPROVALS = '/invoice-approvals'
/** Where Invoicing on the simple view's main row opens (an old Inbox link goes there too). */
export const simpleInvoicingPath = (items: Pick<NavItem, 'path'>[] = NAV_ITEMS): string => (items.some((i) => i.path === APPROVALS) ? APPROVALS : '/accounts')
export function simpleNav(items: NavItem[]): NavItem[] {
  const invoicing = simpleInvoicingPath(items)
  const main = ['/home', '/freight', '/profit', '/rates', '/customers', '/agents', '/money', invoicing, '/mnr-tracking', '/local-charges', '/soa', '/company']
  const more: NavItem[] = [{ label: 'Customers', path: '/customers', icon: Users, module: 'customers' }, { label: 'Agents', path: '/agents', icon: UserCog, module: 'rks_agents' }]
  return [...items, ...more].filter((i) => main.includes(i.path)).map((i) => ({ ...i, label: i.path === invoicing ? 'Invoicing' : i.label, group: 'main' as const, rank: main.indexOf(i.path) }))
    .filter((i, n, l) => l.findIndex((x) => x.path === i.path) === n)
}

/**
 * The menu item an address belongs to, on a menu that may hold two addresses of one page: the item whose question the address carries wins, else the
 * page itself. null when none does.
 */
export function rowActive(paths: string[], pathname: string, search: string): string | null {
  const now = new URLSearchParams(search), at = (p: string) => pathname === p || pathname.startsWith(`${p}/`)
  const asked = paths.find((p) => p.includes('?') && at(p.split('?')[0]) && [...new URLSearchParams(p.split('?')[1])].every(([k, v]) => now.get(k) === v))
  return asked ?? paths.filter((p) => !p.includes('?') && at(p)).sort((a, b) => b.length - a.length)[0] ?? null
}

/** KR2: is a menu item shown for this company? */
export const navShownFor = (item: Pick<NavItem, 'only'>, kind: CompanyKind): boolean =>
  !item.only || (Array.isArray(item.only) ? item.only.includes(kind) : item.only === kind)

/**
 * Kinetic menu (audit rows 003/004, Ameya 17 Dec 18:02-18:04; Siddharth, 28 Dec): Home, then the
 * NVOCC, Freight forwarding, MNR, Finance and Control menus. About 15 items, so nothing scrolls at 992 px height. RKS keeps NAV_ITEMS above, unchanged.
 * Pages folded in (as RKS does): Free days & D&D, MNR tracking and M&R are one page; BL & manifest and DO desk are "Documents";
 * Requests is a tab of Approvals; HR a tab of People and Permissions; Agency agreements and Agent logins tabs of Master data.
 * Tracker, Agents, Customers, Help, Bin and year close and the Workbook library stay where RKS puts them (off the rail:
 * Help in the profile menu, Bin and Workbook library as Settings tabs, Agents and Customers inside Master data).
 */
export type KlNavGroup = 'main' | 'nvocc' | 'ff' | 'mnr' | 'figures' | 'finance' | 'control'
export interface KlNavItem {
  label: string
  /** The name on the bar when it is the only item of its menu the person has. */
  alone?: string
  path: string
  icon: LucideIcon
  /** Shown when any of these modules opens for the person (a merged page opens with any of its tabs). */
  modules: ModuleKey[]
  group: KlNavGroup
  /** Admin only (row 003c): no staff login sees it, whatever its ticks; the route is guarded too. */
  adminOnly?: boolean
  badgeKey?: 'approvals'
  /** Shown only while this switch is on (lib/features.ts) */
  feature?: FeatureKey
  /** Other addresses that belong to this item (old addresses and detail pages), so it stays highlighted there. */
  also?: string[]
}

export const KL_NAV_GROUPS: { key: KlNavGroup; title?: string; divider?: boolean }[] = [
  { key: 'main' },
  { key: 'nvocc', title: 'NVOCC' },
  { key: 'ff', title: 'Freight forwarding' },
  { key: 'mnr', title: 'MNR' },
  { key: 'figures', title: 'Figures' },
  { key: 'finance', title: 'Finance' },
  { key: 'control', title: 'Control' },
]

export const KL_NAV: KlNavItem[] = [
  { label: 'Home', path: '/home', icon: House, modules: ['home'], group: 'main' },
  // Siddharth, 28 Dec: bookings, documents, BL approvals, local charges and enquiries stand in one NVOCC menu
  { label: 'NVOCC bookings', path: '/nvocc', icon: Ship, modules: ['nvocc'], group: 'nvocc', also: ['/bookings'] },
  { label: 'Documents', path: '/documents', icon: FileText, modules: ['bl_manifest', 'do_desk'], group: 'nvocc', also: ['/bl', '/do'] },
  // 26 Dec (SQL 3740): the same screen for BLs; staff follow their own there (RksSidebar says who has it)
  { label: 'BL approvals', path: '/bl-approvals', icon: ClipboardCheck, modules: ['bl_manifest'], group: 'nvocc', feature: 'bl_approval_screen' },
  { label: 'Local charges', path: '/local-charges', icon: Anchor, modules: ['accounts'], group: 'nvocc', also: ['/local-charges/agent', '/local-charges/customer'] },
  // Change 6 at Kinetic (19 Dec): the same Enquiries page and tables as RKS (company-scoped; staff record them too since SQL 4087)
  { label: 'Enquiries', path: '/enquiries', icon: Handshake, modules: ['nvocc', 'freight'], group: 'nvocc' },
  // Siddharth, 28 Dec: the freight jobs' own menu; `alone` is the name where it stands without the menu's heading
  { label: 'Bookings', alone: 'Freight forwarding', path: '/freight', icon: Boxes, modules: ['freight'], group: 'ff' },
  // 4013: the MNR page of RKS for the freight jobs
  { label: 'MNR', alone: 'Freight MNR', path: '/mnr-tracking', icon: Container, modules: ['freight'], group: 'ff' },
  // E2: the freight DOs the line gives; our own NVOCC DOs stay on the DO desk inside Documents
  { label: 'Delivery orders', path: '/delivery-orders', icon: ClipboardCheck, modules: ['freight'], group: 'ff', feature: 'delivery_orders' },
  // Siddharth, 28 Dec: what the lines charge us on the freight jobs; the NVOCC one above holds our tariff and the terminals' tariff
  { label: 'Local charges', alone: 'Freight local charges', path: '/local-charges/lines', icon: Anchor, modules: ['accounts'], group: 'ff' },
  // Siddharth, 28 Dec: the parts of the old "Free days & M&R" page each have their own line here, so the page has no row of tabs. Tracking holds the NVOCC containers and the freight jobs (the MNR page of RKS)
  { label: 'Repairs', path: '/free-days?tab=repairs', icon: Wrench, modules: ['mnr'], group: 'mnr', also: ['/mnr'] },
  { label: 'Tracking', path: '/free-days?tab=tracking', icon: MapPin, modules: ['nvocc', 'freight'], group: 'mnr', also: ['/free-days', '/mnr-tracking/nvocc', '/fleet/moves'] },
  { label: 'Seals', path: '/free-days?tab=seals', icon: Tag, modules: ['mnr', 'nvocc'], group: 'mnr' },
  { label: 'Free days', path: '/free-days?tab=dnd', icon: Clock, modules: ['dnd'], group: 'mnr', also: ['/dnd', '/detention'] },
  { label: 'Fleet', path: '/fleet', icon: Container, modules: ['fleet'], group: 'mnr', also: ['/master/containers'] },
  { label: 'Profit', path: '/profit', icon: TrendingUp, modules: ['home'], group: 'figures', adminOnly: true },
  { label: 'Rates', path: '/rates', icon: CircleDollarSign, modules: ['home'], group: 'figures', adminOnly: true },
  { label: 'Customers', path: '/customers', icon: Users, modules: ['home'], group: 'figures', adminOnly: true },
  { label: 'Agents', path: '/agents', icon: UserCog, modules: ['home'], group: 'figures', adminOnly: true },
  { label: 'Money', path: '/money', icon: Banknote, modules: ['home'], group: 'figures', adminOnly: true },
  { label: 'Finance', path: '/finance', icon: Landmark, modules: ['accounts'], group: 'finance' },
  { label: 'Invoicing', path: '/accounts', icon: Wallet, modules: ['accounts'], group: 'finance', also: ['/payables', '/port-invoices'] },
  // SQL 2807 (22 Dec): Kinetic invoices go through the same three approvals as RKS
  { label: 'Invoice approvals', path: '/invoice-approvals', icon: ClipboardCheck, modules: ['accounts'], group: 'finance', adminOnly: true },
  { label: 'SOA & settlement', path: '/soa', icon: Scale, modules: ['soa'], group: 'finance', adminOnly: true },
  { label: 'Approvals', path: '/approvals', icon: ClipboardCheck, modules: ['approvals'], group: 'control', badgeKey: 'approvals', also: ['/requests'] },
  { label: 'Reports', path: '/reports', icon: FileBarChart2, modules: ['reports'], group: 'control' },
  // 3581: Company report with the MIS as its tab, as at RKS; Admins only
  { label: 'Company report', path: '/company', icon: FileBarChart2, modules: ['home'], group: 'control', adminOnly: true },
  { label: 'Master data', path: '/master', icon: Database, modules: ['master', 'agents', 'agreements'], group: 'control', also: ['/agreements', '/portal/agent', '/agents', '/customers'] },
  { label: 'People and Permissions', path: '/admin/users', icon: ShieldCheck, modules: ['users'], group: 'control', adminOnly: true, also: ['/hr', '/people'] },
  { label: 'Settings', path: '/settings', icon: Settings, modules: ['settings'], group: 'control', also: ['/admin/safety', '/admin/database'] },
]

/**
 * The MD view's menu at Kinetic (switch md_view): Home, both booking lists, Profit, Rates, Customers, Agents, Money, Invoicing, Local charges, SOA for whoever has that part,
 * Company report (January change 14); all in one row. From the items the person already has, so none is added that they may not open.
 */
export function klMdNav(items: KlNavItem[], agents: boolean): KlNavItem[] {
  const has = (p: string) => items.find((i) => i.path === p), nv = has('/nvocc')
  const l: (KlNavItem | false | undefined)[] = [has('/home'), nv && { ...nv, label: 'NVOCC' }, has('/freight') && { ...has('/freight')!, label: 'Freight' }, has('/profit'), has('/rates'), has('/customers'), has('/agents'), has('/money'),
    has('/invoice-approvals') && { ...has('/invoice-approvals')!, label: 'Invoicing', also: ['/approvals', '/bl-approvals'] }, has('/local-charges'), agents && has('/soa') && { ...has('/soa')!, label: 'SOA' }, has('/company')]
  return l.filter((i): i is KlNavItem => !!i).map((i) => ({ ...i, group: 'main' as const }))
}

/** The Kinetic rail item that owns an address: the longest path (or `also` address) it starts with. */
export function klActivePath(pathname: string, search = '', /** the items this person has: what is not among them lights the one it is a part of */ items: KlNavItem[] = KL_NAV): string | null {
  // the lines of the MNR menu that are one page: its ?tab= says which
  const asked = `${pathname}?tab=${new URLSearchParams(search).get('tab') ?? ''}`
  if (items.some((i) => i.path === asked)) return asked
  let best: string | null = null
  let len = -1
  for (const it of items) {
    for (const p of [it.path, ...(it.also ?? [])]) {
      if ((pathname === p || pathname.startsWith(p + '/')) && p.length > len) { best = it.path; len = p.length }
    }
  }
  return best
}

/** Kinetic pages guarded as Admin only on top of their ticks (row 003c). Agency agreements and Finance were Admin only already. */
export const KL_ADMIN_ONLY_PATHS = ['/soa', '/admin/users', '/people', '/hr', '/agreements', '/company', '/profit', '/rates', '/money', '/alerts']
