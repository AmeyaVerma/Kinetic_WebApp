import { setPageActions } from '../../../lib/pageActions'
import { InHero } from '../../ui/heroSlot'
import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { PageHeader } from '../../ui/PageHeader'
import { AdminOnlyTag } from '../../ui/AdminOnlyTag'
import { Loading } from '../../ui/Loading'
import { DateInput } from '../../ui/DateInput'
import { fmtDay } from '../../ui/format'
import { VIZ } from '../../reports/ops/Charts'
import { useCurrentUser } from '../../../store/useAuthStore'
import { useCompanyKind, rksLook } from '../../../lib/company'
import { FinanceAccessProvider, FIN_PATH_STEM, FinRoute, OVERVIEW_STEMS, finReportKeys, firstFinancePath, reportStem, useFinanceAccess } from './financeAccess'
import { PERIODS, useFinanceFilters, type PeriodKey } from './financeFilters'
import { useZohoBooksAccess } from '../../../lib/zohoBooks'
import { NoAccessNote } from '../../ui/LockPage'
import { RksFinanceNav, RksPeriodBar, useRksPageTitle } from './FinanceNav'
import { useSimpleView } from '../../../lib/simpleView'
import { simplePageOpen } from '../../../lib/simplePages'

const FinanceHome = lazy(() => import('./FinanceHome').then((m) => ({ default: m.FinanceHome })))
const BookingProfit = lazy(() => import('./screens').then((m) => ({ default: m.BookingProfit })))
const Sales = lazy(() => import('./screens').then((m) => ({ default: m.Sales })))
const Receivables = lazy(() => import('./screens').then((m) => ({ default: m.Receivables })))
const Payables = lazy(() => import('./screens').then((m) => ({ default: m.Payables })))
const Purchases = lazy(() => import('./screens').then((m) => ({ default: m.Purchases })))
const BankZoho = lazy(() => import('./BankZoho').then((m) => ({ default: m.BankZoho })))
// 19 Dec: RKS gets the server's live Zoho bank feed (SQL 1890); other companies keep the live read above.
const BankFeed = lazy(() => import('./BankFeed').then((m) => ({ default: m.BankFeed })))
// 19 Dec (Ameya): Zoho sales and purchases matched to bookings, Admins and Sudarshan only (SQL 1950)
const ZohoByBooking = lazy(() => import('./ZohoByBooking').then((m) => ({ default: m.ZohoByBooking })))
// 20 Dec (Ameya, SQL 2280): line bills split into ocean freight (USD) and locals (INR), beside the freight buy; Admin only
const LineFreight = lazy(() => import('./LineFreight').then((m) => ({ default: m.LineFreight })))
// 19 Dec (Ameya): RKS Finance for staff with GP hidden (SQL 1980): Overview, Sales register, debtors, creditors, purchase register
const FinanceOverview = lazy(() => import('./StaffFinance').then((m) => ({ default: m.FinanceOverview })))
const SalesRegister = lazy(() => import('./StaffFinance').then((m) => ({ default: m.SalesRegister })))
const StaffReceivables = lazy(() => import('./StaffFinance').then((m) => ({ default: m.StaffReceivables })))
const StaffPayables = lazy(() => import('./StaffFinance').then((m) => ({ default: m.StaffPayables })))
const PurchaseRegister = lazy(() => import('./StaffFinance').then((m) => ({ default: m.PurchaseRegister })))
const OfficeExpenses = lazy(() => import('./OfficeExpenses').then((m) => ({ default: m.OfficeExpenses })))
const Taxes = lazy(() => import('./screens').then((m) => ({ default: m.Taxes })))
const InvoicePayments = lazy(() => import('../../invoicing/RksInvoiceReports').then((m) => ({ default: m.RksInvoiceReports })))
const NoDues = lazy(() => import('./NoDues').then((m) => ({ default: m.NoDues })))
const ReportsIndex = lazy(() => import('./reports').then((m) => ({ default: m.ReportsIndex })))
const FinanceReport = lazy(() => import('./reports').then((m) => ({ default: m.FinanceReport })))
const BookingsBehind = lazy(() => import('./drill').then((m) => ({ default: m.BookingsBehind })))
const BookingMoney = lazy(() => import('./drill').then((m) => ({ default: m.BookingMoney })))

/**
 * RKS Finance section (change 185 + Siddharth's P&L review). Admin has all of it; staff see only the pages, reports and downloads an Admin
 * ticked for them in Detailed access (Finance group, SQL 0940-0942). With no Finance box: no menu item, route or data.
 * Kept apart from Reports (operations only). Laid out like Zoho Books: Home, Overview, Booking profit, Sales, Receivables,
 * Payables, Purchases and expenses, Agents, Taxes and Reports.
 */
export const FINANCE_MENU: { path: string; label: string }[] = [
  { path: '', label: 'Home' },
  { path: 'overview', label: 'Overview' },
  { path: 'booking-profit', label: 'Booking profit' },
  { path: 'sales', label: 'Sales' },
  { path: 'sales-register', label: 'Sales register' },
  { path: 'receivables', label: 'Receivables' },
  { path: 'invoice-payments', label: 'Invoice payments' },
  { path: 'payables', label: 'Payables' },
  { path: 'purchases', label: 'Purchases and expenses' },
  { path: 'office-expenses', label: 'Office expenses' },
  { path: 'taxes', label: 'Taxes' },
  { path: 'no-dues', label: 'No-dues certificates' },
  { path: 'bank', label: 'Bank (Zoho)' },
  { path: 'zoho-bookings', label: 'Zoho by booking' },
  { path: 'line-freight', label: 'Line freight' },
  { path: 'reports', label: 'Reports' },
]

/** Route guard: RKS only; Admin, or someone holding at least one Finance View box (a preview shows the previewed person's boxes). */
export function FinanceGuard({ children }: { children: ReactNode }) {
  const user = useCurrentUser()
  const kind = useCompanyKind()
  const a = useFinanceAccess()
  const location = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  // P0: Kinetic shares the Finance section (its own company's figures by default)
  if (rksLook(kind) && !a.loaded) return <div className="py-10"><Loading /></div>
  // Ameya (19 Dec): at RKS a Finance page the person cannot open shows the usual short note in place (as every other RKS page), not a jump to Home
  const first = rksLook(kind) && a.any ? firstFinancePath(a, finReportKeys(kind !== 'fedrex'), kind !== 'fedrex') : null
  if (rksLook(kind) && !first) return <NoAccessNote />
  if (!rksLook(kind) || !a.any || !first) return <Navigate to="/home" replace state={{ noAccess: location.pathname }} />
  return <>{children}</>
}

/** The Reports list opens when at least one report is ticked. */
function ReportsRoute({ children }: { children: ReactNode }) {
  const a = useFinanceAccess()
  const { search } = useLocation()
  const rks = useCompanyKind() !== 'fedrex' /* Kinetic too, 21 Dec (SQL 2601) */
  if (!finReportKeys(rks).some((k) => a.see(reportStem(k)))) return <Navigate to={{ pathname: firstFinancePath(a, finReportKeys(rks), rks) ?? '/home', search }} replace />
  return <>{children}</>
}

/** An old link keeps the report it asked for (?iview=, ?from=). */
function ToReports() {
  const p = new URLSearchParams(useLocation().search)
  p.set('tab', 'reports')
  return <Navigate to={`/accounts?${p}`} replace />
}

export function FinancePage() {
  const a = useFinanceAccess()
  const { full } = a
  const { pathname } = useLocation()
  const rks = useCompanyKind() !== 'fedrex' /* Kinetic too, 21 Dec (SQL 2601) */
  const kind = useCompanyKind(), rksOnly = kind === 'rks' // the agent SOA stays at Kinetic
  const show = useMenuShow()
  const head = useRksPageTitle()
  const body = (
    <Suspense fallback={<div className="py-10"><Loading /></div>}>
        <Routes>
          {/* 19 Dec (Ameya, "it still looks the same"): on RKS everyone starts on the Overview; the GP dashboard moved to Admin only > Profit */}
          <Route index element={rks && a.loaded && OVERVIEW_STEMS.some((x) => a.see(x)) ? <KeepSearch to="/finance/overview" />
            : <FinRoute stem="fin.home" alt={['fin.unmatched_bills', 'fin.overview']}><FinanceHome /></FinRoute>} />
          {rks && <Route path="profit" element={<FinRoute stem="fin.home"><FinanceHome /></FinRoute>} />}
          {/* final decisions: Overview is part of Home; Agents moved to the SOA page */}
          <Route path="overview" element={rks ? <FinRoute stem={OVERVIEW_STEMS[0]} alt={OVERVIEW_STEMS}><FinanceOverview /></FinRoute> : <KeepSearch to="/finance" />} />
          {rks && <Route path="sales-register" element={<FinRoute stem="fin.sales_register"><SalesRegister /></FinRoute>} />}
          <Route path="booking-profit" element={<FinRoute stem="fin.booking_profit"><BookingProfit /></FinRoute>} />
          <Route path="sales" element={<FinRoute stem="fin.sales"><Sales /></FinRoute>} />
          <Route path="receivables" element={<FinRoute stem="fin.receivables">{rks ? <StaffReceivables /> : <Receivables />}</FinRoute>} />
          {/* 20 Dec (page plan): at RKS Invoice payments was the same screen as Invoicing > Reports; the Finance copy goes, its link opens Invoicing */}
          <Route path="invoice-payments" element={rks ? <ToReports /> : <FinRoute stem="fin.receivables"><InvoicePayments /></FinRoute>} />
          <Route path="payables" element={<FinRoute stem="fin.payables">{rks ? <StaffPayables /> : <Payables />}</FinRoute>} />
          <Route path="purchases" element={<FinRoute stem="fin.purchases">{rks ? <PurchaseRegister /> : <Purchases />}</FinRoute>} />
          {/* 20 Dec (Ameya): at RKS Finance has no link to the agent SOA */}
          <Route path="agents" element={<Navigate to={rksOnly ? '/finance' : '/soa'} replace />} /> {/* Kinetic keeps its agent SOA (settled 18 Dec) */}
          {/* 1980: on RKS the bank lines open for an Admin or the fin.bank box; balances stay Admin only (server side) */}
          <Route path="bank" element={rks ? <FinRoute stem="fin.bank"><BankPage /></FinRoute> : <BankPage />} />
          <Route path="zoho-bookings" element={<ZohoByBooking />} />
          <Route path="line-freight" element={kind === 'kinetic' && !show('line-freight') ? <Navigate to="/finance" replace /> : <LineFreight />} />
          <Route path="taxes" element={<FinRoute stem="fin.taxes"><Taxes /></FinRoute>} />
          {rks && <Route path="office-expenses" element={<FinRoute stem="fin.office"><OfficeExpenses /></FinRoute>} />}
          {/* change 3 (19 Dec): no-dues certificates per financial year, SQL 1550 */}
          <Route path="no-dues" element={<FinRoute stem="fin.no_dues"><NoDues /></FinRoute>} />
          <Route path="reports" element={<ReportsRoute><ReportsIndex /></ReportsRoute>} />
          <Route path="reports/:key" element={<FinanceReport />} />
          <Route path="bookings" element={<FinRoute stem="fin.drill"><BookingsBehind /></FinRoute>} />
          <Route path="booking/:id" element={<FinRoute stem="fin.drill"><BookingMoney /></FinRoute>} />
          <Route path="*" element={<Navigate to="/finance" replace />} />
        </Routes>
    </Suspense>
  )
  if (rks) {
    // RKS: grouped side menu, one clean header per page with the period on the right
    return (
      <div className="flex flex-col gap-4 lg:flex-row lg:gap-7" data-testid="finance-section">
        <RksFinanceNav show={show} admin={full} />
        <div className="min-w-0 flex-1 space-y-5">
          {/* glass design (20 Dec): the title row sits in the gradient hero */}
          {!pathname.endsWith('/office-expenses') && <InHero>
          <header className="page-header flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">
                Finance{head.group && <><span className="text-border">/</span><span className={head.adminOnly ? 'text-warning' : ''}>{head.group}</span></>}
              </p>
              <h1 className="mt-1 text-[24px] font-bold leading-tight tracking-tight text-text">{head.title}</h1>
            </div>
            <div ref={setPageActions} className="flex flex-wrap items-center gap-2">{!pathname.endsWith('/no-dues') && !pathname.endsWith('/bank') && <RksPeriodBar currency={head.adminOnly || pathname.includes('/reports/')} />}</div>
          </header>
          </InHero>}
          {body}
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-4" data-testid="finance-section">
      {/* final decisions: no subtitle line */}
      <PageHeader title="Finance" tag={full ? <AdminOnlyTag /> : undefined} />
      <FinanceMenu />
      {/* the no-dues list has its own financial-year picker; the period and currency do not apply to it */}
      {!pathname.endsWith('/no-dues') && <FilterBar />}
      {body}
    </div>
  )
}

/** Whether the person may open a Finance page (the menu shows only these; each route checks again, and so does the database). */
function useMenuShow(): (path: string) => boolean {
  const a = useFinanceAccess()
  const zoho = useZohoBooksAccess()
  const rksOnly = useCompanyKind() === 'rks'
  const rks = useCompanyKind() !== 'fedrex' /* Kinetic too, 21 Dec (SQL 2601) */
  const simple = useSimpleView() // 22 Dec: the MD's Finance has no matching, splitting, certificate or Form 16A pages
  return (path) => simple && !simplePageOpen(`/finance/${path}`, '/accounts') ? false : path === 'bank' ? (rks ? a.see('fin.bank') : a.full) : path === 'zoho-bookings' ? zoho.show
    : path === 'line-freight' ? (rksOnly || zoho.show) && a.full // Kinetic: once its Zoho is connected; the page is made of the lines' bills there
    : path === 'reports' ? finReportKeys(rks).some((k) => a.see(reportStem(k)))
    : path === 'overview' ? rks && OVERVIEW_STEMS.some((x) => a.see(x))
    : path === 'office-expenses' ? rks && a.see('fin.office')
    : path === 'sales-register' ? rks && a.see('fin.sales_register')
    : path === 'profit' ? rks && a.see('fin.home')
    : path === '' ? (rks && !a.full ? a.see('fin.home') : a.see('fin.home') || a.see('fin.unmatched_bills') || a.see('fin.overview')) : a.see(FIN_PATH_STEM[path])
}

function FinanceMenu() {
  const { qs } = useFinanceFilters()
  const show = useMenuShow()
  const items = FINANCE_MENU.filter((m) => m.path !== 'profit' && show(m.path))
  return (
    <nav className="flex flex-wrap gap-1 border-b border-border pb-2" aria-label="Finance">
      {items.map((m, i) => (
        <NavLink key={m.path} end={m.path === ''} to={{ pathname: m.path ? `/finance/${m.path}` : '/finance', search: qs }}
          className={({ isActive }) => `inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium ${isActive ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: VIZ[i % VIZ.length] }} />{m.label}
        </NavLink>
      ))}
    </nav>
  )
}

/** Period and INR/USD on every Finance page (the company is the one open at the top). */
function FilterBar() {
  const f = useFinanceFilters()
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
  const pill = (on: boolean) => `px-2.5 py-1 text-[12px] font-medium ${on ? 'bg-accent text-accent-ink' : 'text-text-2 hover:bg-surface-head'}`
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="finance-filters">
      {/* final decisions: no company dropdown; Finance follows the company switch at the top */}
      <select aria-label="Period" value={f.period} onChange={(e) => f.set({ period: e.target.value as PeriodKey })} className={sel}>
        {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      {f.period === 'custom' && (
        <>
          <DateInput aria-label="From" value={f.query.from} onChange={(v) => { if (v) f.set({ from: v }) }} className="w-[9.5rem]" inputClassName={sel} />
          <span className="text-[12px] text-text-muted">to</span>
          <DateInput aria-label="To" value={f.query.to} onChange={(v) => { if (v) f.set({ to: v }) }} className="w-[9.5rem]" inputClassName={sel} />
        </>
      )}
      {/* Admin test 12 Dec: the period showed as 2026-12-01 to 2026-12-31; dates are dd/mm/yyyy, and the custom boxes are the shared date box */}
      {f.period !== 'custom' && <span className="text-[12px] text-text-muted">{fmtDay(f.query.from)} to {fmtDay(f.query.to)}</span>}
      <span className="ml-auto inline-flex overflow-hidden rounded-btn border border-border" role="group" aria-label="Show amounts in">
        <button type="button" className={pill(f.showIn === 'INR')} aria-pressed={f.showIn === 'INR'} onClick={() => f.set({ showIn: 'INR' })}>₹ INR</button>
        <button type="button" className={pill(f.showIn === 'USD')} aria-pressed={f.showIn === 'USD'} onClick={() => f.set({ showIn: 'USD' })}>$ USD</button>
      </span>
    </div>
  )
}

function KeepSearch({ to }: { to: string }) {
  const { search } = useLocation()
  return <Navigate to={{ pathname: to, search }} replace />
}

/** The /finance/* route: guard and page together, so App.tsx lazy-loads one thing. */
export function FinanceSection() {
  return <FinanceAccessProvider><FinanceGuard><FinancePage /></FinanceGuard></FinanceAccessProvider>
}

/** RKS: the saved, auto-refreshing feed. Every other company: the live read, unchanged. */
function BankPage() {
  return useCompanyKind() !== 'fedrex' /* Kinetic too, 21 Dec (SQL 2601) */ ? <BankFeed /> : <BankZoho />
}
