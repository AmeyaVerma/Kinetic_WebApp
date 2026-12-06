import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Pill } from '../ui/Pill'
import { Skeleton } from '../ui/Skeleton'
import { PageHeader } from '../ui/PageHeader'
import { NumberCard } from '../ui/NumberCard'
import { BarChart } from '../ui/BarChart'
import { useReadiness } from '../admin/ReadinessTab'
import { CsvButton } from '../ui/CsvButton'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { loadHomeData } from '../../lib/rksHome'
import { MyWorkCard } from '../work/WorkUi'
import * as kpi from '../../lib/kpi'
import type { Role } from '../../lib/types'

/**
 * RKS Home (U3). Every number comes from src/lib/kpi.ts and returns the rows it counts, so a card and the list behind it show the same count.
 * Cards are chosen by role in `cards` below; a person with several roles sees the merged set, each card once.
 * A card with no data source yet shows "—" and says so, never an invented number.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const money = (n: number, cur: string) => new Intl.NumberFormat(cur === 'USD' ? 'en-US' : 'en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n)

interface HomeCard { id: string; label: string; roles: Role[]; value: number | null; context: string; to: string }
interface InvRow extends kpi.OverdueInvoiceRow { status: string | null }

/** F7: a thin banner for Admin until every blocking readiness check is green. The count comes from the server function, not from a hand tick. */
function GoLiveBanner() {
  const { rows } = useReadiness()
  if (!rows) return null
  const blocking = rows.filter((r) => r.blocking)
  const green = blocking.filter((r) => r.status === 'ok').length
  if (blocking.length === 0 || green === blocking.length) return null
  return <Link to="/admin/safety" className="mb-4 flex items-center justify-between rounded-btn border border-line bg-surface-2 px-4 py-2 text-xs text-heading hover:bg-hov"><span><b>Go-live readiness:</b> {green} of {blocking.length} checks green</span><span className="font-medium text-link">Open →</span></Link>
}

export function RksHome() {
  const user = useCurrentUser()
  const nav = useNavigate()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const role = (viewAs ?? user?.role ?? 'ops') as Role
  const [data, setData] = useState<kpi.HomeData | null>(null)
  const [approvals, setApprovals] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<number | null>(null)
  const [overdue, setOverdue] = useState<InvRow[] | null>(null)
  const [settle, setSettle] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    void loadHomeData().then((d) => { if (live) setData(d) })
    void supabase.from('approvals').select('*', { count: 'exact', head: true }).eq('status', 'Pending').then(({ count }) => { if (live) setApprovals(count ?? 0) })
    void supabase.from('invoices').select('id,due_date,created_at,currency,grand_total,total_inr,status').eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).eq('is_test', false)
      .not('status', 'in', '("Cancelled","Void","Paid")').lt('due_date', kpi.todayIst()).limit(5000)
      .then(({ data: rows }) => { if (live) setOverdue(kpi.overdueInvoices((rows ?? []) as InvRow[])) })
    if (role === 'admin' || role === 'finance') {
      void supabase.from('invoices').select('*', { count: 'exact', head: true }).eq('made_in_erp', true).is('locked_at', null).is('deleted_at', null).eq('is_test', false)
        .then(({ count }) => { if (live) setDrafts(count ?? 0) })
    }
    if (role === 'admin') {
      void supabase.rpc('soa_agents_to_settle').then(({ data: r }) => { if (live) setSettle(((r as unknown[] | null) ?? []).length) })
    }
    return () => { live = false }
  }, [role])

  const today = kpi.todayIst()
  const ym = kpi.monthOf(today)
  const m = useMemo(() => {
    if (!data) return null
    return {
      thisB: kpi.homeBookingsIn(data.bookings, ym),
      exceptions: kpi.homeKpiRows('exceptions', data, today) ?? [],
      transit: kpi.homeInTransit(data), arriving: kpi.homeArriving(data.bookings, today),
      docs: kpi.homeDocsPending(data), free: kpi.homeFreeTimeEnding(data, today), stale: kpi.homeStale(data.bookings, today), open: kpi.homeOpen(data.bookings),
      months: Array.from({ length: 6 }, (_, i) => { const x = kpi.addMonths(ym, i - 5); return { label: monthLabel(x), value: kpi.homeBookingsIn(data.bookings, x).length } }),
    }
  }, [data, ym, today])

  // The cards, in screen order. `value: null` renders "—" with its note.
  const cards: HomeCard[] = useMemo(() => {
    const c = (id: string, label: string, roles: Role[], value: number | null | undefined, context: string, to: string): HomeCard => ({ id, label, roles, value: value ?? null, context, to })
    const od = overdue
    return [
      c('open', 'Open bookings', ['admin', 'ops', 'documentation', 'management'], m?.open.length, `${m?.thisB.length ?? 0} made this month`, '/freight'),
      c('transit', 'In transit', ['admin', 'ops', 'documentation'], m?.transit.length, 'Sailed and not yet arrived', '/freight?kpi=in_transit'),
      c('arriving', 'Arriving this week', ['admin', 'ops', 'documentation'], m?.arriving.length, 'Port ETA within 7 days', '/freight?kpi=arriving'),
      c('free', 'Free days ending', ['admin', 'ops', 'documentation'], m?.free.length, 'Within 3 days', '/freight?kpi=free_time'),
      c('overdue', 'Overdue invoices', ['admin', 'finance'], od?.length, od ? `${money(kpi.overdueSum(od, 'INR'), 'INR')} · ${money(kpi.overdueSum(od, 'USD'), 'USD')}` : '', '/reports?tab=overdue'),
      c('unbilled', 'Unbilled shipments', ['admin', 'finance'], null, 'Not counted yet: no source for it', '/accounts'),
      c('detention', 'Detention not billed', ['admin', 'finance'], null, 'Not counted yet: no source for it', '/accounts'),
      c('soa', 'SOA status by customer', ['admin', 'finance'], null, 'Not counted yet: no source for it', '/soa'),
      c('settle', 'Agents to settle', ['admin'], settle, settle === 0 ? 'Nothing to settle' : 'SOA months open', '/soa'),
      c('approvals', 'Approvals waiting', ['admin', 'documentation', 'management'], approvals, 'Waiting for a decision', '/approvals'),
      c('docs', 'Documents pending', ['admin', 'documentation', 'ops'], m?.docs.length, 'Booking has a missing document', '/freight?kpi=docs_pending'),
      c('exceptions', 'Open exceptions', ['admin', 'ops', 'documentation'], m?.exceptions.length, 'Rolled, delayed, hold, damage', '/freight?kpi=exceptions'),
      c('stale', 'Not updated in 7 days', ['ops', 'documentation'], m?.stale.length, 'Lifecycle has not moved', '/freight?kpi=stale'),
      c('drafts', 'Draft invoices', ['admin', 'finance'], drafts, 'Made in the ERP, not yet issued', '/accounts'),
      c('mnr', 'Repair work', ['mnr'], null, 'Not counted yet: no source for it', '/mnr'),
    ]
  }, [m, overdue, settle, approvals, drafts])

  const shown = useMemo(() => {
    const seen = new Set<string>()
    return cards.filter((x) => (x.roles.includes(role) || role === 'admin') && !seen.has(x.id) && seen.add(x.id))
  }, [cards, role])

  const attention = useMemo(() => {
    if (!m) return []
    const rows: { key: string; title: string; line: string; tone: 'wa' | 'er' | 'in'; pill: string; to: string }[] = []
    const same = m.open.filter((b) => b.pol && b.pol === b.pod)
    if (same.length) rows.push({ key: 'same', title: 'Port of loading equals port of discharge', line: `${same.length} open booking${same.length === 1 ? '' : 's'} to check`, tone: 'er', pill: 'Fix', to: '/freight' })
    if (m.docs.length) rows.push({ key: 'docs', title: 'Documents missing', line: `${m.docs.length} booking${m.docs.length === 1 ? '' : 's'} waiting on a document`, tone: 'wa', pill: 'Open', to: '/freight?kpi=docs_pending' })
    if (m.exceptions.length) rows.push({ key: 'ex', title: 'Open exceptions', line: `${m.exceptions.length} booking${m.exceptions.length === 1 ? '' : 's'} rolled, delayed or on hold`, tone: 'er', pill: 'Review', to: '/freight?kpi=exceptions' })
    if (m.free.length) rows.push({ key: 'free', title: 'Free days ending', line: `${m.free.length} booking${m.free.length === 1 ? '' : 's'} within 3 days`, tone: 'wa', pill: 'Soon', to: '/freight?kpi=free_time' })
    if (overdue && overdue.length) rows.push({ key: 'od', title: 'Overdue invoices', line: `${overdue.length} unpaid past the due date`, tone: 'er', pill: 'Chase', to: '/reports?tab=overdue' })
    return rows
  }, [m, approvals, overdue])

  const first = (user?.name ?? '').split(' ')[0]
  const canCreate = ['admin', 'ops', 'documentation'].includes(String(role))
  const exportRows = shown.map((x) => ({ Card: x.label, Count: x.value ?? '', Note: x.context }))
  const loading = !m || overdue === null

  return (
    <div>
      <PageHeader
        title={`${greeting()}${first ? `, ${first}` : ''}`}
        subtitle={`${new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date())} · ${company?.name ?? 'RKS Global Logistics'}`}
        actions={<>
          <CsvButton filename="home-summary" rows={exportRows} label="Export" />
          {canCreate && <Button size="sm" onClick={() => nav('/freight?new=1')}><Plus size={14} /> New booking</Button>}
        </>}
      />

      {role === 'admin' && <GoLiveBanner />}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loading
          ? Array.from({ length: 4 }, (_, i) => <Card key={i} className="px-5 py-[18px]"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-8 w-16" /><Skeleton className="mt-3 h-3 w-32" /></Card>)
          : shown.map((x) => x.value === null ? (
            <Card key={x.id} className="px-5 py-[18px]">
              <div className="text-xs font-medium text-mut">{x.label}</div>
              <div className="my-1.5 text-[28px] font-bold leading-tight text-faint">—</div>
              <div className="text-xs text-mut">{x.context}</div>
            </Card>
          ) : (
            <NumberCard key={x.id} label={x.label} value={x.value} context={x.context} onClick={() => nav(x.to)} />
          ))}
        <MyWorkCard />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card className="p-0">
          <div className="border-b border-line px-5 py-3.5 text-sm font-semibold text-ink">Needs your attention</div>
          {!m ? <div className="space-y-3 p-5"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
            : attention.length === 0 ? <p className="px-5 py-10 text-center text-sm text-mut">Nothing needs you right now.</p>
            : <ul>
              {attention.map((a, i) => (
                <li key={a.key} className="row-in" style={{ animationDelay: `${i * 50}ms` }}>
                  <button onClick={() => nav(a.to)} className="flex w-full items-center gap-3 border-b border-line px-5 py-3 text-left last:border-b-0 hover:bg-hov">
                    <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-semibold text-ink">{a.title}</span><span className="block truncate text-xs text-mut">{a.line}</span></span>
                    <Pill tone={a.tone}>{a.pill}</Pill>
                  </button>
                </li>
              ))}
            </ul>}
        </Card>
        <Card className="p-0">
          <div className="border-b border-line px-5 py-3.5 text-sm font-semibold text-ink">Bookings, last 6 months</div>
          {!m ? <div className="p-5"><Skeleton className="h-32 w-full" /></div>
            : m.months.every((x) => x.value === 0) ? <p className="px-5 py-10 text-center text-sm text-mut">No bookings yet.</p>
            : <BarChart data={m.months} highlight={m.months.length - 1} />}
        </Card>
      </div>
    </div>
  )
}
