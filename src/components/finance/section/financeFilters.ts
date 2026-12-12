import { useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCompanyKind } from '../../../lib/company'
import { todayIst, useIsAdmin } from '../shared'
import { useFinanceAccess } from './financeAccess'
import { fmtDay } from '../../ui/format'
import type { CompanyPick, FinanceQuery, ShowIn } from './financeApi'

/** Company, period and INR/USD choice, kept in the address so they carry across the Finance pages and into click-throughs. */

export type PeriodKey = 'this-month' | 'last-month' | 'this-quarter' | 'this-fy' | 'last-fy' | 'last-12' | 'custom'
export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'this-month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'this-quarter', label: 'This quarter' },
  { key: 'this-fy', label: 'This financial year' },
  { key: 'last-fy', label: 'Last financial year' },
  { key: 'last-12', label: 'Last 12 months' },
  { key: 'custom', label: 'Pick dates' },
]

const iso = (dt: Date) => dt.toISOString().slice(0, 10)
const monthStart = (y: number, m: number) => iso(new Date(Date.UTC(y, m, 1)))
const monthEnd = (y: number, m: number) => iso(new Date(Date.UTC(y, m + 1, 0)))

export function periodRange(key: PeriodKey, today: string, from?: string, to?: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1
  const fy = m >= 3 ? y : y - 1
  switch (key) {
    case 'last-month': return { from: monthStart(y, m - 1), to: monthEnd(y, m - 1) }
    // Indian FY quarters (Apr-Jun, Jul-Sep, Oct-Dec, Jan-Mar) fall on the calendar quarters
    case 'this-quarter': { const sm = Math.floor(m / 3) * 3; return { from: monthStart(y, sm), to: monthEnd(y, sm + 2) } }
    case 'this-fy': return { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }
    case 'last-fy': return { from: `${fy - 1}-04-01`, to: `${fy}-03-31` }
    case 'last-12': return { from: monthStart(y, m - 11), to: monthEnd(y, m) }
    case 'custom': return { from: from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : monthStart(y, m), to: to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : today }
    default: return { from: monthStart(y, m), to: monthEnd(y, m) }
  }
}

export interface FinanceFilters {
  query: FinanceQuery
  period: PeriodKey
  showIn: ShowIn
  today: string
  label: string
  set: (patch: Partial<{ company: CompanyPick; period: PeriodKey; from: string; to: string; showIn: ShowIn }>) => void
  /** The current filters as a query string, to carry into a link. */
  qs: string
}

const COMPANIES: CompanyPick[] = ['rks', 'kinetic', 'fedrex', 'all']

export function useFinanceFilters(): FinanceFilters {
  const [params, setParams] = useSearchParams()
  const active = useCompanyKind()
  const full = useIsAdmin()
  const today = todayIst()
  return useMemo(() => {
    const co = params.get('co') as CompanyPick | null
    // staff given Finance boxes see the open company (RKS) only; the company switch is Admin only
    const company: CompanyPick = !full ? active : co && COMPANIES.includes(co) ? co : active
    const p = params.get('p') as PeriodKey | null
    const period: PeriodKey = p && PERIODS.some((x) => x.key === p) ? p : 'this-month'
    const r = periodRange(period, today, params.get('from') ?? undefined, params.get('to') ?? undefined)
    const showIn: ShowIn = params.get('cur') === 'USD' ? 'USD' : 'INR'
    const set: FinanceFilters['set'] = (patch) => {
      const n = new URLSearchParams(params)
      if (patch.company) n.set('co', patch.company)
      if (patch.period) { n.set('p', patch.period); if (patch.period !== 'custom') { n.delete('from'); n.delete('to') } }
      if (patch.from) n.set('from', patch.from)
      if (patch.to) n.set('to', patch.to)
      if (patch.showIn) n.set('cur', patch.showIn)
      setParams(n, { replace: true })
    }
    const keep = new URLSearchParams()
    for (const k of ['co', 'p', 'from', 'to', 'cur']) { const v = params.get(k); if (v) keep.set(k, v) }
    const span = `${fmtDay(r.from)} to ${fmtDay(r.to)}`
    const label = period === 'custom' ? span : PERIODS.find((x) => x.key === period)!.label + ` (${span})`
    return { query: { company, from: r.from, to: r.to }, period, showIn, today, label, set, qs: keep.toString() }
  }, [params, setParams, active, today, full])
}

/** Links inside Finance keep the filters. */
export function useFinanceNav() {
  const nav = useNavigate()
  const { qs } = useFinanceFilters()
  const drill = useFinanceAccess().see('fin.drill')
  return {
    /** May click a figure through to the bookings behind it (the "Click a figure" box). */
    drill,
    /** Open the bookings behind a total. */
    bookings: (ids: string[], title: string) => { if (drill) nav({ pathname: '/finance/bookings', search: qs }, { state: { ids, title } }) },
    /** Open one booking's invoices and bills. */
    booking: (id: string) => { if (drill) nav({ pathname: `/finance/booking/${id}`, search: qs }) },
    to: (path: string, extra?: Record<string, string>) => {
      const p = new URLSearchParams(qs)
      for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v)
      nav({ pathname: path, search: p.toString() })
    },
  }
}
