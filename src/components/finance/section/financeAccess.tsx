import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAccess } from '../../../lib/access'
import { useIsAdmin } from '../shared'

/**
 * Finance access (Siddharth, 12 Dec): every Finance page, tab and report has a View and a Use box in Detailed access (SQL 0940).
 * View opens it; Use lets the person download its tables (Excel, PDF, CSV). "fin.drill" is clicking a figure through to the
 * bookings behind it and one booking's money. Admin always has all of it. The database checks the same boxes (SQL 0941, 0942).
 */
export type FinStem =
  | 'fin.home' | 'fin.unmatched_bills' | 'fin.overview' | 'fin.booking_profit' | 'fin.sales' | 'fin.receivables' | 'fin.payables'
  | 'fin.purchases' | 'fin.agents' | 'fin.taxes' | 'fin.no_dues' | 'fin.drill' | `fin.rep.${string}`

/** Each menu path and the box that opens it. */
export const FIN_PATH_STEM: Record<string, FinStem> = {
  '': 'fin.home', 'booking-profit': 'fin.booking_profit', sales: 'fin.sales', receivables: 'fin.receivables',
  payables: 'fin.payables', purchases: 'fin.purchases', taxes: 'fin.taxes', 'no-dues': 'fin.no_dues',
  // RKS invoice payment reports (SQL 1611): same box as Receivables
  'invoice-payments': 'fin.receivables',
}
/* Final decisions (15 Dec): Overview merged into Home (its box still opens Home) and the Agents tab removed (the SOA page has agent
   balances and rebate due). The fin.overview and fin.agents boxes stay in Detailed access so saved ticks still read. */

/** The ten reports, by address key (kept here so the menu need not load the reports file). */
export const FIN_REPORT_KEYS = ['gp-per-teu', 'fx-gain-loss', 'leakage', 'cash-forecast', 'tds', 'unbilled-jobs', 'margin-alerts', 'cash-collections', 'agent-scorecard', 'customer-profitability']

/** Report address key (reports/:key) → its box. */
export const reportStem = (key: string): FinStem => `fin.rep.${key === 'customer-profitability' ? 'customer_profit' : key.replace(/-/g, '_')}`

export interface FinanceAccess {
  /** Admin of the open company (not a preview of someone else). */
  full: boolean
  loaded: boolean
  see: (stem: FinStem) => boolean
  use: (stem: FinStem) => boolean
  /** Holds at least one Finance View: the Finance menu item and section open. */
  any: boolean
}

const AccessCtx = createContext<FinanceAccess | null>(null)

/** Reads the boxes once for the whole Finance section, so every table and link shares one answer (and one request). */
export function FinanceAccessProvider({ children }: { children: ReactNode }) {
  const value = useFinanceAccessOwn()
  return <AccessCtx.Provider value={value}>{children}</AccessCtx.Provider>
}

export function useFinanceAccess(): FinanceAccess {
  const shared = useContext(AccessCtx)
  const own = useFinanceAccessOwn(shared !== null)
  return shared ?? own
}

/** `skip`: a provider above already answers, so this copy reads nothing (hooks still run in the same order). */
function useFinanceAccessOwn(skip = false): FinanceAccess {
  const full = useIsAdmin()
  const access = useAccess(skip)
  return useMemo<FinanceAccess>(() => {
    const see = (stem: FinStem) => full || access.can(`${stem}.view`)
    return {
      full,
      loaded: full || access.loaded,
      see,
      use: (stem) => full || (access.can(`${stem}.view`) && access.can(`${stem}.use`)),
      any: full || access.any((k) => k.startsWith('fin.') && k.endsWith('.view')),
    }
  }, [full, access])
}

/** The box of the page or table being shown, so FinanceExport knows which Use box allows its downloads. */
const StemCtx = createContext<FinStem>('fin.home')
export const useFinStem = () => useContext(StemCtx)
export function FinStemScope({ stem, children }: { stem: FinStem; children: ReactNode }) {
  return <StemCtx.Provider value={stem}>{children}</StemCtx.Provider>
}

/** The first Finance page this person may open (Home first), or the reports list, or null. */
export function firstFinancePath(a: FinanceAccess, reportKeys: string[] = FIN_REPORT_KEYS): string | null {
  for (const [path, stem] of Object.entries(FIN_PATH_STEM)) if (a.see(stem)) return path ? `/finance/${path}` : '/finance'
  if (a.see('fin.unmatched_bills') || a.see('fin.overview')) return '/finance'
  if (reportKeys.some((k) => a.see(reportStem(k)))) return '/finance/reports'
  return null
}

/** One Finance route: shown when its box is ticked, otherwise sent to the first page the person may open. */
export function FinRoute({ stem, alt, children }: { stem: FinStem; alt?: FinStem | FinStem[]; children: ReactNode }) {
  const a = useFinanceAccess()
  const fallback = firstFinancePath(a)
  const { search } = useLocation()
  if (!a.loaded) return null
  const alts = alt ? (Array.isArray(alt) ? alt : [alt]) : []
  if (!a.see(stem) && !alts.some((x) => a.see(x))) return <Navigate to={{ pathname: fallback ?? '/home', search: fallback ? search : '' }} replace />
  return <FinStemScope stem={stem}>{children}</FinStemScope>
}
