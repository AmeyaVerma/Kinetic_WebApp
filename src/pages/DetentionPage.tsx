import { useCallback, useEffect, useMemo, useState } from 'react'
import { blankStandIns } from '../lib/containerSlots'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, RefreshCw, Plus } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge, type BadgeTone } from '../components/ui/Badge'
import { Loading } from '../components/ui/Loading'
import { CsvButton } from '../components/ui/CsvButton'
import { Select, TextInput } from '../components/ui/Field'
import { supabase } from '../lib/supabaseClient'
import { useCurrentUser } from '../store/useAuthStore'
import { fmtDate } from '../lib/dates'
import { useCompanyKind, rksLook } from '../lib/company'
import { OpsFreeDays } from '../components/ops/OpsFreeDays'
import { money } from '../lib/invoiceCalc'
import { BackLink } from '../components/ui/BackLink'
import { useBackState } from '../lib/backState'
import { DeleteButton } from '../components/ui/DeleteButton'
import { removeRow } from '../lib/removeRow'

/**
 * Free-day and detention tracker (E1.8): every import container, sorted by risk. The clock is the booking's: it starts when the lifecycle
 * step "Containers discharged" is ticked and stops at "Empty container returned" (the date the person typed on the step). Expected
 * detention is the days past free time priced at the shipping line's slab rates (Admin keeps the rates below). Home's "Free time ending"
 * and the free-days alert read this same list.
 */
interface Row {
  ff_id: string; ref: string; customer: string | null; line_name: string | null; container_no: string | null; size_type: string | null
  discharged_on: string | null; returned_on: string | null; free_days: number | null; free_ends_on: string | null
  days_used: number | null; days_left: number | null; over_days: number; expected: number | null; currency: string | null; risk: string; risk_rank: number
}
interface Slab { id: string; line_name: string; size: string; from_day: number; to_day: number | null; rate: number; currency: string }

const TONE: Record<string, BadgeTone> = { 'Over free time': 'danger', 'Ends within 1 day': 'critical', 'Ends within 3 days': 'attention', Running: 'success', 'No free days set': 'warn', 'Not started': 'neutral', Returned: 'done' }

/** T2: the RKS company gets the redesigned board (06 Free days), with the line rates below it for an Admin; Kinetic keeps this page. */
export function DetentionPage() {
  const kind = useCompanyKind()
  const isAdmin = String(useCurrentUser()?.role) === 'admin'
  if (!rksLook(kind)) return <LegacyDetentionPage /> // P0: KLF free days use the RKS board; NVOCC boxes are on K13 (/dnd)
  return <div className="space-y-5"><OpsFreeDays />{isAdmin && <SlabRates isAdmin onChanged={() => undefined} />}</div>
}

function LegacyDetentionPage() {
  const isAdmin = String(useCurrentUser()?.role) === 'admin'
  const kind = useCompanyKind()
  // A9: the detention charged to the customer is not shown to RKS staff as a figure; the Admin sees it.
  const showMoney = kind !== 'rks' || isAdmin
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [showReturned, setShowReturned] = useBackState('detention.showReturned', false)
  const [showTest, setShowTest] = useBackState('detention-page.showTest', false)
  const [risk, setRisk] = useBackState('detention.risk', 'All')
  const [q, setQ] = useBackState('detention.q', '')
  // A9: the board is filtered by customer and line; Home's "Free days ending" card opens it with ?max=3 (3 days left or fewer).
  const [sp] = useSearchParams()
  const [maxLeft, setMaxLeft] = useState<number | null>(sp.get('max') && Number.isFinite(Number(sp.get('max'))) ? Number(sp.get('max')) : null)
  const [cust, setCust] = useBackState('detention.cust', 'All')
  const [lineF, setLineF] = useBackState('detention.lineF', 'All')

  const load = useCallback(async () => {
    setErr('')
    const { data, error } = await supabase.rpc('rks_detention_tracker', { p_include_test: showTest })
    if (error) { setErr(error.message); setRows([]); return }
    setRows(blankStandIns((data as Row[]) ?? []))
  }, [showTest])
  useEffect(() => { void load() }, [load])

  const customers = useMemo(() => [...new Set((rows ?? []).map((r) => r.customer).filter(Boolean) as string[])].sort(), [rows])
  const lines = useMemo(() => [...new Set((rows ?? []).map((r) => r.line_name).filter(Boolean) as string[])].sort(), [rows])
  const shown = useMemo(() => {
    const needle = q.trim().toUpperCase()
    return (rows ?? []).filter((r) => (showReturned || r.risk !== 'Returned') && r.risk !== 'Not started' && (risk === 'All' || r.risk === risk)
      && (cust === 'All' || r.customer === cust) && (lineF === 'All' || r.line_name === lineF)
      && (maxLeft === null || (r.days_left !== null && r.days_left <= maxLeft))
      && (!needle || [r.ref, r.container_no, r.customer, r.line_name].some((v) => (v ?? '').toUpperCase().includes(needle))))
      .sort((x, y) => (x.days_left ?? 9999) - (y.days_left ?? 9999))
  }, [rows, showReturned, risk, q, cust, lineF, maxLeft])
  const count = (k: string) => (rows ?? []).filter((r) => r.risk === k).length
  const csv = shown.map((r) => ({ Booking: r.ref, Customer: r.customer ?? '', Line: r.line_name ?? '', Container: r.container_no ?? '', Size: r.size_type ?? '', Discharged: r.discharged_on ?? '', 'Free days': r.free_days ?? '', 'Free time ends': r.free_ends_on ?? '', 'Days used': r.days_used ?? '', 'Days left': r.days_left ?? '', 'Days over': r.over_days, ...(showMoney ? { 'Expected detention': r.expected ?? '', Currency: r.currency ?? '' } : {}), Risk: r.risk }))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <BackLink to="/tracker" className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-heading"><ArrowLeft size={12} /> Tracker</BackLink>
          <h1 className="text-2xl font-bold">Free days and detention</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">Every import container, riskiest first. The clock runs from the date "Containers discharged" is ticked to the date "Empty container returned" is ticked. All containers of a booking share its dates.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
      </div>
      {err && <p className="text-sm text-accent-coral">{err}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {['Over free time', 'Ends within 1 day', 'Ends within 3 days', 'Running'].map((k) => (
          <button key={k} onClick={() => setRisk(risk === k ? 'All' : k)} className={`rounded-card border p-3 text-left ${risk === k ? 'border-primary' : 'border-line'} bg-surface`}>
            <p className="text-[11px] uppercase text-muted">{k}</p><p className="font-display text-2xl font-bold text-heading">{count(k)}</p><p className="text-[11px] text-muted">containers</p>
          </button>
        ))}
      </div>
      <Card className="overflow-x-auto p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <TextInput className="max-w-[16rem]" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search booking, container, customer, line" />
          <Select value={cust} onChange={(e) => setCust(e.target.value)} className="max-w-[12rem]" aria-label="Customer"><option value="All">All customers</option>{customers.map((c) => <option key={c}>{c}</option>)}</Select>
          <Select value={lineF} onChange={(e) => setLineF(e.target.value)} className="max-w-[12rem]" aria-label="Line"><option value="All">All lines</option>{lines.map((c) => <option key={c}>{c}</option>)}</Select>
          {maxLeft !== null && <button className="rounded-btn border border-line px-2 py-1 text-xs text-muted hover:bg-surface-2" onClick={() => setMaxLeft(null)}>{maxLeft} days left or fewer ✕</button>}
          <Select value={risk} onChange={(e) => setRisk(e.target.value)} className="max-w-[12rem]"><option>All</option>{Object.keys(TONE).map((k) => <option key={k}>{k}</option>)}</Select>
          <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={showReturned} onChange={(e) => setShowReturned(e.target.checked)} className="accent-acc" /> Show returned</label>
          {isAdmin && <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="accent-acc" /> Show test bookings</label>}
          <span className="ml-auto"><CsvButton filename="free-days-and-detention" rows={csv} /></span>
        </div>
        {rows === null ? <Loading /> : shown.length === 0 ? (
          <div className="px-5 py-10 text-center"><p className="text-sm text-heading">No import container to show.</p><p className="mt-1 text-xs text-muted">An import booking appears here once its containers are added. Its clock starts when "Containers discharged" is ticked on the lifecycle.</p></div>
        ) : (
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-4 py-2.5">Risk</th><th className="px-3 py-2.5">Booking</th><th className="px-3 py-2.5">Container</th><th className="px-3 py-2.5">Customer</th><th className="px-3 py-2.5">Line</th>
              <th className="px-3 py-2.5">Discharged</th><th className="px-3 py-2.5 text-right">Free days</th><th className="px-3 py-2.5 text-right">Used</th><th className="px-3 py-2.5 text-right">Left</th><th className="px-3 py-2.5">Free time ends</th>{showMoney && <th className="px-3 py-2.5 text-right">Expected detention</th>}
            </tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={`${r.ff_id}-${r.container_no}-${i}`} className="border-b border-line last:border-0 hover:bg-surface-2/50">
                  <td className="px-4 py-2.5"><Badge tone={TONE[r.risk] ?? 'neutral'} label={r.risk} /></td>
                  <td className="px-3 py-2.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${r.ff_id}?tab=lifecycle`}>{r.ref}</Link></td>
                  <td className="px-3 py-2.5 font-mono text-xs">{r.container_no ?? '—'}{r.size_type ? <span className="ml-1 text-muted">{r.size_type}</span> : null}</td>
                  <td className="px-3 py-2.5 text-xs">{r.customer ?? '—'}</td>
                  <td className="px-3 py-2.5 text-xs">{r.line_name ?? '—'}</td>
                  <td className="px-3 py-2.5 text-xs">{r.discharged_on ? fmtDate(r.discharged_on) : '—'}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs">{r.free_days ?? '—'}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs">{r.days_used ?? '—'}</td>
                  <td className="px-3 py-2.5 text-right"><span className={`inline-block min-w-[2.25rem] rounded-full px-2 py-0.5 text-center font-mono text-xs font-semibold ${r.days_left === null ? 'text-muted' : r.days_left <= 2 ? 'bg-[#FEE2E2] text-[#B91C1C]' : r.days_left <= 5 ? 'bg-[#FEF3C7] text-[#92400E]' : 'bg-[#DCFCE7] text-[#166534]'}`} data-testid="days-left">{r.days_left ?? '—'}</span>{r.free_ends_on && <span className="ml-2 whitespace-nowrap text-[11px] text-muted" title="Last free day">to {fmtDate(r.free_ends_on)}</span>}</td>
                  <td className="px-3 py-2.5 text-xs">{r.free_ends_on ? fmtDate(r.free_ends_on) : '—'}</td>
                  {showMoney && <td className="px-3 py-2.5 text-right font-mono text-xs">{r.over_days > 0 ? (r.expected !== null ? `${r.currency ?? ''} ${money(r.expected)}` : <span className="text-muted" title="No slab rates for this line yet">no rates</span>) : '—'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {(kind !== 'rks' || isAdmin) && <SlabRates isAdmin={isAdmin} onChanged={() => void load()} />}
    </div>
  )
}

/** The shipping lines' detention slab rates: the day number after free time ends (day 1 is the first day over) and the rate per day. */
function SlabRates({ isAdmin, onChanged }: { isAdmin: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<Slab[]>([])
  const [open, setOpen] = useState(false)
  const [line, setLine] = useState(''); const [size, setSize] = useState('ALL'); const [from, setFrom] = useState('1'); const [to, setTo] = useState(''); const [rate, setRate] = useState(''); const [cur, setCur] = useState('USD')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('line_detention_slabs').select('id, line_name, size, from_day, to_day, rate, currency').order('line_name').order('from_day')
    setRows((data as Slab[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    setMsg('')
    const { error } = await supabase.from('line_detention_slabs').insert({ line_name: line.trim(), size, from_day: Number(from), to_day: to === '' ? null : Number(to), rate: Number(rate), currency: cur })
    if (error) return setMsg(error.message)
    setLine(''); setRate(''); setTo('')
    await load(); onChanged()
  }
  const del = async (id: string) => { const bad = await removeRow('line_detention_slabs', id); if (!bad) { await load(); onChanged() } return bad }
  return (
    <Card className="p-4">
      <button className="text-sm font-semibold text-heading" onClick={() => setOpen((v) => !v)}>Shipping line slab rates ({rows.length}) {open ? '▲' : '▼'}</button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-muted">Detention per day once free time is over. Day 1 is the first day after the free days. A line with no rates shows "no rates" in the list.</p>
          {rows.length > 0 && (
            <table className="w-full text-left text-xs"><thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-1.5">Line</th><th>Size</th><th>From day</th><th>To day</th><th className="text-right">Rate / day</th><th /></tr></thead>
              <tbody>{rows.map((s) => <tr key={s.id} className="border-b border-line last:border-0"><td className="py-1.5">{s.line_name}</td><td>{s.size}</td><td>{s.from_day}</td><td>{s.to_day ?? 'onwards'}</td><td className="text-right font-mono">{s.currency} {money(Number(s.rate))}</td><td className="text-right">{isAdmin && <DeleteButton what={`the ${s.line_name} ${s.size} rate from day ${s.from_day}`} onConfirm={() => del(s.id)} />}</td></tr>)}</tbody></table>
          )}
          {isAdmin ? (
            <div className="flex flex-wrap items-end gap-2">
              <TextInput className="max-w-[12rem]" placeholder="Shipping line (as on the booking)" value={line} onChange={(e) => setLine(e.target.value)} />
              <Select value={size} onChange={(e) => setSize(e.target.value)} className="max-w-[6rem]"><option>ALL</option><option>20</option><option>40</option></Select>
              <TextInput className="max-w-[6rem]" type="number" min="1" placeholder="From day" value={from} onChange={(e) => setFrom(e.target.value)} />
              <TextInput className="max-w-[6rem]" type="number" min="1" placeholder="To day" value={to} onChange={(e) => setTo(e.target.value)} />
              <TextInput className="max-w-[7rem]" type="number" min="0" step="any" placeholder="Rate / day" value={rate} onChange={(e) => setRate(e.target.value)} />
              <Select value={cur} onChange={(e) => setCur(e.target.value)} className="max-w-[5rem]"><option>USD</option><option>INR</option></Select>
              <Button size="sm" disabled={!line.trim() || !rate || !from} className="disabled:opacity-50" onClick={() => void add()}><Plus size={13} /> Add rate</Button>
            </div>
          ) : <p className="text-xs text-muted">Only an Admin changes the rates.</p>}
          {msg && <p className="text-xs text-accent-coral">{msg}</p>}
        </div>
      )}
    </Card>
  )
}
