import { useEffect, useMemo, useState } from 'react'
import { useAccess } from '../../lib/access'
import { useNavigate } from 'react-router-dom'
import { Card } from '../ui/Card'
import { Pill } from '../ui/Pill'
import { Skeleton } from '../ui/Skeleton'
import { PageHeader } from '../ui/PageHeader'
import { NumberCard } from '../ui/NumberCard'
import { BarChart } from '../ui/BarChart'
import { CsvButton } from '../ui/CsvButton'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { loadHomeData } from '../../lib/rksHome'
import { MyWorkCard } from '../work/WorkUi'
import { DailyRateCard } from './DailyRateCard'
import { ZohoCheckCard } from './ZohoCheckCard'
import { AdminTwoStepGate } from '../auth/MfaGate'
import { BackupReminderCard } from './BackupReminderCard'
import { ArrivalNoticesCard } from './ArrivalNoticesCard'
import { MonthEndCard } from './MonthEndCard'
import { TodayList } from './TodayList'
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

export function RksHome() {
  const user = useCurrentUser()
  const nav = useNavigate()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const role = (viewAs ?? user?.role ?? 'ops') as Role
  const access = useAccess()
  const [data, setData] = useState<kpi.HomeData | null>(null)
  const [approvals, setApprovals] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<number | null>(null)
  const [overdue, setOverdue] = useState<InvRow[] | null>(null)

  useEffect(() => {
    let live = true
    void loadHomeData().then((d) => { if (live) setData(d) })
    void supabase.from('approvals').select('*', { count: 'exact', head: true }).eq('status', 'Pending').then(({ count }) => { if (live) setApprovals(count ?? 0) })
    void supabase.from('invoices').select('id,due_date,created_at,currency,grand_total,total_inr,status').eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).eq('is_test', false)
      .not('status', 'in', '("Cancelled","Void","Paid")').lt('due_date', kpi.todayIst()).limit(5000)
      .then(({ data: rows }) => { if (live) setOverdue(kpi.overdueInvoices((rows ?? []) as InvRow[])) })
    if (access.can('acc.invoices.view')) {
      void supabase.from('invoices').select('*', { count: 'exact', head: true }).eq('made_in_erp', true).is('locked_at', null).is('deleted_at', null).eq('is_test', false)
        .then(({ count }) => { if (live) setDrafts(count ?? 0) })
    }
    return () => { live = false }
  }, [role])

  // B1 and the chart read the database functions, the same source as Reports
  const [transitIds, setTransitIds] = useState<Set<string> | null>(null)
  const [monthly, setMonthly] = useState<Map<string, number> | null>(null)
  useEffect(() => {
    void Promise.resolve(supabase.rpc('rks_in_transit')).then(({ data: d }) => setTransitIds(new Set(((d as { ff_id: string }[]) ?? []).map((r) => r.ff_id))))
    void Promise.resolve(supabase.rpc('rks_bookings_by_month', { p_months: 6 })).then(({ data: d }) => setMonthly(new Map(((d as { month: string; bookings: number }[]) ?? []).map((r) => [String(r.month).slice(0, 7), r.bookings]))))
  }, [])
  const today = kpi.todayIst()
  const ym = kpi.monthOf(today)
  const m = useMemo(() => {
    if (!data) return null
    return {
      thisB: kpi.homeBookingsIn(data.bookings, ym),
      exceptions: kpi.homeKpiRows('exceptions', data, today) ?? [],
      transit: transitIds ? data.bookings.filter((b) => transitIds.has(b.id)) : kpi.homeInTransit(data), arriving: kpi.homeArriving(data.bookings, today),
      docs: kpi.homeDocsPending(data), free: kpi.homeFreeTimeEnding(data, today), stale: kpi.homeStale(data.bookings, today), open: kpi.homeOpen(data.bookings),
      teu: kpi.homeTeu(data, ym),
      months: Array.from({ length: 6 }, (_, i) => { const x = kpi.addMonths(ym, i - 5); return { label: monthLabel(x), value: monthly ? (monthly.get(x) ?? 0) : kpi.homeBookingsIn(data.bookings, x).length } }),
    }
  }, [data, ym, today, transitIds, monthly])

  // The cards, in screen order. `value: null` renders "—" with its note.
  const cards: HomeCard[] = useMemo(() => {
    const c = (id: string, label: string, roles: Role[], value: number | null | undefined, context: string, to: string): HomeCard => ({ id, label, roles, value: value ?? null, context, to })
    const od = overdue
    return [
      c('open', 'Open bookings', ['admin', 'ops', 'documentation', 'management'], m?.open.length, `${m?.thisB.length ?? 0} made this month`, '/freight'),
      c('transit', 'In transit', ['admin', 'ops', 'documentation'], m?.transit.length, 'On board ticked, not yet discharged', '/freight?kpi=in_transit'),
      c('arriving', 'Arriving this week', ['admin', 'ops', 'documentation'], m?.arriving.length, 'Port ETA within 7 days', '/freight?kpi=arriving'),
      c('free', 'Free days ending', ['admin', 'ops', 'documentation'], m?.free.length, 'Within 3 days', '/detention?max=3'),
      c('overdue', 'Overdue invoices', ['admin', 'finance'], od?.length, od ? `${money(kpi.overdueSum(od, 'INR'), 'INR')} · ${money(kpi.overdueSum(od, 'USD'), 'USD')}` : '', '/reports?tab=overdue'),
      c('approvals', 'Approvals waiting', ['admin'], approvals, 'Waiting for a decision', '/approvals'),
      c('docs', 'Documents pending', ['admin', 'documentation', 'ops'], m?.docs.length, 'Booking has a missing document', '/freight?kpi=docs_pending'),
      c('exceptions', 'Open exceptions', ['admin', 'ops', 'documentation'], m?.exceptions.length, 'Rolled, delayed, hold, damage', '/freight?kpi=exceptions'),
      c('stale', 'Not updated in 7 days', ['admin', 'ops', 'documentation'], m?.stale.length, 'Lifecycle has not moved', '/freight?kpi=stale'),
      c('drafts', 'Draft invoices', ['admin', 'finance'], drafts, 'Made in the ERP, not yet issued', '/accounts'),
    ]
  }, [m, overdue, approvals, drafts])

  const shown = useMemo(() => {
    const seen = new Set<string>()
    // KP7 step 2: a card shows when the person's ticks open what it counts (bookings, invoices, approvals); Admin sees all
    const ff = access.any((k) => k === 'bookings.list.view' || k === 'kbookings.ff_list.view' || k === 'rb.shipment.view')
    const inv = access.can('acc.invoices.view')
    const may = (id: string) => role === 'admin' || (id === 'overdue' || id === 'drafts' ? inv : id === 'approvals' ? access.can('appr.page.view') : ff)
    return cards.filter((x) => may(x.id) && !seen.has(x.id) && seen.add(x.id))
  }, [cards, role, access])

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

  const [warnCount, setWarnCount] = useState<number | null>(null)
  useEffect(() => { void Promise.resolve(supabase.rpc('rks_warnings')).then(({ data }) => setWarnCount(Array.isArray(data) ? data.length : 0), () => setWarnCount(0)) }, [])
  const renderCard = (x: HomeCard) => x.value === null ? (
    <Card key={x.id} className="px-5 py-[18px]">
      <div className="text-xs font-medium text-mut">{x.label}</div>
      <div className="my-1.5 text-[28px] font-bold leading-tight text-faint">—</div>
      <div className="text-xs text-mut">{x.context}</div>
    </Card>
  ) : (
    <NumberCard key={x.id} label={x.label} value={x.value} context={x.context} onClick={() => nav(x.to)} />
  )

  const first = (user?.name ?? '').split(' ')[0]
  const exportRows = shown.map((x) => ({ Card: x.label, Count: x.value ?? '', Note: x.context }))
  const loading = !m || overdue === null

  return (
    <div>
      <PageHeader
        title={`${greeting()}${first ? `, ${first}` : ''}`}
        subtitle={`${new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date())} · ${company?.name ?? 'RKS Global Logistics'}`}
        actions={<>
          <CsvButton filename="home-summary" rows={exportRows} label="Export" />
        </>}
      />


      <TodayList />
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Card key={i} className="px-5 py-[18px]"><Skeleton className="h-3 w-24" /><Skeleton className="mt-3 h-8 w-16" /><Skeleton className="mt-3 h-3 w-32" /></Card>)}</div>
      ) : (
        <>
          <Band title="Operations" empty={!cards.some((x) => OPS.includes(x.id) && shown.includes(x))}>
            {shown.filter((x) => OPS.includes(x.id)).map(renderCard)}
            {m && <TeuRing teu={m.teu} />}
            {access.can('mail.arrival.use') && <ArrivalNoticesCard />}
          </Band>
          <Band title="Money" empty={!shown.some((x) => MONEY.includes(x.id)) && !access.can('mail.digest.use')}>
            {/* W1: the money cards wait for an Admin's two-step code */}
            <AdminTwoStepGate variant="card" what="The money cards">
            {shown.filter((x) => MONEY.includes(x.id)).map(renderCard)}
            {access.can('mail.digest.use') && <MonthEndCard />}
            </AdminTwoStepGate>
          </Band>
          <Band title="Health" empty={false}>
            <NumberCard label="Warnings" value={warnCount ?? 0} context="Things to fix (A2)" onClick={() => document.querySelector<HTMLButtonElement>('button[aria-label^="Warnings"]')?.click()} />
            <DailyRateCard />
            <ZohoCheckCard />
            {role === 'admin' && <BackupReminderCard />}
            {shown.filter((x) => x.id === 'docs').map(renderCard)}
          </Band>
          <Band title="My work" empty={false}><MyWorkCard /></Band>
        </>
      )}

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

/** A6: a ring for this month's TEU (20' = 1, 40' = 2). No target: the ring splits the TEU between 20' and 40' containers. */
const OPS = ['open', 'transit', 'arriving', 'free', 'stale', 'exceptions']
const MONEY = ['overdue', 'approvals', 'drafts']
/** A18: a band of cards under a small heading. Cards with a zero count stay visible. */
function Band({ title, empty, children }: { title: string; empty: boolean; children: React.ReactNode }) {
  if (empty) return null
  return (
    <section className="mb-5">
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-mut">{title}</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </section>
  )
}

function TeuRing({ teu }: { teu: { teu: number; n20: number; n40: number } }) {
  const r = 30, c = 2 * Math.PI * r
  const share40 = teu.teu ? (teu.n40 * 2) / teu.teu : 0
  return (
    <Card className="flex items-center gap-4 px-5 py-[18px]">
      <svg width="76" height="76" viewBox="0 0 76 76" role="img" aria-label={`${teu.teu} TEU this month`}>
        <circle cx="38" cy="38" r={r} fill="none" stroke="var(--line)" strokeWidth="9" />
        {teu.teu > 0 && <circle cx="38" cy="38" r={r} fill="none" stroke="var(--acc)" strokeWidth="9" strokeDasharray={`${c * (1 - share40)} ${c}`} transform="rotate(-90 38 38)" />}
        {teu.teu > 0 && share40 > 0 && <circle cx="38" cy="38" r={r} fill="none" stroke="var(--wa)" strokeWidth="9" strokeDasharray={`${c * share40} ${c}`} strokeDashoffset={-c * (1 - share40)} transform="rotate(-90 38 38)" />}
        <text x="38" y="43" textAnchor="middle" className="fill-current text-[16px] font-bold text-ink">{teu.teu}</text>
      </svg>
      <div className="min-w-0 text-xs text-mut">
        <div className="text-xs font-medium">TEU this month</div>
        <div className="mt-1">{teu.n20} × 20' · {teu.n40} × 40'</div>
        <div>20' = 1 TEU, 40' = 2 TEU</div>
      </div>
    </Card>
  )
}
