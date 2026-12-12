import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { PageHeader } from '../../ui/PageHeader'
import { AdminOnlyTag } from '../../ui/AdminOnlyTag'
import { Loading } from '../../ui/Loading'
import { VIZ } from '../../reports/ops/Charts'
import { useCurrentUser } from '../../../store/useAuthStore'
import { useCompanyKind } from '../../../lib/company'
import { useIsAdmin } from '../shared'
import { COMPANY_LABEL, PROFIT_ENGINE_READY, type CompanyPick } from './financeApi'
import { PERIODS, useFinanceFilters, type PeriodKey } from './financeFilters'

const FinanceHome = lazy(() => import('./FinanceHome').then((m) => ({ default: m.FinanceHome })))
const Overview = lazy(() => import('./screens').then((m) => ({ default: m.Overview })))
const BookingProfit = lazy(() => import('./screens').then((m) => ({ default: m.BookingProfit })))
const Sales = lazy(() => import('./screens').then((m) => ({ default: m.Sales })))
const Receivables = lazy(() => import('./screens').then((m) => ({ default: m.Receivables })))
const Payables = lazy(() => import('./screens').then((m) => ({ default: m.Payables })))
const Purchases = lazy(() => import('./screens').then((m) => ({ default: m.Purchases })))
const Agents = lazy(() => import('./screens').then((m) => ({ default: m.Agents })))
const Taxes = lazy(() => import('./screens').then((m) => ({ default: m.Taxes })))
const ReportsIndex = lazy(() => import('./reports').then((m) => ({ default: m.ReportsIndex })))
const FinanceReport = lazy(() => import('./reports').then((m) => ({ default: m.FinanceReport })))
const BookingsBehind = lazy(() => import('./drill').then((m) => ({ default: m.BookingsBehind })))
const BookingMoney = lazy(() => import('./drill').then((m) => ({ default: m.BookingMoney })))

/**
 * RKS Finance section (change 185 + Siddharth's P&L review). Admin only: no menu item, route or data for staff.
 * Kept apart from Reports (operations only). Laid out like Zoho Books: Home, Overview, Booking profit, Sales, Receivables,
 * Payables, Purchases and expenses, Agents, Taxes and Reports.
 */
export const FINANCE_MENU: { path: string; label: string }[] = [
  { path: '', label: 'Home' },
  { path: 'overview', label: 'Overview' },
  { path: 'booking-profit', label: 'Booking profit' },
  { path: 'sales', label: 'Sales' },
  { path: 'receivables', label: 'Receivables' },
  { path: 'payables', label: 'Payables' },
  { path: 'purchases', label: 'Purchases and expenses' },
  { path: 'agents', label: 'Agents' },
  { path: 'taxes', label: 'Taxes' },
  { path: 'reports', label: 'Reports' },
]

/** Route guard: RKS only, Admin only (a "view as" preview of another role is turned away too). */
export function FinanceGuard({ children }: { children: ReactNode }) {
  const user = useCurrentUser()
  const kind = useCompanyKind()
  const admin = useIsAdmin()
  const location = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  if (kind !== 'rks' || !admin) return <Navigate to="/home" replace state={{ noAccess: location.pathname }} />
  return <>{children}</>
}

export function FinancePage() {
  return (
    <div className="space-y-4" data-testid="finance-section">
      <PageHeader title="Finance" tag={<AdminOnlyTag />}
        subtitle={PROFIT_ENGINE_READY ? 'Profit, sales, receivables, payables and agents. Every profit figure comes from the profit engine.' : 'Profit, sales, receivables, payables and agents. Profit figures appear once the profit engine is switched on; the lists already on file show now.'} />
      <FinanceMenu />
      <FilterBar />
      <Suspense fallback={<div className="py-10"><Loading /></div>}>
        <Routes>
          <Route index element={<FinanceHome />} />
          <Route path="overview" element={<Overview />} />
          <Route path="booking-profit" element={<BookingProfit />} />
          <Route path="sales" element={<Sales />} />
          <Route path="receivables" element={<Receivables />} />
          <Route path="payables" element={<Payables />} />
          <Route path="purchases" element={<Purchases />} />
          <Route path="agents" element={<Agents />} />
          <Route path="taxes" element={<Taxes />} />
          <Route path="reports" element={<ReportsIndex />} />
          <Route path="reports/:key" element={<FinanceReport />} />
          <Route path="bookings" element={<BookingsBehind />} />
          <Route path="booking/:id" element={<BookingMoney />} />
          <Route path="*" element={<Navigate to="/finance" replace />} />
        </Routes>
      </Suspense>
    </div>
  )
}

function FinanceMenu() {
  const { qs } = useFinanceFilters()
  return (
    <nav className="flex flex-wrap gap-1 border-b border-border pb-2" aria-label="Finance">
      {FINANCE_MENU.map((m, i) => (
        <NavLink key={m.path} end={m.path === ''} to={{ pathname: m.path ? `/finance/${m.path}` : '/finance', search: qs }}
          className={({ isActive }) => `inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium ${isActive ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: VIZ[i % VIZ.length] }} />{m.label}
        </NavLink>
      ))}
    </nav>
  )
}

/** Company, period and INR/USD on every Finance page. */
function FilterBar() {
  const f = useFinanceFilters()
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
  const pill = (on: boolean) => `px-2.5 py-1 text-[12px] font-medium ${on ? 'bg-accent text-accent-ink' : 'text-text-2 hover:bg-surface-head'}`
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="finance-filters">
      <select aria-label="Company" value={f.query.company} onChange={(e) => f.set({ company: e.target.value as CompanyPick })} className={sel}>
        {(['rks', 'kinetic', 'fedrex', 'all'] as CompanyPick[]).map((c) => <option key={c} value={c}>{COMPANY_LABEL[c]}</option>)}
      </select>
      <select aria-label="Period" value={f.period} onChange={(e) => f.set({ period: e.target.value as PeriodKey })} className={sel}>
        {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      {f.period === 'custom' && (
        <>
          <input type="date" aria-label="From" value={f.query.from} onChange={(e) => e.target.value && f.set({ from: e.target.value })} className={sel} />
          <span className="text-[12px] text-text-muted">to</span>
          <input type="date" aria-label="To" value={f.query.to} onChange={(e) => e.target.value && f.set({ to: e.target.value })} className={sel} />
        </>
      )}
      {f.period !== 'custom' && <span className="text-[12px] text-text-muted">{f.query.from} to {f.query.to}</span>}
      <span className="ml-auto inline-flex overflow-hidden rounded-btn border border-border" role="group" aria-label="Show amounts in">
        <button type="button" className={pill(f.showIn === 'INR')} aria-pressed={f.showIn === 'INR'} onClick={() => f.set({ showIn: 'INR' })}>₹ INR</button>
        <button type="button" className={pill(f.showIn === 'USD')} aria-pressed={f.showIn === 'USD'} onClick={() => f.set({ showIn: 'USD' })}>$ USD</button>
      </span>
    </div>
  )
}

/** The /finance/* route: guard and page together, so App.tsx lazy-loads one thing. */
export function FinanceSection() {
  return <FinanceGuard><FinancePage /></FinanceGuard>
}
