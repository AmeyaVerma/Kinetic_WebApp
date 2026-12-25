import { useEffect, useMemo, useState } from 'react'
import { StatementsPanel } from './Statements'
import { Navigate, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { BRAND, useCompanyKind, useTicksOn } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { money } from '../../lib/invoiceCalc'
import { MONTH_NAMES, cardTotals, filterGivebacks, filterLines, givebacksByAgent, periodLabel, periodRange, profitByAgent, profitByMonth, profitByPol, reportRows, reportTotals, saveCsv, type PeriodKind, type ReportInput } from '../../lib/soa'
import { loadReportInput } from '../../lib/soaData'
import { EmptyState } from '../../components/ui/EmptyState'
import { AgentsToSettle, YearEndDialog } from './SoaExtras'
import { profitColor, profitTone } from '../../lib/profitTone'
import { useBackState } from '../../lib/backState'

const BLUE = 'var(--acc)'
const DONUT = [BLUE, '#2FA79B', '#F2A33A', '#B8C2D6']
const card = 'rounded-[18px] border border-line bg-surface'
const select = 'h-[46px] w-full rounded-[10px] border border-line bg-surface px-4 text-[15px] text-heading'

/**
 * Statement of Account, Screen 1 (Admin only): pick an agent, a month and a year and go to that agent's SOA, or read the SOA
 * reports below. Figures come from the SOA lines of the months that have been opened; the filters narrow every card and chart.
 */
export function SoaPage({ embedded }: { embedded?: boolean } = {}) {
  const kind = useCompanyKind()
  const ticks = useTicksOn() // KP5: Kinetic opens the SOA by its tick like RKS
  // K11: Kinetic runs the same SOA but with no give-backs (Siddharth, WA C9): the cards, chart and table columns are left out.
  const gbOn = kind === 'rks'
  const access = useAccess()
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const navigate = useNavigate()
  const thisYear = String(new Date().getFullYear())
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([])
  const [agentId, setAgentId] = useState('')
  const [month, setMonth] = useBackState('soa.month', '')
  const [year, setYear] = useBackState('soa.year', thisYear)
  const [period, setPeriod] = useBackState<PeriodKind>('soa.period', 'year')
  const [inp, setInp] = useState<ReportInput | null>(null)
  const [detail, setDetail] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [yearEnd, setYearEnd] = useState(false)

  useEffect(() => { void supabase.from('agents').select('id, name').eq('is_test', false).order('name').limit(2000).then(({ data }) => setAgents((data as { id: string; name: string }[]) ?? [])) }, [])
  const range = useMemo(() => periodRange(period, year, month), [period, year, month])
  useEffect(() => { setInp(null); void loadReportInput(`${Number(year) - 1}-01`, `${Number(year) + 1}-12`).then(setInp) }, [year])

  const f = { agentId: agentId || undefined, month: month || undefined, year, from: range.from, to: range.to }
  const rows = useMemo(() => (inp ? reportRows(inp, f) : []), [inp, agentId, range]) // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (inp ? filterLines(inp, f) : []), [inp, agentId, range]) // eslint-disable-line react-hooks/exhaustive-deps
  const gbs = useMemo(() => (inp ? filterGivebacks(inp, f) : []), [inp, agentId, range]) // eslint-disable-line react-hooks/exhaustive-deps
  const tot = useMemo(() => cardTotals(lines, rows, gbs), [lines, rows, gbs])
  const gbByAgent = useMemo(() => (inp ? givebacksByAgent(inp, gbs) : []), [inp, gbs])
  const rowTot = useMemo(() => reportTotals(rows), [rows])
  const byAgent = useMemo(() => profitByAgent(rows), [rows])
  const byMonth = useMemo(() => (inp ? profitByMonth(inp, { agentId: agentId || undefined, year }) : []), [inp, agentId, year])
  const byPol = useMemo(() => profitByPol(rows), [rows])
  const dots = rows.filter((r) => r.perContainer !== null)

  if (ticks ? (access.loaded && !access.can('soa.page.view')) : role !== 'admin') return <Navigate to="/home" replace />

  const go = async () => {
    setErr('')
    if (!agentId || !month) { setErr('Choose an agent and a month.'); return }
    setBusy(true)
    const ym = `${year}-${month}`
    const { data: exists } = await supabase.rpc('soa_exists', { p_agent: agentId, p_month: `${ym}-01` })
    if (!exists && !window.confirm(`Create SOA for ${agents.find((a) => a.id === agentId)?.name ?? 'this agent'}, ${MONTH_NAMES[Number(month) - 1]} ${year}?`)) { setBusy(false); return }
    const { error } = await supabase.rpc('soa_open', { p_agent: agentId, p_month: `${ym}-01` })
    setBusy(false)
    if (error) { setErr(error.message); return }
    navigate(`/soa/${agentId}/${ym}`)
  }
  const exportXlsx = () => saveCsv(`soa-report-${year}`, [
    ['Shipment', 'Agent', 'POL', 'Containers', 'Collections (USD)', 'Expenses (USD)', ...(gbOn ? ['Give-back (USD)'] : []), 'Profit (USD)', 'Profit per container'],
    ...rows.map((r) => [r.ref, r.agent, r.pol, r.containers, r.collections, r.expenses, ...(gbOn ? [r.giveback] : []), r.profit, r.perContainer]),
  ])
  const periodText = periodLabel(period, range)
  const maxAgent = Math.max(1, ...byAgent.map((a) => Math.abs(a[1])))
  const maxMonth = Math.max(1, ...byMonth.map((m) => Math.abs(m[1])))
  const avg = tot.avgPerContainer
  const dotMax = Math.max(1, ...dots.map((d) => Math.abs(d.perContainer ?? 0)), Math.abs(avg ?? 0))
  const empty = !!inp && lines.length === 0

  return (
    <div className="-m-1 space-y-6 rounded-[18px] bg-surface-2 p-6 text-heading">
      {!embedded && (
        <div>
          <h1 className="text-2xl font-bold text-heading">Statement of Account</h1>
          <p className="mt-1 text-[17px] text-muted">Admin only · {company?.name ?? BRAND[kind].short}</p>
        </div>
      )}

      <StatementsPanel />

      <div className={`${card} p-6`}>
        <div className="flex flex-wrap items-end gap-5">
          <label className="min-w-[14rem] flex-1 text-[13px] text-muted">Agent
            <select className={`${select} mt-1.5`} value={agentId} onChange={(e) => setAgentId(e.target.value)}><option value="">Select agent</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label className="min-w-[12rem] flex-1 text-[13px] text-muted">Month
            <select className={`${select} mt-1.5`} value={month} onChange={(e) => setMonth(e.target.value)}><option value="">Select month</option>{MONTH_NAMES.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}</select></label>
          <label className="min-w-[10rem] flex-1 text-[13px] text-muted">Year
            <select className={`${select} mt-1.5`} value={year} onChange={(e) => setYear(e.target.value)}>{[-2, -1, 0, 1].map((d) => String(Number(thisYear) + d)).map((y) => <option key={y}>{y}</option>)}</select></label>
          <button disabled={busy} onClick={() => void go()} className="h-[46px] rounded-[10px] bg-acc px-12 text-[15px] font-bold text-white disabled:opacity-60">{busy ? 'Opening…' : 'Go'}</button>
        </div>
        {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
      </div>

      <AgentsToSettle />

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[24px] font-bold text-heading">SOA reports <button className="ml-3 align-middle text-sm font-medium text-acc hover:underline" onClick={() => setYearEnd(true)}>Year-end statement</button></h2>
        <p className="flex flex-wrap items-center gap-2 text-[15px] text-muted">Period: <select className="h-9 rounded-[8px] border border-line bg-surface px-2 text-sm text-heading" value={period} onChange={(e) => setPeriod(e.target.value as PeriodKind)}><option value="month">Month</option><option value="quarter">Quarter</option><option value="fy">Financial year (Apr to Mar)</option><option value="year">Calendar year</option></select> {periodText} · <button className="font-medium text-acc hover:underline" onClick={exportXlsx}>Export to Excel</button></p>
      </div>

      {empty && <p className={`${card} px-6 py-8 text-center text-sm text-muted`}>No SOA lines for this selection yet. Open an agent's month with Go and its lines appear here.</p>}

      <div className={`grid grid-cols-1 gap-5 sm:grid-cols-2 ${gbOn ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        {([['Collections (USD)', money(tot.collections).replace(/\.00$/, ''), ''], ['Expenses (USD)', money(tot.expenses).replace(/\.00$/, ''), ''], ...(gbOn ? [['Give-backs this period (USD)', money(tot.giveback).replace(/\.00$/, ''), '']] : []), ['Profit (USD)', money(tot.profit).replace(/\.00$/, ''), profitTone(tot.profit)], ['Average profit per container', avg === null ? '—' : `$${avg.toFixed(1)}`, profitTone(avg)]] as const).map(([l, v, tone]) => (
          <button key={l} onClick={() => setDetail(true)} className={`${card} p-6 text-left`}><p className="text-[14px] text-muted">{l}</p><p className={`mt-3 text-[40px] font-bold leading-none ${tone || 'text-heading'}`}>{v}</p></button>
        ))}
      </div>

      {tot.notMatched > 0 && <p className="text-[14px] text-muted">{tot.notMatched} line{tot.notMatched === 1 ? '' : 's'} not matched to a shipment: counted in the cards above, left out of the shipment table and the charts by port and per container.</p>}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr]">
        <div className={`${card} p-7`}>
          <p className="text-[19px] font-bold text-heading">Profit by agent</p><p className="text-[14px] text-muted">{gbOn ? 'Collections minus expenses plus give-backs, USD' : 'Collections minus expenses, USD'}</p>
          <div className="mt-6 space-y-5">
            {byAgent.map(([name, v]) => (
              <button key={name} onClick={() => setDetail(true)} className="flex w-full items-center gap-4 text-left">
                <span className="w-36 shrink-0 truncate text-[15px]">{name}</span>
                <span className="h-[18px] flex-1 rounded-full bg-surface-2"><span className="block h-[18px] rounded-full" style={{ width: `${(Math.abs(v) / maxAgent) * 100}%`, background: profitColor(v) }} /></span>
                <span className={`w-16 text-right text-[15px] font-medium ${profitTone(v)}`}>{money(v).replace(/\.00$/, '')}</span>
              </button>
            ))}
            {byAgent.length === 0 && <p className="py-8 text-center text-sm text-muted">No profit to show yet</p>}
          </div>
        </div>
        <div className={`${card} p-7`}>
          <p className="text-[19px] font-bold text-heading">Profit by month</p><p className="text-[14px] text-muted">Last six months, USD</p>
          <div className="mt-6 flex h-48 items-end justify-between gap-3 border-b border-line">
            {byMonth.map(([ym, v]) => (
              <button key={ym} onClick={() => setDetail(true)} className="flex flex-1 flex-col items-center justify-end" title={`${ym}: ${money(v)}`}>
                <span className="w-full max-w-[60px] rounded-t-[8px]" style={{ height: `${(Math.abs(v) / maxMonth) * 100}%`, minHeight: v === 0 ? 0 : 4, background: profitColor(v) }} />
              </button>
            ))}
          </div>
          <div className="mt-2 flex justify-between gap-3">{byMonth.map(([ym]) => <span key={ym} className="flex-1 text-center text-[14px] text-muted">{MONTH_NAMES[Number(ym.slice(5, 7)) - 1].slice(0, 3)}</span>)}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className={`${card} p-7`}>
          <p className="text-[19px] font-bold text-heading">Profit by POL</p><p className="text-[14px] text-muted">Port of loading share of profit</p>
          {byPol.length === 0 ? <p className="py-12 text-center text-sm text-muted">No profit to show yet</p> : (
            <button onClick={() => setDetail(true)} className="mt-4 flex w-full flex-wrap items-center gap-8 text-left">
              <Donut parts={byPol} />
              <ul className="space-y-3">{byPol.map((p, i) => <li key={p.label} className="flex items-center gap-2.5 text-[16px]"><i className="inline-block h-3 w-3 rounded-full" style={{ background: DONUT[i] }} />{p.label} {p.pct}%</li>)}</ul>
            </button>
          )}
        </div>
        <div className={`${card} p-7`}>
          <p className="text-[19px] font-bold text-heading">Profit per container, by shipment</p><p className="text-[14px] text-muted">Each dot is one shipment. The line is the average.</p>
          {dots.length === 0 ? <p className="py-12 text-center text-sm text-muted">No shipments yet</p> : (
            <svg viewBox="0 0 560 230" className="mt-3 w-full" onClick={() => setDetail(true)} role="img" aria-label="Profit per container by shipment">
              {avg !== null && <><line x1="10" x2="550" y1={115 - (avg / dotMax) * 90} y2={115 - (avg / dotMax) * 90} stroke={BLUE} strokeDasharray="6 5" /><text x="14" y={108 - (avg / dotMax) * 90} fill={BLUE} fontSize="15">average ${Math.round(avg)}</text></>}
              {dots.map((d, i) => <circle key={d.key} cx={30 + (dots.length === 1 ? 250 : (i / (dots.length - 1)) * 500)} cy={115 - ((d.perContainer ?? 0) / dotMax) * 90} r="7" fill={profitColor(d.perContainer)}><title>{`${d.ref}: ${money(d.perContainer ?? 0)} per container`}</title></circle>)}
            </svg>
          )}
        </div>
      </div>

      {gbOn && (
      <div className={`${card} p-7`}>
        <p className="text-[19px] font-bold text-heading">Give-backs by agent</p><p className="text-[14px] text-muted">What agents owe {BRAND[kind].short}, split by type, USD (agreed rows)</p>
        <div className="mt-5 space-y-4">
          {gbByAgent.map((a) => (
            <button key={a.agent} onClick={() => setDetail(true)} className="flex w-full items-center gap-4 text-left">
              <span className="w-36 shrink-0 truncate text-[15px]">{a.agent}</span>
              <span className="flex h-[18px] flex-1 overflow-hidden rounded-full bg-surface-2">{Object.entries(a.byType).map(([t, v], i) => <span key={t} title={`${t}: ${money(v)}`} style={{ width: `${(v / Math.max(1, gbByAgent[0].total)) * 100}%`, background: DONUT[i % DONUT.length] }} />)}</span>
              <span className="w-24 text-right text-[15px] font-medium">{money(a.total).replace(/\.00$/, '')}</span>
            </button>))}
          {gbByAgent.length === 0 && <p className="py-6 text-center text-sm text-muted">No give-backs in this period</p>}
        </div>
        {gbByAgent.length > 0 && <p className="mt-3 flex flex-wrap gap-4 text-xs text-muted">{['Rate difference', 'Detention', 'Demurrage', 'Other', 'Prior period'].map((t, i) => <span key={t}><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: DONUT[i % DONUT.length] }} />{t}</span>)}</p>}
      </div>
      )}

      <p className="text-[14px] text-muted">The same filters (agent, month, year) can narrow every chart. <button className="font-medium text-acc hover:underline" onClick={() => setDetail((v) => !v)}>Shipment-wise details</button> open as a table with export to Excel.</p>

      {yearEnd && <YearEndDialog agents={agents} agentId={agentId || undefined} onClose={() => setYearEnd(false)} />}

      {detail && (
        <div className={`${card} overflow-hidden`}>
          <div className="flex items-center justify-between border-b border-line px-6 py-3"><p className="text-[16px] font-bold">Shipment-wise details</p><button className="text-sm font-medium text-acc hover:underline" onClick={exportXlsx}>Export to Excel</button></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-left text-sm">
              <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted"><th className="px-6 py-3">Shipment</th><th className="px-3 py-3">Agent</th><th className="px-3 py-3">POL</th><th className="px-3 py-3 text-right">Containers</th><th className="px-3 py-3 text-right">Collections</th><th className="px-3 py-3 text-right">Expenses</th>{gbOn && <th className="px-3 py-3 text-right">Give-back</th>}<th className="px-3 py-3 text-right">Profit</th><th className="px-6 py-3 text-right">Profit per container</th></tr></thead>
              <tbody>
                {rows.map((r) => <tr key={r.key} className="border-b border-line last:border-0"><td className="px-6 py-2.5 font-mono text-xs">{r.ref}</td><td className="px-3 py-2.5">{r.agent}</td><td className="px-3 py-2.5">{r.pol}</td><td className="px-3 py-2.5 text-right font-mono">{r.containers}</td><td className="px-3 py-2.5 text-right font-mono">{money(r.collections)}</td><td className="px-3 py-2.5 text-right font-mono">{money(r.expenses)}</td>{gbOn && <td className="px-3 py-2.5 text-right font-mono">{money(r.giveback)}</td>}<td className={`px-3 py-2.5 text-right font-mono font-semibold ${profitTone(r.profit)}`}>{money(r.profit)}</td><td className={`px-6 py-2.5 text-right font-mono ${profitTone(r.perContainer)}`}>{r.perContainer === null ? '—' : money(r.perContainer)}</td></tr>)}
                {rows.length === 0 && <tr><td colSpan={gbOn ? 9 : 8}><EmptyState title="No matched shipments yet" hint="Open an agent's month with Go, add or upload its SOA lines, and the matched shipments appear here." /></td></tr>}
                {rows.length > 0 && <tr className="border-t-2 border-line bg-surface-2 font-bold"><td className="px-6 py-2.5" colSpan={3}>Total (matched shipments)</td><td className="px-3 py-2.5 text-right font-mono">{rowTot.containers}</td><td className="px-3 py-2.5 text-right font-mono">{money(rowTot.collections)}</td><td className="px-3 py-2.5 text-right font-mono">{money(rowTot.expenses)}</td>{gbOn && <td className="px-3 py-2.5 text-right font-mono">{money(rowTot.giveback)}</td>}<td className={`px-3 py-2.5 text-right font-mono ${profitTone(rowTot.profit)}`}>{money(rowTot.profit)}</td><td className={`px-6 py-2.5 text-right font-mono ${profitTone(avg)}`}>{avg === null ? '—' : money(avg)}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

function Donut({ parts }: { parts: { label: string; value: number; pct: number }[] }) {
  const total = parts.reduce((n, p) => n + p.value, 0) || 1
  const R = 80, C = 2 * Math.PI * R
  let acc = 0
  return (
    <svg viewBox="0 0 200 200" className="h-[210px] w-[210px]" role="img" aria-label="Profit by port of loading">
      {parts.map((p, i) => { const len = (p.value / total) * C; const el = <circle key={p.label} cx="100" cy="100" r={R} fill="none" stroke={DONUT[i]} strokeWidth="38" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 100 100)" />; acc += len; return el })}
    </svg>
  )
}
