import { SaveView } from '../../list/SaveView'
import type { ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import {
  ArrowDownLeft, ArrowUpRight, BadgeIndianRupee, BarChart3, BookOpenCheck, CalendarRange, FileCheck2, FileSpreadsheet, Landmark, LayoutDashboard,
  Link2, Lock, ReceiptText, Ship, ShoppingCart, TrendingUp, Wallet,
} from 'lucide-react'
import { DateInput } from '../../ui/DateInput'
import { fmtDay } from '../../ui/format'
import { PERIODS, useFinanceFilters, type PeriodKey } from './financeFilters'
import { STAFF_REPORTS } from './staffFinanceCalc'

/**
 * RKS Finance layout (Ameya, 19 Dec 11:48pm: "it still looks the same and doesnt look organised ... creative clean and minimal").
 * The fourteen tabs in one row become a grouped side menu: Overview, Money in, Money out, Bank, Tax and compliance, Reports, and an
 * "Admin only" group (profit, booking profit, sales with GP, Zoho by booking) that only an Admin ever sees. Which items show is decided by
 * the caller (the same Detailed access boxes as before), and the database still refuses whatever a box does not open.
 */
export interface NavItem { path: string; label: string }

export interface Group { title: string; adminOnly?: boolean; items: { path: string; label: string; icon: ReactNode }[] }
const I = 15
export const RKS_NAV: Group[] = [
  { title: '', items: [{ path: 'overview', label: 'Overview', icon: <LayoutDashboard size={I} /> }] },
  { title: 'Money in', items: [
    { path: 'sales-register', label: 'Sales register', icon: <FileSpreadsheet size={I} /> },
    { path: 'receivables', label: 'Receivables', icon: <ArrowDownLeft size={I} /> },
  ] },
  { title: 'Money out', items: [
    { path: 'purchases', label: 'Purchases', icon: <ShoppingCart size={I} /> },
    { path: 'payables', label: 'Payables', icon: <ArrowUpRight size={I} /> },
    { path: 'office-expenses', label: 'Office expenses', icon: <ReceiptText size={I} /> },
  ] },
  { title: 'Bank', items: [{ path: 'bank', label: 'Bank (live)', icon: <Landmark size={I} /> }] },
  { title: 'Tax and compliance', items: [
    { path: 'taxes', label: 'Taxes and Form 16A', icon: <BadgeIndianRupee size={I} /> },
    { path: 'no-dues', label: 'No-dues certificates', icon: <FileCheck2 size={I} /> },
  ] },
  { title: 'Reports', items: [{ path: 'reports', label: 'All reports', icon: <BarChart3 size={I} /> }] },
  { title: 'Admin only', adminOnly: true, items: [
    { path: 'profit', label: 'Profit dashboard', icon: <TrendingUp size={I} /> },
    { path: 'booking-profit', label: 'Booking profit', icon: <BookOpenCheck size={I} /> },
    { path: 'sales', label: 'Sales and GP', icon: <Wallet size={I} /> },
    { path: 'zoho-bookings', label: 'Zoho by booking', icon: <Link2 size={I} /> },
    { path: 'line-freight', label: 'Line freight', icon: <Ship size={I} /> },
  ] },
]

/** The grouped side menu (a row of chips on a narrow screen). `show(path)` says whether the person may open that page. */
export function RksFinanceNav({ show, admin, nav = RKS_NAV, base = '/finance' }: { show: (path: string) => boolean; admin: boolean; /** Fedrex has its own list and address */ nav?: Group[]; base?: string }) {
  const { qs } = useFinanceFilters()
  // A non-Admin never sees the Admin group; Zoho by booking, which an Admin may also give to named viewers (1950), then sits under Reports.
  const extra = admin ? [] : nav.filter((g) => g.adminOnly).flatMap((g) => g.items).filter((i) => show(i.path))
  const groups = nav.map((g) => ({ ...g, items: [...g.items.filter((i) => show(i.path)), ...(g.title === 'Reports' ? extra : [])] }))
    .filter((g) => g.items.length && (!g.adminOnly || admin))
  const link = (path: string) => ({ pathname: `${base}/${path}`, search: qs })
  return (
    <>
      {/* wide screens: a quiet rail */}
      <nav aria-label="Finance" className="sticky top-[calc(var(--topbar-h)+1rem)] hidden w-[208px] shrink-0 self-start lg:block" data-testid="finance-nav">
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.title || 'top'}>
              {g.title && (
                <p className={`mb-1 flex items-center gap-1.5 px-3 text-[10.5px] font-semibold uppercase tracking-[0.12em] ${g.adminOnly ? 'text-warning' : 'text-text-muted'}`}>
                  {g.adminOnly && <Lock size={11} />}{g.title}
                </p>
              )}
              <ul className="space-y-0.5">
                {g.items.map((i) => (
                  <li key={i.path}>
                    <NavLink to={link(i.path)}
                      className={({ isActive }) => `group flex items-center gap-2.5 rounded-[9px] px-3 py-2 text-[13px] transition-colors ${isActive ? 'bg-accent text-accent-ink shadow-sm' : 'text-text-2 hover:bg-surface-head hover:text-text'}`}>
                      {({ isActive }) => <><span className={isActive ? 'text-accent-ink' : 'text-text-muted group-hover:text-accent'}>{i.icon}</span><span className="font-medium">{i.label}</span></>}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </nav>
      {/* narrow screens: one scrolling row */}
      <nav aria-label="Finance" className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
        {groups.flatMap((g) => g.items.map((i) => (
          <NavLink key={i.path} to={link(i.path)}
            className={({ isActive }) => `inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium ${isActive ? 'border-accent bg-accent text-accent-ink' : g.adminOnly ? 'border-warning/40 text-text-2' : 'border-border text-text-2'}`}>
            {i.icon}{i.label}
          </NavLink>
        )))}
      </nav>
    </>
  )
}

/** The page title of the open Finance page, from the menu. */
export function useRksPageTitle(nav: Group[] = RKS_NAV): { title: string; group: string; adminOnly: boolean } {
  const { pathname } = useLocation()
  const [seg0, sub] = pathname.replace(/^(\/cfs)?\/finance\/?/, '').split('/')
  const seg = seg0 || 'overview'
  if (seg === 'reports' && sub) {
    const staff = STAFF_REPORTS.find((r) => r.key === sub)
    const engine: Record<string, string> = { 'gp-per-teu': 'GP per TEU', 'fx-gain-loss': 'Exchange gain/loss', leakage: 'Leakage', 'cash-forecast': 'Cash forecast', 'margin-alerts': 'Margin alerts', 'agent-scorecard': 'Agent scorecard', 'customer-profitability': 'Customer profitability', 'cash-collections': 'Cash and collections', 'unbilled-jobs': 'Unbilled jobs', tds: 'TDS' }
    const adminOnly = !staff && !['cash-collections', 'unbilled-jobs', 'tds'].includes(sub)
    return { title: staff?.label ?? engine[sub] ?? 'Report', group: adminOnly ? 'Admin only' : 'Reports', adminOnly }
  }
  for (const g of nav) for (const i of g.items) if (i.path === seg) return { title: i.label, group: g.title, adminOnly: !!g.adminOnly }
  if (seg === 'bookings' || seg === 'booking') return { title: 'Bookings behind a figure', group: 'Admin only', adminOnly: true }
  return { title: 'Finance', group: '', adminOnly: false }
}

/** Period chips and INR/USD in one quiet line, at the top right of each page. */
export function RksPeriodBar({ currency = true, part }: { currency?: boolean; /** offer freight and NVOCC apart, where the company has both (default: where the currency choice shows) */ part?: boolean }) {
  const f = useFinanceFilters()
  const quick: PeriodKey[] = ['this-month', 'last-month', 'this-quarter', 'this-fy']
  const chip = (on: boolean) => `shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${on ? 'bg-text text-surface' : 'text-text-2 hover:bg-surface-head'}`
  const sel = 'rounded-input border border-border bg-surface px-2 py-1 text-[12px] text-text'
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="finance-filters">
      {f.parts && (part ?? currency) && (
        <span className="inline-flex overflow-hidden rounded-full border border-border bg-surface p-0.5" role="group" aria-label="Kind of booking" data-testid="finance-part">
          {([[null, 'All'], ['freight', 'Freight'], ['nvocc', 'NVOCC']] as const).map(([k, label]) => <button key={label} type="button" aria-pressed={f.part === k} onClick={() => f.set({ part: k })}
            className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${f.part === k ? 'bg-text text-surface' : 'text-text-2 hover:bg-surface-head'}`}>{label}</button>)}
        </span>
      )}
      {/* F179: five choices do not fit on a phone; there it is one list */}
      <select aria-label="Period" value={f.period} onChange={(e) => f.set({ period: e.target.value as PeriodKey })} className={`${sel} md:hidden`} data-testid="period-pick-phone">
        {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      <div className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-border bg-surface p-0.5 max-md:hidden" role="group" aria-label="Period">
        {quick.map((k) => <button key={k} type="button" className={chip(f.period === k)} aria-pressed={f.period === k} onClick={() => f.set({ period: k })}>{PERIODS.find((p) => p.key === k)!.label.replace('This financial year', 'This FY')}</button>)}
        <label className={`${chip(!quick.includes(f.period))} inline-flex items-center gap-1`}>
          <CalendarRange size={12} />
          <select aria-label="More periods" value={quick.includes(f.period) ? '' : f.period} onChange={(e) => e.target.value && f.set({ period: e.target.value as PeriodKey })} className="bg-transparent text-[12px] outline-none">
            <option value="">More</option>
            {PERIODS.filter((p) => !quick.includes(p.key)).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </label>
      </div>
      {f.period === 'custom'
        ? <span className="inline-flex items-center gap-1.5">
            <DateInput aria-label="From" value={f.query.from} onChange={(v) => { if (v) f.set({ from: v }) }} className="w-[9rem]" inputClassName={sel} />
            <span className="text-[12px] text-text-muted">to</span>
            <DateInput aria-label="To" value={f.query.to} onChange={(v) => { if (v) f.set({ to: v }) }} className="w-[9rem]" inputClassName={sel} />
          </span>
        : <span className="text-[11.5px] text-text-muted">{fmtDay(f.query.from)} to {fmtDay(f.query.to)}</span>}
      {currency && (
        <span className="inline-flex overflow-hidden rounded-full border border-border bg-surface p-0.5" role="group" aria-label="Show amounts in">
          {(['INR', 'USD'] as const).map((c) => <button key={c} type="button" aria-pressed={f.showIn === c} onClick={() => f.set({ showIn: c })}
            className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${f.showIn === c ? 'bg-text text-surface' : 'text-text-2 hover:bg-surface-head'}`}>{c === 'INR' ? '₹' : '$'} {c}</button>)}
        </span>
      )}
      <SaveView />
    </div>
  )
}

