import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { NAV_ITEMS } from '../layout/nav'
import { effectiveAccess } from '../../lib/rbac'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { loadHomeData } from '../../lib/rksHome'
import { MyWorkCard } from '../work/WorkUi'
import { RoleDashboard } from './RoleDashboard'
import { useTabAccess } from '../../lib/tabAccess'
import * as kpi from '../../lib/kpi'
import type { Role } from '../../lib/types'

/**
 * RKS Home (Phase 8). Counts only: no amount, rate, margin or balance appears here, for any role. Every number is defined in
 * src/lib/kpi.ts and returns the rows it counts; clicking it opens the Bookings list filtered by the same definition.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`
const mondayOf = (day: string) => { const d = new Date(day + 'T00:00:00Z'); const w = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - w); return d.toISOString().slice(0, 10) }

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export function RksHome() {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const role = (viewAs ?? user?.role ?? 'ops') as Role
  const overrides = viewAs ? undefined : user?.overrides
  const [data, setData] = useState<kpi.HomeData | null>(null)
  const [approvals, setApprovals] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<number | null>(null)
  const [quotesExpiring, setQuotesExpiring] = useState<number | null>(null)
  const [overdueCount, setOverdueCount] = useState<number | null>(null)
  const [range, setRange] = useState<Record<string, 'month' | 'long'>>({ weeks: 'long', containers: 'long', lanes: 'month', lines: 'month' })

  useEffect(() => {
    let live = true
    void loadHomeData().then((d) => { if (live) setData(d) })
    void supabase.from('approvals').select('*', { count: 'exact', head: true }).eq('status', 'Pending').then(({ count }) => { if (live) setApprovals(count ?? 0) })
    if (role === 'admin' || role === 'finance') {
      void supabase.from('invoices').select('*', { count: 'exact', head: true }).eq('made_in_erp', true).is('locked_at', null).is('deleted_at', null).eq('is_test', false)
        .then(({ count }) => { if (live) setDrafts(count ?? 0) })
    }
    const t = kpi.todayIst()
    void supabase.from('quotations').select('*', { count: 'exact', head: true }).eq('status', 'Sent').gte('valid_until', t).lte('valid_until', kpi.addDaysIso(t, 3))
      .then(({ count }) => { if (live) setQuotesExpiring(count ?? 0) })
    void supabase.from('invoices').select('*', { count: 'exact', head: true }).eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).eq('is_test', false).not('status', 'in', '("Cancelled","Void","Paid")').lt('due_date', t)
      .then(({ count }) => { if (live) setOverdueCount(count ?? 0) })
    return () => { live = false }
  }, [role])

  const today = kpi.todayIst()
  const ym = kpi.monthOf(today)
  const prev = kpi.addMonths(ym, -1)
  const m = useMemo(() => {
    if (!data) return null
    const thisB = kpi.homeBookingsIn(data.bookings, ym), lastB = kpi.homeBookingsIn(data.bookings, prev)
    const thisC = kpi.homeContainersIn(data, ym), lastC = kpi.homeContainersIn(data, prev)
    return {
      thisB, lastB, thisC, lastC,
      imp: thisB.filter((b) => b.type === 'Import').length, exp: thisB.filter((b) => b.type === 'Export').length,
      exceptions: kpi.homeKpiRows('exceptions', data, today) ?? [],
      transit: kpi.homeInTransit(data), arriving: kpi.homeArriving(data.bookings, today), arrivingPrev: kpi.homeArriving(data.bookings, today, -7),
      docs: kpi.homeDocsPending(data), free: kpi.homeFreeTimeEnding(data, today), stale: kpi.homeStale(data.bookings, today), open: kpi.homeOpen(data.bookings),
    }
  }, [data, ym, prev, today])

  // G11: the Admin-only tile (the server refuses the count to everyone else)
  const [settle, setSettle] = useState<{ n: number; worst: number } | null>(null)
  useEffect(() => {
    if (String(role) !== 'admin') return
    void supabase.rpc('soa_agents_to_settle').then(({ data }) => { const r = (data as { days_since: number }[] | null) ?? []; setSettle({ n: r.length, worst: Math.max(0, ...r.map((x) => x.days_since)) }) })
  }, [role])
  const hasTab = useTabAccess()
  const tiles = NAV_ITEMS.filter((i) => (!i.only || i.only === 'rks') && i.path !== '/home' && i.path !== '/customers' && effectiveAccess(role, overrides, i.module) !== 'none' && hasTab(i.module))
  const countLine = (path: string): string | null => {
    if (path === '/freight') return m ? `${m.open.length} open` : null
    if (path === '/tracker') return m ? `${m.arriving.length} arriving this week` : null
    if (path === '/accounts') return drafts === null ? null : `${drafts} draft${drafts === 1 ? '' : 's'}`
    if (path === '/approvals') return approvals === null ? null : `${approvals} waiting`
    return null
  }

  // charts
  const weeks = useMemo(() => {
    if (!data) return []
    const start = kpi.addDaysIso(mondayOf(today), -77)
    const out = Array.from({ length: 12 }, (_, i) => { const s = kpi.addDaysIso(start, i * 7); return { label: s.slice(8, 10) + ' ' + MONTHS[Number(s.slice(5, 7)) - 1], start: s, imp: 0, exp: 0 } })
    for (const b of data.bookings) {
      const w = mondayOf(kpi.istDay(b.created)); const row = out.find((o) => o.start === w)
      if (row) { if (b.type === 'Import') row.imp++; else if (b.type === 'Export') row.exp++ }
    }
    return range.weeks === 'month' ? out.filter((o) => kpi.monthOf(kpi.addDaysIso(o.start, 6)) === ym || kpi.monthOf(o.start) === ym) : out
  }, [data, today, range.weeks, ym])
  const cMonths = useMemo(() => {
    if (!data) return []
    const list = Array.from({ length: 6 }, (_, i) => kpi.addMonths(ym, i - 5)).filter((x) => range.containers === 'long' || x === ym)
    return list.map((x) => ({ label: monthLabel(x), n: kpi.homeContainersIn(data, x).length }))
  }, [data, ym, range.containers])
  const inScope = (b: kpi.HomeBooking, r: 'month' | 'long') => (r === 'month' ? kpi.monthOf(kpi.istDay(b.created)) === ym : kpi.istDay(b.created) >= kpi.addDaysIso(today, -92))
  const lanes = useMemo(() => {
    if (!data) return []
    const t = new Map<string, number>()
    for (const b of data.bookings.filter((x) => inScope(x, range.lanes))) t.set(kpi.homeLane(b), (t.get(kpi.homeLane(b)) ?? 0) + 1)
    return [...t.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, range.lanes])
  const lines = useMemo(() => {
    if (!data) return []
    const t = new Map<string, number>()
    for (const b of data.bookings.filter((x) => inScope(x, range.lines) && x.line)) t.set(b.line, (t.get(b.line) ?? 0) + b.containers)
    return [...t.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, range.lines])

  const first = (user?.name ?? '').split(' ')[0]
  const arrow = (now: number, was: number, label = 'vs last month') => (
    <span className={`text-[11px] font-semibold ${now > was ? 'text-primary' : now < was ? 'text-accent-orange' : 'text-muted'}`}>{now > was ? '▲' : now < was ? '▼' : '='} {Math.abs(now - was)} {label} ({was})</span>
  )
  const loading = !m

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{greeting()}{first ? `, ${first}` : ''}</h1>
        <p className="mt-1 text-sm text-muted">{company?.name ?? 'RKS Global Logistics'} · {fmtDate(new Date())}</p>
      </div>

      <section>
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Your modules</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {tiles.map((t) => {
            const Icon = t.icon
            const line = countLine(t.path)
            return (
              <Link key={t.path} to={t.path}>
                <Card className="h-full p-4 transition hover:border-primary">
                  <Icon size={18} className="text-primary" />
                  <p className="mt-2 text-sm font-semibold text-heading">{t.labelFor?.rks ?? t.label}</p>
                  <p className="mt-0.5 min-h-[1rem] text-xs text-muted">{line ?? ' '}</p>
                </Card>
              </Link>
            )
          })}
          {String(role) === 'admin' && settle && (
            <Link to="/soa"><Card className="h-full p-4 transition hover:border-primary">
              <p className="text-sm font-semibold text-heading">Agents to settle</p>
              <p className="mt-1 text-2xl font-bold" style={{ color: settle.n === 0 ? undefined : settle.worst >= 30 ? '#DC2626' : settle.worst >= 10 ? '#B7791F' : undefined }}>{settle.n}</p>
              <p className="mt-0.5 text-xs text-muted">{settle.n === 0 ? 'Nothing to settle' : 'SOA months open'}</p>
            </Card></Link>)}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">This month at a glance</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-5">
            <Link to="/freight?kpi=month_bookings" className="block"><p className="text-xs uppercase tracking-wide text-muted">Bookings this month</p>
              <p className="mt-2 text-3xl font-bold text-heading">{loading ? '…' : m.thisB.length}</p></Link>
            {m && (m.thisB.length === 0 ? <p className="mt-1 text-xs text-muted">No bookings yet this month</p> : (
              <p className="mt-1 text-xs text-body"><Link className="hover:underline" to="/freight?kpi=month_import">Import {m.imp}</Link> · <Link className="hover:underline" to="/freight?kpi=month_export">Export {m.exp}</Link></p>))}
            {m && <p className="mt-1">{arrow(m.thisB.length, m.lastB.length)}</p>}
          </Card>
          <Card className="p-5">
            <Link to="/freight?kpi=month_bookings" className="block"><p className="text-xs uppercase tracking-wide text-muted">Containers this month</p>
              <p className="mt-2 text-3xl font-bold text-heading">{loading ? '…' : m.thisC.length}</p></Link>
            {m && m.thisC.length === 0 && <p className="mt-1 text-xs text-muted">No containers yet this month</p>}
            {m && <p className="mt-1">{arrow(m.thisC.length, m.lastC.length)}</p>}
          </Card>
          <Link to="/freight?kpi=in_transit"><Card className="h-full p-5 transition hover:border-primary">
            <p className="text-xs uppercase tracking-wide text-muted">In transit</p>
            <p className="mt-2 text-3xl font-bold text-heading">{loading ? '…' : m.transit.length}</p>
            <p className="mt-1 text-xs text-muted">Sailed and not yet arrived</p>
          </Card></Link>
          <Link to="/freight?kpi=arriving"><Card className="h-full p-5 transition hover:border-primary">
            <p className="text-xs uppercase tracking-wide text-muted">Arriving this week</p>
            <p className="mt-2 text-3xl font-bold text-heading">{loading ? '…' : m.arriving.length}</p>
            {m && <p className="mt-1">{arrow(m.arriving.length, m.arrivingPrev.length, 'vs the 7 days before')}</p>}
          </Card></Link>
        </div>
      </section>

      {user && <RoleDashboard role={String(viewAs ?? user.role)} userId={user.id} />}

      <section>
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Work to do</h2>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <MyWorkCard />
          {([
            ['Open exceptions', m?.exceptions.length, '/freight?kpi=exceptions'],
            ['Documents pending', m?.docs.length, '/freight?kpi=docs_pending'],
            ['Free time ending in 3 days', m?.free.length, '/freight?kpi=free_time'],
            ['Lifecycle not updated in 7 days', m?.stale.length, '/freight?kpi=stale'],
            ['Approvals waiting', approvals, '/approvals'],
            ['Quotes expiring in 3 days', quotesExpiring, '/freight/quotations'],
            ['Overdue invoices', overdueCount, '/reports?tab=overdue'],
          ] as const).map(([label, n, to]) => (
            <Link key={label} to={to}>
              <Card className="h-full p-4 transition hover:border-primary">
                <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
                <p className={`mt-2 text-2xl font-bold ${(n ?? 0) > 0 ? 'text-accent-orange' : 'text-heading'}`}>{n === undefined || n === null ? '…' : n}</p>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Bookings per week" sub="Import and Export" range={range.weeks} onRange={(r) => setRange({ ...range, weeks: r })} longLabel="Last 12 weeks" empty={weeks.every((w) => w.imp + w.exp === 0) ? 'No bookings yet' : ''}>
          <Stacked rows={weeks.map((w) => ({ label: w.label, a: w.imp, b: w.exp }))} aName="Import" bName="Export" />
        </ChartCard>
        <ChartCard title="Containers per month" sub="Containers booked" range={range.containers} onRange={(r) => setRange({ ...range, containers: r })} longLabel="Last 6 months" empty={cMonths.every((c) => c.n === 0) ? 'No containers yet' : ''}>
          <Bars rows={cMonths.map((c) => [c.label, c.n] as [string, number])} />
        </ChartCard>
        <ChartCard title="Top lanes" sub="POL → POD, bookings" range={range.lanes} onRange={(r) => setRange({ ...range, lanes: r })} longLabel="Last 3 months" empty={lanes.length === 0 ? 'No bookings yet this month' : ''}>
          <Bars rows={lanes} />
        </ChartCard>
        <ChartCard title="Top shipping lines" sub="by containers" range={range.lines} onRange={(r) => setRange({ ...range, lines: r })} longLabel="Last 3 months" empty={lines.length === 0 ? 'No bookings yet this month' : ''}>
          <Bars rows={lines} />
        </ChartCard>
      </section>
    </div>
  )
}

function ChartCard({ title, sub, range, onRange, longLabel, empty, children }: { title: string; sub: string; range: 'month' | 'long'; onRange: (r: 'month' | 'long') => void; longLabel: string; empty: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div><p className="text-sm font-semibold text-heading">{title}</p><p className="text-[11px] text-muted">{sub}</p></div>
        <div className="flex rounded-full bg-surface-2 p-0.5 text-[11px] font-semibold">
          {(['month', 'long'] as const).map((r) => (
            <button key={r} onClick={() => onRange(r)} className={`rounded-full px-2.5 py-1 ${range === r ? 'bg-heading text-white' : 'text-body'}`}>{r === 'month' ? 'This month' : longLabel}</button>
          ))}
        </div>
      </div>
      {empty ? <p className="py-10 text-center text-sm text-muted">{empty}</p> : children}
    </Card>
  )
}

function Stacked({ rows, aName, bName }: { rows: { label: string; a: number; b: number }[]; aName: string; bName: string }) {
  const max = Math.max(1, ...rows.map((r) => r.a + r.b))
  return (
    <div>
      <div className="flex h-40 items-end gap-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-1 flex-col items-center justify-end" title={`${r.label}: ${aName} ${r.a}, ${bName} ${r.b}`}>
            <span className="mb-0.5 text-[10px] font-semibold text-muted">{r.a + r.b || ''}</span>
            <div className="flex w-full max-w-[28px] flex-col justify-end overflow-hidden rounded-t" style={{ height: `${((r.a + r.b) / max) * 100}%` }}>
              <div style={{ height: `${r.a + r.b ? (r.b / (r.a + r.b)) * 100 : 0}%`, background: '#3B82F6' }} />
              <div style={{ height: `${r.a + r.b ? (r.a / (r.a + r.b)) * 100 : 0}%`, background: '#10B981' }} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1.5">{rows.map((r) => <span key={r.label} className="flex-1 truncate text-center text-[9px] text-muted">{r.label}</span>)}</div>
      <p className="mt-2 flex gap-3 text-[11px] text-muted"><span><i className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: '#10B981' }} />{aName}</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: '#3B82F6' }} />{bName}</span></p>
    </div>
  )
}

function Bars({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <ul className="space-y-2.5">
      {rows.map(([label, n]) => (
        <li key={label}>
          <div className="flex justify-between text-xs"><span className="truncate pr-2 text-heading">{label}</span><span className="font-semibold text-body">{n}</span></div>
          <div className="mt-0.5 h-2 rounded-full bg-surface-2"><div className="h-2 rounded-full" style={{ width: `${(n / max) * 100}%`, background: '#10B981' }} /></div>
        </li>
      ))}
    </ul>
  )
}
