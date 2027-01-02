import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { BackLink } from '../../components/ui/BackLink'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { fmtDate, istDay } from '../../lib/dates'
import { saveCsv } from '../../lib/soa'
import { logExport } from '../../lib/exportLog'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { Loading } from '../../components/ui/Loading'
import { Button } from '../../components/ui/Button'
import { DateBox } from '../../components/ui/DateInput'
import { profitTone } from '../../lib/profitTone'
import { useBackState } from '../../lib/backState'

/**
 * R3 (spec section 11): the agent statement of account fed by bookings. Admin only: every figure comes from server functions that refuse anyone else
 * (statement_*), so a non-Admin who reaches this URL sees an error and nothing else. A statement is one agent and one period; the period is the booking
 * request date (creation date when empty). Profit is in USD: sell − buy per booking (15 Dec; SQL 1164). The rebate from the agent
 * (payable to line − buy, collect bookings only) is shown beside it and never added to the profit.
 */
export interface StmtRow {
  ship: string; ref: string; btype: string; customer: string | null; shipper: string | null; pol: string | null; pod: string | null; req: string; included: boolean; reason: string | null
  containers_txt: string | null; n_cont: number; sell: number; buy: number; rebate: number; profit: number; fx: number | null; on_hold: boolean; cancelled: boolean; missing: boolean
  unconverted: boolean; other_soa: string | null; changed: boolean
}
interface Adj { id: string; kind: string; sign: number; amount: number; note: string; by_name: string | null; created_at: string }
interface Pay { id: string; paid_on: string; amount: number; reference: string | null; note: string | null; by_name: string | null }
interface LogRow { id: string; at: string; by_name: string | null; action: string; detail: string | null }
export interface Stmt {
  id: string; agent_id: string; agent: string; agent_code: string | null; from: string; to: string; status: 'Draft' | 'Finalised'; number: string | null
  opening: number; charges: number; import_sub: number; export_sub: number; adjustments: number; payments: number; closing: number; check_total: number; check_diff: number
  created_by: string | null; finalised_by: string | null; finalised_at: string | null; reopened_count: number; reopen_pending: boolean
  rows: StmtRow[]; adjustments_list: Adj[]; payments_list: Pay[]; log: LogRow[]
}
interface ListRow { id: string; agent_id: string; agent: string; period_from: string; period_to: string; status: string; number: string | null; bookings: number; charges: number; closing: number; changed: number }
interface Incomplete { ship: string; ref: string; btype: string; customer: string | null; agent: string | null; containers: number; req: string; reason: string }

const card = 'rounded-card border border-line bg-surface'
const th = 'px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-muted'
const inp = 'rounded-input border border-line bg-surface px-3 py-1.5 text-sm'
const lastDay = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }

/* ── The list of statements and the New SOA form (on the SOA page and on the agent's SOA tab) ─────────────────────────────── */
export function StatementsPanel({ agentId }: { agentId?: string }) {
  const access = useAccess()
  const mayNew = access.can('soa.statement.new.use')
  const navigate = useNavigate()
  const [rows, setRows] = useState<ListRow[] | null>(null)
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([])
  const [agent, setAgent] = useBackState('statements.agent', agentId ?? '')
  const [from, setFrom] = useBackState('statements.from', '')
  const [to, setTo] = useBackState('statements.to', '')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [inc, setInc] = useState<Incomplete[] | null>(null)
  const [showInc, setShowInc] = useBackState('soa-statements.showInc', false)
  const allowed = access.can('soa.page.view')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('statement_list', { p_agent: agentId ?? null })
    if (error) { setMsg(error.message); setRows([]); return }
    setRows((data as ListRow[]) ?? [])
  }, [agentId])
  useEffect(() => {
    if (!allowed) return
    void load()
    if (!agentId) void supabase.from('agents').select('id, name').eq('is_test', false).order('name').limit(2000).then(({ data }) => setAgents((data as { id: string; name: string }[]) ?? []))
  }, [allowed, load, agentId])

  if (!allowed) return null
  const create = async () => {
    setMsg('')
    if (!agent || !from || !to) { setMsg('Choose the agent and the period.'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('statement_create', { p_agent: agent, p_from: from, p_to: to })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    navigate(`/soa/statement/${data as string}`)
  }
  const openInc = async () => {
    setShowInc(!showInc)
    if (inc) return
    const { data, error } = await supabase.rpc('statement_incomplete')
    if (error) { setMsg(error.message); return }
    setInc((data as Incomplete[]) ?? [])
  }

  return (
    <section className={`${card} space-y-3 p-4`}>
      <div>
        <p className="text-sm font-semibold text-heading">Statements from bookings</p>
        <p className="text-[11px] text-muted">Pick an agent and a period (the booking request date, or the creation date when empty). Every booking of the agent flows in with its sell, buy, rebate from agent and profit in USD. The agent’s first statement opens at zero.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {!agentId && (
          <label className="text-[11px] text-muted">Agent<select className={`${inp} mt-1 block min-w-[12rem]`} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">Select agent</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        )}
        <label className="text-[11px] text-muted">Month<input type="month" className={`${inp} mt-1 block`} onChange={(e) => { if (e.target.value) { setFrom(`${e.target.value}-01`); setTo(lastDay(e.target.value)) } }} /></label>
        <label className="text-[11px] text-muted">From<DateBox className={`${inp} mt-1 block`} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[11px] text-muted">To<DateBox className={`${inp} mt-1 block`} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {mayNew && <Button size="sm" disabled={busy} onClick={() => void create()}>{busy ? 'Creating…' : 'New SOA'}</Button>}
        <Button size="sm" variant="secondary" onClick={() => void openInc()}>{showInc ? 'Hide' : 'Show'} incomplete bookings</Button>
      </div>
      {msg && <p className="text-xs text-er">{msg}</p>}
      {showInc && (
        <div className="rounded-card border border-line">
          <p className="border-b border-line px-3 py-2 text-[11px] text-muted">Bookings that cannot reach a statement properly: no agent, no containers, or a container type without agent rates. They are listed here instead of going missing from the totals.</p>
          {!inc ? <Loading /> : inc.length === 0 ? <p className="px-3 py-4 text-sm text-muted">Nothing incomplete.</p> : (
            <div className="max-h-72 overflow-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-line"><th className={th}>Booking</th><th className={th}>Type</th><th className={th}>Customer</th><th className={th}>Agent</th><th className={th}>Why</th></tr></thead>
              <tbody>{inc.map((r) => <tr key={r.ship} className="border-b border-line last:border-0"><td className="px-3 py-1.5 font-mono"><Link className="text-link hover:underline" to={`/freight/${r.ship}`}>{r.ref}</Link></td><td className="px-3 py-1.5">{r.btype}</td><td className="px-3 py-1.5">{r.customer ?? '—'}</td><td className="px-3 py-1.5">{r.agent ?? '—'}</td><td className="px-3 py-1.5">{r.reason}</td></tr>)}</tbody></table></div>
          )}
        </div>
      )}
      {!rows ? <Loading /> : (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead><tr className="border-b border-line bg-surface-2/60"><th className={th}>Statement</th>{!agentId && <th className={th}>Agent</th>}<th className={th}>Period</th><th className={th}>Status</th><th className={`${th} text-right`}>Bookings</th><th className={`${th} text-right`}>Charges (USD)</th><th className={`${th} text-right`}>Closing (USD)</th><th className={th} /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                  <td className="px-3 py-2 font-mono text-xs">{r.number ?? 'Draft'}</td>
                  {!agentId && <td className="px-3 py-2 text-xs">{r.agent}</td>}
                  <td className="px-3 py-2 text-xs">{fmtDate(r.period_from)} to {fmtDate(r.period_to)}</td>
                  <td className="px-3 py-2 text-xs">{r.status}{r.changed > 0 && <span className="ml-1 rounded bg-was px-1.5 py-0.5 text-[10px] font-semibold text-wa">Changed since SOA ({r.changed})</span>}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs">{r.bookings}</td>
                  <td className={`px-3 py-2 text-right font-mono text-xs ${profitTone(r.charges)}`}>{money(Number(r.charges))}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs font-semibold">{money(Number(r.closing))}</td>
                  <td className="px-3 py-2 text-right"><Link className="text-xs font-semibold text-link hover:underline" to={`/soa/statement/${r.id}`}>Open</Link></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-sm text-muted">No statement yet. Pick a period above and press New SOA.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/* ── One statement ─────────────────────────────────────────────────────────────────────────────────────────────────────── */
const flagCls = 'ml-1 rounded px-1.5 py-0.5 text-[10px] font-semibold'
export function StatementPage() {
  const { id } = useParams()
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const access = useAccess()
  const mayNew = access.can('soa.statement.new.use')
  const mayPay = access.can('soa.statement.payments.use')
  const mayFinalise = access.can('soa.statement.finalise.use')
  const mayPdf = access.can('soa.statement.export_pdf.use')
  const [s, setS] = useState<Stmt | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [adj, setAdj] = useState({ kind: 'Debit note', sign: 1, amount: '', note: '' })
  const [pay, setPay] = useState({ paid_on: istDay(new Date()), amount: '', reference: '' })

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('statement_get', { p_stmt: id })
    if (error) { setErr(error.message); return }
    setS(data as Stmt | null)
  }, [id])
  useEffect(() => { void load() }, [load])

  if (access.loaded && !access.can('soa.page.view')) return <Navigate to="/home" replace />
  if (err) return <p className="p-6 text-sm text-er">{err}</p>
  if (!s) return <Loading />
  const draft = s.status === 'Draft'
  const call = async (fn: string, args: Record<string, unknown>, ok?: string) => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setMsg(error.message); return null }
    if (ok) setMsg(ok)
    await load()
    return data
  }
  const untick = (r: StmtRow, on: boolean) => {
    if (on) { void call('statement_set_included', { p_stmt: s.id, p_ship: r.ship, p_included: true, p_reason: null }); return }
    const reason = window.prompt(`Why is ${r.ref} taken off this statement?`)
    if (reason && reason.trim()) void call('statement_set_included', { p_stmt: s.id, p_ship: r.ship, p_included: false, p_reason: reason.trim() })
  }
  const finalise = async () => {
    if (!window.confirm('Finalise this statement? It is locked and numbered. A later change to a booking will not alter these figures.')) return
    const num = await call('statement_finalise', { p_stmt: s.id })
    if (num) setMsg(`Finalised as ${num}.`)
  }
  const reopen = async () => {
    const reason = window.prompt('Why does this finalised statement need to be reopened? A second Admin approves it in Approvals.')
    if (!reason || !reason.trim()) return
    const r = await call('statement_reopen_request', { p_stmt: s.id, p_reason: reason.trim() })
    if (r === 'approval') setMsg('Sent for approval: a second Admin approves it in the Approvals module.')
    if (r === 'reopened') setMsg('Reopened (no other Admin is active, so one approval is recorded).')
  }
  const title = s.number ?? `Draft: ${s.agent}`
  const section = (type: 'Import' | 'Export') => {
    const rows = s.rows.filter((r) => r.btype === type)
    const inc = rows.filter((r) => r.included)
    const sum = (k: 'sell' | 'buy' | 'rebate' | 'profit') => inc.reduce((a, r) => a + Number(r[k]), 0)
    return (
      <div key={type} className="overflow-x-auto rounded-card border border-line">
        <p className="border-b border-line bg-surface-2/60 px-3 py-2 text-[12px] font-semibold uppercase tracking-wide text-heading">{type}s</p>
        <table className="w-full min-w-[64rem] text-left text-sm">
          <thead><tr className="border-b border-line">{draft && <th className="w-8 px-3 py-2" />}<th className={th}>Booking</th><th className={th}>Customer</th><th className={th}>Shipper</th><th className={th}>POL → POD</th><th className={th}>Containers</th><th className={`${th} text-right`}>Sell</th><th className={`${th} text-right`}>Buy</th><th className={`${th} text-right`}>Rebate from agent</th><th className={`${th} text-right`}>Profit</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ship} className={`border-b border-line last:border-0 ${r.included ? '' : 'opacity-50'}`}>
                {draft && <td className="px-3 py-2"><input type="checkbox" checked={r.included} disabled={busy || !mayNew} onChange={(e) => untick(r, e.target.checked)} title={r.included ? 'Untick to take it off with a reason' : r.reason ?? ''} /></td>}
                <td className="px-3 py-2 font-mono text-xs"><Link className="text-link hover:underline" to={`/soa/statement/${s.id}/booking/${r.ship}`}>{r.ref}</Link>
                  {r.changed && <span className={`${flagCls} bg-was text-wa`}>Changed since SOA</span>}
                  {r.on_hold && <span className={`${flagCls} bg-was text-wa`}>On hold</span>}
                  {r.cancelled && <span className={`${flagCls} bg-ers text-er`}>Cancelled</span>}
                  {r.missing && <span className={`${flagCls} bg-was text-wa`}>Rates missing</span>}
                  {r.unconverted && <span className={`${flagCls} bg-ers text-er`}>No USD rate</span>}
                  {r.other_soa && r.included && <span className={`${flagCls} bg-ers text-er`}>Also in {r.other_soa}</span>}
                  {!r.included && r.reason && <span className="ml-1 text-[10px] text-muted">({r.reason})</span>}</td>
                <td className="px-3 py-2 text-xs">{r.customer ?? '—'}</td><td className="px-3 py-2 text-xs">{r.shipper ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{r.pol ?? '—'} → {r.pod ?? '—'}</td><td className="px-3 py-2 text-xs">{r.containers_txt ?? '—'}</td>
                <td className="px-3 py-2 text-right font-mono text-xs amt-sell">{money(Number(r.sell))}</td><td className="px-3 py-2 text-right font-mono text-xs amt-buy">{money(Number(r.buy))}</td>
                <td className="px-3 py-2 text-right font-mono text-xs amt-rebate">{money(Number(r.rebate))}</td><td className={`px-3 py-2 text-right font-mono text-xs font-semibold ${profitTone(r.profit)}`}>{money(Number(r.profit))}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={10} className="px-4 py-4 text-center text-xs text-muted">No {type.toLowerCase()} bookings in this period.</td></tr>}
          </tbody>
          <tfoot><tr className="border-t-2 border-line text-[13px] font-semibold"><td className="px-3 py-2" colSpan={draft ? 6 : 5}>{type} subtotal ({inc.length} booking{inc.length === 1 ? '' : 's'})</td><td className="px-3 py-2 text-right font-mono amt-sell">{money(sum('sell'))}</td><td className="px-3 py-2 text-right font-mono amt-buy">{money(sum('buy'))}</td><td className="px-3 py-2 text-right font-mono amt-rebate">{money(sum('rebate'))}</td><td className={`px-3 py-2 text-right font-mono ${profitTone(sum('profit'))}`}>{money(sum('profit'))}</td></tr></tfoot>
        </table>
      </div>
    )
  }
  const allInc = s.rows.filter((r) => r.included)
  const changedN = allInc.filter((r) => r.changed).length
  const reconciled = Math.abs(Number(s.check_diff)) < 0.005

  const excel = () => {
    void saveCsv(`${(s.number ?? `SOA-${s.agent}-DRAFT`).replace(/[\\/\s]+/g, '_')}`, [
      ['Statement of account', title, 'Agent', s.agent, 'Period', `${s.from} to ${s.to}`, 'Status', s.status],
      [],
      ['Section', 'Booking', 'Customer', 'Shipper', 'POL', 'POD', 'Containers', 'Sell (USD)', 'Buy (USD)', 'Rebate from agent (USD)', 'Profit (USD)'],
      ...(['Import', 'Export'] as const).flatMap((t) => [
        ...allInc.filter((r) => r.btype === t).map((r) => [t, r.ref, r.customer, r.shipper, r.pol, r.pod, r.containers_txt, Number(r.sell).toFixed(2), Number(r.buy).toFixed(2), Number(r.rebate).toFixed(2), Number(r.profit).toFixed(2)]),
        [`${t} subtotal`, '', '', '', '', '', '', '', '', '', Number(t === 'Import' ? s.import_sub : s.export_sub).toFixed(2)],
      ]),
      ['Grand total (charges)', '', '', '', '', '', '', '', '', '', Number(s.charges).toFixed(2)],
      [],
      ['Opening balance', Number(s.opening).toFixed(2)], ['Charges in the period', Number(s.charges).toFixed(2)],
      ...s.payments_list.map((p) => [`Payment ${p.paid_on} ${p.reference ?? ''}`, `-${Number(p.amount).toFixed(2)}`]),
      ...s.adjustments_list.map((a) => [`${a.kind}: ${a.note}`, `${a.sign === 1 ? '+' : '-'}${Number(a.amount).toFixed(2)}`]),
      ['Closing balance', Number(s.closing).toFixed(2)],
    ])
  }
  const pdf = async () => {
    setBusy(true)
    try {
      const [{ pdf: render }, { createElement }, { StatementDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/StatementDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs'),
      ])
      const [fonts, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
      const f2 = (n: number) => money(Number(n))
      const rowsOf = (t: 'Import' | 'Export') => allInc.filter((r) => r.btype === t).map((r) => [r.ref, r.customer ?? '', r.shipper ?? '', `${r.pol ?? ''} → ${r.pod ?? ''}`, r.containers_txt ?? '', f2(r.sell), f2(r.buy), f2(r.rebate), f2(r.profit)])
      const el = createElement(StatementDocument, {
        f: fonts, logo: co.logoUrl,
        p: {
          company: co.block, agent: s.agent, period: `${fmtDate(s.from)} to ${fmtDate(s.to)}`, number: s.number ?? '', status: s.status, draft: draft,
          imports: rowsOf('Import'), exports: rowsOf('Export'), importSub: f2(s.import_sub), exportSub: f2(s.export_sub), charges: f2(s.charges),
          opening: f2(s.opening), payments: s.payments_list.map((p) => [`Payment ${fmtDate(p.paid_on)}${p.reference ? ' · ' + p.reference : ''}`, `-${f2(p.amount)}`]),
          adjustments: s.adjustments_list.map((a) => [`${a.kind}: ${a.note}`, `${a.sign === 1 ? '+' : '-'}${f2(a.amount)}`]), closing: f2(s.closing),
          reconciled: reconciled ? 'Reconciled' : `Difference ${f2(s.check_diff)}`, finalisedBy: s.finalised_by ?? '', generatedOn: fmtDate(new Date()),
        },
      })
      const blob = await render(el as never).toBlob()
      logExport('pdf', `SOA ${title}`)
      window.open(URL.createObjectURL(blob), '_blank')
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not build the PDF') }
    setBusy(false)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <BackLink to={`/soa`} className="text-xs text-link hover:underline">← Statement of Account</BackLink>
          <h1 className="text-xl font-bold text-heading">{title}</h1>
          <p className="text-sm text-muted">{s.agent} · {fmtDate(s.from)} to {fmtDate(s.to)} · <b>{s.status}</b>{s.reopened_count > 0 ? ` (reopened ${s.reopened_count}×)` : ''}{s.finalised_by ? ` · finalised by ${s.finalised_by}` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mayPdf && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void pdf()}>PDF</Button>}
          <Button size="sm" variant="secondary" onClick={excel}>Excel</Button>
          {draft && mayNew && <Button size="sm" variant="secondary" disabled={busy} onClick={async () => { const n = await call('statement_refresh', { p_stmt: s.id }); setMsg(`${n ?? 0} new booking(s) added.`) }}>Refresh bookings</Button>}
          {draft && mayFinalise && <Button size="sm" disabled={busy} onClick={() => void finalise()}>Finalise</Button>}
          {!draft && !s.reopen_pending && role === 'admin' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void reopen()}>Reopen…</Button>}
        </div>
      </div>
      {s.reopen_pending && <p className="rounded-btn border border-wa/40 bg-was px-3 py-2 text-sm">A reopen of this statement is waiting for a second Admin in Approvals.</p>}
      {!draft && changedN > 0 && <p className="rounded-btn border border-wa/40 bg-was px-3 py-2 text-sm"><b>Changed since SOA:</b> {changedN} booking{changedN === 1 ? '' : 's'} changed after this statement was finalised. The figures below are the finalised ones and did not move.</p>}
      {msg && <p className="text-sm text-heading">{msg}</p>}

      {section('Import')}
      {section('Export')}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${card} space-y-1 p-4 text-sm`}>
          <div className="flex justify-between"><span>Opening balance{s.opening === 0 ? ' (first statement opens at zero)' : ''}</span><span className="font-mono">{money(Number(s.opening))}</span></div>
          <div className="flex justify-between"><span>+ Charges in the period (grand total of profit)</span><span className={`font-mono ${profitTone(s.charges)}`}>{money(Number(s.charges))}</span></div>
          <div className="flex justify-between"><span>− Payments</span><span className="font-mono">{money(Number(s.payments))}</span></div>
          <div className="flex justify-between"><span>± Adjustments</span><span className="font-mono">{money(Number(s.adjustments))}</span></div>
          <div className="flex justify-between border-t border-line pt-1 text-base font-semibold"><span>Closing balance (USD)</span><span className="font-mono">{money(Number(s.closing))}</span></div>
          <p className={`pt-1 text-xs ${reconciled ? 'text-ok' : 'text-er'}`}>{reconciled ? 'Reconciled: the totals equal the sum of the bookings.' : `Not reconciled: difference ${money(Number(s.check_diff))}.`}</p>
        </div>
        <div className="space-y-3">
          <div className={`${card} p-4`}>
            <p className="mb-2 text-sm font-semibold">Payments</p>
            {s.payments_list.map((p) => <p key={p.id} className="flex justify-between text-xs"><span>{fmtDate(p.paid_on)} {p.reference ?? ''} {p.note ?? ''}</span><span className="font-mono">{money(Number(p.amount))}{draft && <button className="ml-2 text-er" onClick={() => void call('statement_delete_payment', { p_pay: p.id })}>×</button>}</span></p>)}
            {s.payments_list.length === 0 && <p className="text-xs text-muted">No payments recorded.</p>}
            {draft && mayPay && <div className="mt-2 flex flex-wrap gap-2"><DateBox className={inp} value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /><input className={`${inp} w-28`} type="number" min={0} placeholder="Amount" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /><input className={`${inp} w-32`} placeholder="Reference" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /><Button size="sm" variant="secondary" disabled={busy || !(+pay.amount > 0)} onClick={async () => { await call('statement_add_payment', { p_stmt: s.id, p_paid_on: pay.paid_on, p_amount: +pay.amount, p_reference: pay.reference, p_note: null }); setPay({ ...pay, amount: '', reference: '' }) }}>Record payment</Button></div>}
          </div>
          <div className={`${card} p-4`}>
            <p className="mb-2 text-sm font-semibold">Adjustments (debit note, credit note, bank charges)</p>
            {s.adjustments_list.map((a) => <p key={a.id} className="flex justify-between text-xs"><span>{a.kind}: {a.note}</span><span className="font-mono">{a.sign === 1 ? '+' : '−'}{money(Number(a.amount))}{draft && <button className="ml-2 text-er" onClick={() => void call('statement_delete_adjustment', { p_adj: a.id })}>×</button>}</span></p>)}
            {s.adjustments_list.length === 0 && <p className="text-xs text-muted">No adjustments.</p>}
            {draft && mayPay && <div className="mt-2 flex flex-wrap gap-2">
              <select className={inp} value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value, sign: e.target.value === 'Credit note' ? -1 : 1 })}>{['Debit note', 'Credit note', 'Bank charges', 'Other'].map((k) => <option key={k}>{k}</option>)}</select>
              <select className={inp} value={adj.sign} onChange={(e) => setAdj({ ...adj, sign: +e.target.value })}><option value={1}>Adds to balance (+)</option><option value={-1}>Takes off balance (−)</option></select>
              <input className={`${inp} w-24`} type="number" min={0} placeholder="Amount" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} />
              <input className={`${inp} w-48`} placeholder="Note (required)" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} />
              <Button size="sm" variant="secondary" disabled={busy || !(+adj.amount > 0) || !adj.note.trim()} onClick={async () => { await call('statement_add_adjustment', { p_stmt: s.id, p_kind: adj.kind, p_sign: adj.sign, p_amount: +adj.amount, p_note: adj.note }); setAdj({ ...adj, amount: '', note: '' }) }}>Add adjustment</Button></div>}
          </div>
        </div>
      </div>

      <details className={`${card} p-4`}>
        <summary className="cursor-pointer text-sm font-semibold">History</summary>
        <ul className="mt-2 space-y-1 text-xs">{s.log.map((l) => <li key={l.id}><span className="text-muted">{new Date(l.at).toLocaleString('en-IN')}</span> · {l.by_name ?? '—'} · <b>{l.action}</b>{l.detail ? `: ${l.detail}` : ''}</li>)}</ul>
      </details>
      <p className="text-[11px] text-muted">Charges are the profit of the ticked bookings, sell − buy in USD (the rebate from the agent is not added on top); INR lines are converted at the RKS rate of each booking’s request date. Mailing the statement to the agent is done by hand.</p>
    </div>
  )
}

/* ── The limited view of a booking, opened from a statement ───────────────────────────────────────────────────────────── */
interface BView {
  ref: string; type: string; customer: string | null; shipper: string | null; consignee: string | null; notify: string | null; agent: string | null; pol: string | null; pod: string | null; fpod: string | null
  line: string | null; line_booking_no: string | null; vessel: string | null; voyage: string | null; etd: string | null; eta: string | null; mbl: string | null; hbl: string | null; on_hold: boolean; request_date: string
  fx_rate: number | null; fx_date: string | null; containers: { no: string | null; type: string | null }[]; rates: { type: string; currency: string; sell: number; buy: number; rebate: number; paid?: number | null; qty: number }[]
  sell_usd: number; buy_usd: number; rebate_usd: number; profit_usd: number
}
export function StatementBookingPage() {
  const { id, shipId } = useParams()
  const access = useAccess()
  const [v, setV] = useState<BView | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { void supabase.rpc('statement_booking_view', { p_ship: shipId }).then(({ data, error }) => { if (error) setErr(error.message); else setV(data as BView | null) }) }, [shipId])
  if (access.loaded && !access.can('soa.page.view')) return <Navigate to="/home" replace />
  if (err) return <p className="p-6 text-sm text-er">{err}</p>
  if (!v) return <Loading />
  const kv = (k: string, val: string | null | undefined) => <div key={k}><p className="text-[11px] text-muted">{k}</p><p className="text-sm">{val || '—'}</p></div>
  return (
    <div className="space-y-4">
      <BackLink to={`/soa/statement/${id}`} className="text-xs text-link hover:underline">← Back to the statement</BackLink>
      <h1 className="text-xl font-bold">{v.ref} <span className="text-sm font-normal text-muted">{v.type}{v.on_hold ? ' · ON HOLD' : ''}</span></h1>
      <p className="text-xs text-muted">Limited view for the statement: containers, overview and the agent’s buy, sell and rebate. <Link className="text-link hover:underline" to={`/freight/${shipId}`}>Open the full booking</Link> (for people with access).</p>
      <div className={`${card} grid gap-3 p-4 sm:grid-cols-3`}>
        {kv('Customer', v.customer)}{kv('Shipper', v.shipper)}{kv('Consignee', v.consignee)}{kv('Notify', v.notify)}{kv('Agent', v.agent)}{kv('Request date', fmtDate(v.request_date))}
        {kv('POL', v.pol)}{kv('POD', v.pod)}{kv('FPOD', v.fpod)}{kv('Line', v.line)}{kv('Line booking no.', v.line_booking_no)}{kv('Vessel / voyage', [v.vessel, v.voyage].filter(Boolean).join(' / '))}
        {kv('ETD', v.etd ? fmtDate(v.etd) : '')}{kv('ETA', v.eta ? fmtDate(v.eta) : '')}{kv('MBL', v.mbl)}{kv('HBL', v.hbl)}
      </div>
      <div className={`${card} p-4`}>
        <p className="mb-2 text-sm font-semibold">Containers ({v.containers.length})</p>
        <p className="text-sm">{v.containers.length ? v.containers.map((c) => `${c.no ?? '—'} (${c.type ?? '—'})`).join(', ') : 'No containers yet.'}</p>
      </div>
      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-left text-sm"><thead><tr className="border-b border-line"><th className={th}>Container type</th><th className={th}>Qty</th><th className={th}>Currency</th><th className={`${th} text-right`}>Sell / unit</th><th className={`${th} text-right`}>Buy / unit</th><th className={`${th} text-right`}>Payable to line / unit</th><th className={`${th} text-right`}>Rebate from agent / unit</th></tr></thead>
          <tbody>{v.rates.map((r) => <tr key={r.type} className="border-b border-line last:border-0"><td className="px-3 py-2">{r.type}</td><td className="px-3 py-2 font-mono">{r.qty}</td><td className="px-3 py-2">{r.currency}</td><td className="px-3 py-2 text-right font-mono amt-sell">{money(Number(r.sell))}</td><td className="px-3 py-2 text-right font-mono amt-buy">{money(Number(r.buy))}</td><td className="px-3 py-2 text-right font-mono">{r.paid === null || r.paid === undefined ? '—' : money(Number(r.paid))}</td><td className="px-3 py-2 text-right font-mono amt-rebate">{money(Number(r.rebate))}</td></tr>)}
            {v.rates.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-xs text-muted">No agent rates saved on this booking.</td></tr>}</tbody></table>
        <div className="flex flex-wrap gap-6 border-t border-line px-4 py-3 text-sm"><span>Sell <b className="font-mono amt-sell">USD {money(Number(v.sell_usd))}</b></span><span>Buy <b className="font-mono amt-buy">USD {money(Number(v.buy_usd))}</b></span><span>Rebate from agent <b className="font-mono amt-rebate">USD {money(Number(v.rebate_usd))}</b></span><span>Profit <b className={`font-mono ${profitTone(v.profit_usd)}`}>USD {money(Number(v.profit_usd))}</b></span>{v.fx_rate && <span className="text-xs text-muted">INR at {money(Number(v.fx_rate))} per USD ({v.fx_date})</span>}</div>
      </div>
    </div>
  )
}

/* ── A chip on the booking page (Admin only): which statements it is in, and whether it changed since ─────────────────── */
export function StatementChip({ shipmentId }: { shipmentId: string | undefined }) {
  const maySoa = useAccess().can('soa.page.view')
  const [flags, setFlags] = useState<{ id: string; number: string | null; status: string; changed: boolean }[]>([])
  useEffect(() => {
    if (!shipmentId || !maySoa) return
    void supabase.rpc('statement_booking_flags', { p_ship: shipmentId }).then(({ data }) => setFlags((data as typeof flags | null) ?? []))
  }, [shipmentId, maySoa])
  if (!flags.length) return null
  return <>{flags.map((f) => <Link key={f.id} to={`/soa/statement/${f.id}`} className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${f.changed ? 'border-wa/50 bg-was text-wa' : 'border-line bg-surface text-heading'}`}>{f.number ?? 'SOA draft'}{f.changed ? ' · Changed since SOA' : ''}</Link>)}</>
}
