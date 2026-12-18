import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { Button } from '../../ui/Button'
import { Loading } from '../../ui/Loading'
import { useAccess } from '../../../lib/access'
import { fmtDate } from '../../../lib/dates'
import { monthTitle } from '../../../lib/soa'
import { PageHeader } from '../../ui/PageHeader'
import { amountIn, AdminTag, LockPage, thCls, useIsAdmin } from '../shared'
import { Stepper } from './Stepper'
import { STEPS, STEP_TONE, agentStep, type Step } from './soaSteps'

/**
 * SOA option B, the statement page for one party (agent or customer). Admin only.
 * Agent: one row per month with the five-step stepper. Lines are matched against the agent's own SOA upload on the month page; Approve is the
 * Finalise button there (the Admin approval gate); Mark as sent is here; Settled is Complete on the month page.
 * Customer: months are built from issued Tax Invoices and invoice_receipts. Each step is one press, in order. A4 PDF prints the open month.
 */
export function PartyStatement() {
  const { kind, id } = useParams()
  const admin = useIsAdmin()
  const access = useAccess()
  const allowed = admin || access.can('soa.page.view')
  if (!allowed) return <LockPage title="SOA" what="SOA" />
  return kind === 'agent' ? <AgentStatement id={id ?? ''} /> : <CustomerStatement id={id ?? ''} />
}

const Head = ({ title, sub }: { title: string; sub: string }) => (
  <div>
    <Link to="/soa" className="text-[12px] text-link hover:underline">← All statements</Link>
    <div className="mt-1"><PageHeader title={title} subtitle={sub} tag={<AdminTag />} /></div>
  </div>
)

/* ── Agent ─────────────────────────────────────────────────────────────── */
interface M { id: string; month: string; status: string; currency: string; net_payable: number | null; sent_at: string | null; sent_by: string | null; finalised_by: string | null; completed_at: string | null }
function AgentStatement({ id }: { id: string }) {
  const [name, setName] = useState('')
  const [months, setMonths] = useState<M[] | null>(null)
  const [stat, setStat] = useState<Map<string, { n: number; un: number }>>(new Map())
  const [msg, setMsg] = useState('')
  const [ym, setYm] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7))

  const load = useCallback(async () => {
    const [{ data: a }, { data: m }] = await Promise.all([
      supabase.from('agents').select('name').eq('id', id).maybeSingle(),
      supabase.from('soa_months').select('id, month, status, currency, net_payable, sent_at, sent_by, finalised_by, completed_at').eq('agent_id', id).order('month', { ascending: false }),
    ])
    setName((a as { name: string } | null)?.name ?? 'Agent')
    const ms = (m as unknown as M[]) ?? []
    setMonths(ms)
    const per = new Map<string, { n: number; un: number }>()
    if (ms.length) {
      const { data: ls } = await supabase.from('soa_lines').select('month_id, status, overhead, accepted').in('month_id', ms.map((x) => x.id)).limit(50000)
      for (const l of (ls as { month_id: string; status: string; overhead: boolean; accepted: boolean }[]) ?? []) {
        const p = per.get(l.month_id) ?? { n: 0, un: 0 }; p.n++; if (l.status === 'Not matched' && !l.overhead && !l.accepted) p.un++; per.set(l.month_id, p)
      }
    }
    setStat(per)
  }, [id])
  useEffect(() => { void load() }, [load])

  const open = async () => {
    setMsg('')
    const { error } = await supabase.rpc('soa_open', { p_agent: id, p_month: `${ym}-01` })
    setMsg(error ? error.message : `${monthTitle(ym)} opened.`)
    if (!error) await load()
  }
  const sent = async (m: M) => {
    const note = window.prompt('Note for the record (optional): how or to whom was it sent?') ?? ''
    const { error } = await supabase.rpc('soa_mark_sent', { p_month: m.id, p_note: note })
    setMsg(error ? error.message : 'Marked as sent.')
    await load()
  }
  if (!months) return <Loading />
  return (
    <div className="space-y-4" data-testid="soa-agent-statement">
      <Head title={name} sub="Agent statement of account, USD. Admin only." />
      <div className="flex flex-wrap items-end gap-2 rounded-card border border-border bg-surface px-4 py-3">
        <label className="text-[11px] uppercase tracking-wide text-text-muted">New month<input type="month" value={ym} onChange={(e) => setYm(e.target.value)} className="mt-1 block rounded-input border border-border bg-surface px-3 py-1.5 text-[13px] text-text" /></label>
        <Button size="sm" onClick={() => void open()}>Open month</Button>
        {msg && <span className="text-[12px] text-text">{msg}</span>}
      </div>
      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full text-[12px]">
          <thead><tr className="bg-surface-head"><th className={thCls}>Month</th><th className={thCls}>Step</th><th className={`${thCls} text-right`}>Lines</th><th className={`${thCls} text-right`}>Not matched</th><th className={`${thCls} text-right`}>Net payable</th><th className={thCls}>Record</th><th className={thCls} /></tr></thead>
          <tbody>
            {months.map((m) => {
              const s = stat.get(m.id) ?? { n: 0, un: 0 }
              const step = agentStep(m, s.un, s.n)
              const ymm = m.month.slice(0, 7)
              return (
                <tr key={m.id} className="h-12 border-t border-border">
                  <td className="px-3 text-text">{monthTitle(ymm)}</td>
                  <td className="px-3"><Stepper step={step} /></td>
                  <td className="px-3 text-right font-mono text-text-2">{s.n}</td>
                  <td className={`px-3 text-right font-mono ${s.un ? 'text-danger' : 'text-text-2'}`}>{s.un}</td>
                  <td className="px-3 text-right font-mono text-text">{m.net_payable === null ? '—' : amountIn('USD', m.net_payable)}</td>
                  <td className="px-3 text-text-muted">{step === 'Sent' && m.sent_by ? `Sent by ${m.sent_by}, ${fmtDate(m.sent_at)}` : m.finalised_by && step !== 'Draft' && step !== 'Matched' ? `Approved by ${m.finalised_by}` : ''}</td>
                  <td className="px-3 text-right">
                    <div className="flex justify-end gap-2">
                      {step === 'Approved' && <Button size="sm" onClick={() => void sent(m)}>Mark as sent</Button>}
                      <Link className="rounded-btn border border-border px-2.5 py-1 text-[12px] text-text hover:bg-accent-tint" to={`/soa/${id}/${ymm}`}>{step === 'Draft' || step === 'Matched' ? 'Match lines' : 'Open · A4 PDF'}</Link>
                    </div>
                  </td>
                </tr>
              )
            })}
            {months.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-text-muted">No month opened for this agent yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-text-muted">Matched: every line agrees with the agent’s upload or is accepted with a reason. Approved: you finalised it on the month page. Settled: the payment receipt is in and you pressed Complete.</p>
    </div>
  )
}

/* ── Customer ──────────────────────────────────────────────────────────── */
interface Inv { id: string; erp_ref: string | null; invoice_no: string | null; invoice_date: string; currency: string; grand_total: number | null; status: string; doc_kind: string }
interface Rec { invoice_id: string; received_on: string; amount: number; tds_amount: number }
interface CMonth { month: string; status: Step; currency: string }
function CustomerStatement({ id }: { id: string }) {
  const [name, setName] = useState('')
  const [inv, setInv] = useState<Inv[] | null>(null)
  const [rec, setRec] = useState<Rec[]>([])
  const [cm, setCm] = useState<CMonth[]>([])
  const [cur, setCur] = useState<'INR' | 'USD'>('INR')
  const [openYm, setOpenYm] = useState<string | null>(null)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [{ data: p }, { data: i }, { data: c }] = await Promise.all([
      supabase.from('parties').select('display_name').eq('id', id).maybeSingle(),
      supabase.from('invoices').select('id, erp_ref, invoice_no, invoice_date, currency, grand_total, status, doc_kind').eq('party_id', id).eq('type', 'AR').in('doc_kind', ['Tax Invoice', 'Debit Note']).not('status', 'in', '("Cancelled","Void","Draft")').eq('is_test', false).is('deleted_at', null).order('invoice_date'),
      supabase.from('soa_customer_months').select('month, status, currency').eq('party_id', id),
    ])
    setName((p as { display_name: string } | null)?.display_name ?? 'Customer')
    const list = (i as unknown as Inv[]) ?? []
    setInv(list)
    setCm((c as unknown as CMonth[]) ?? [])
    if (list.length) {
      const { data: r } = await supabase.from('invoice_receipts').select('invoice_id, received_on, amount, tds_amount').in('invoice_id', list.map((x) => x.id)).is('voided_at', null)
      setRec((r as Rec[]) ?? [])
    } else setRec([])
  }, [id])
  useEffect(() => { void load() }, [load])

  const months = useMemo(() => {
    const mine = (inv ?? []).filter((i) => i.currency === cur)
    const set = new Set<string>([...mine.map((i) => i.invoice_date.slice(0, 7)), ...rec.filter((r) => mine.some((i) => i.id === r.invoice_id)).map((r) => r.received_on.slice(0, 7))])
    const ids = new Set(mine.map((i) => i.id))
    const yms = [...set].sort()
    let run = 0
    const out = yms.map((ym) => {
      const raised = mine.filter((i) => i.invoice_date.startsWith(ym)).reduce((a, i) => a + Number(i.grand_total ?? 0), 0)
      const got = rec.filter((r) => ids.has(r.invoice_id) && r.received_on.startsWith(ym)).reduce((a, r) => a + Number(r.amount) + Number(r.tds_amount), 0)
      const opening = run
      run = run + raised - got
      const step: Step = cm.find((c) => c.month.slice(0, 7) === ym && c.currency === cur)?.status ?? 'Draft'
      return { ym, opening, raised, got, closing: run, step }
    })
    return out.reverse()
  }, [inv, rec, cm, cur])

  const next = async (ym: string, to: Step) => {
    setMsg('')
    const note = to === 'Sent' ? (window.prompt('Note for the record (optional): how or to whom was it sent?') ?? '') : null
    const { error } = await supabase.rpc('soa_customer_step', { p_party: id, p_month: `${ym}-01`, p_currency: cur, p_to: to, p_note: note })
    setMsg(error ? error.message : `${monthTitle(ym)}: ${to}.`)
    await load()
  }
  const detail = (ym: string) => {
    const mine = (inv ?? []).filter((i) => i.currency === cur && i.invoice_date.slice(0, 7) <= ym)
    return mine.map((i) => {
      const got = rec.filter((r) => r.invoice_id === i.id && r.received_on.slice(0, 7) <= ym).reduce((a, r) => a + Number(r.amount) + Number(r.tds_amount), 0)
      return { i, got, bal: Number(i.grand_total ?? 0) - got }
    }).filter((x) => x.bal > 0.005 || x.i.invoice_date.startsWith(ym))
  }
  const print = (ym: string) => {
    const rows = detail(ym)
    const w = window.open('', '_blank')
    if (!w) { setMsg('Allow pop-ups to open the A4 statement.'); return }
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string)
    w.document.write(`<!doctype html><title>${esc(name)} ${ym}</title><style>@page{size:A4;margin:16mm}body{font:12px/1.5 system-ui,sans-serif;color:black}h1{font-size:18px;margin:0}table{border-collapse:collapse;width:100%;margin-top:14px}th,td{border-bottom:1px solid silver;padding:6px 8px;text-align:left}td.r,th.r{text-align:right;font-variant-numeric:tabular-nums}body{overflow-wrap:anywhere}td.r,th.r{overflow-wrap:normal;white-space:nowrap}</style>
<h1>Statement of account</h1><p>${esc(name)} · ${monthTitle(ym)} · ${cur}</p>
<table><tr><th>Invoice</th><th>Date</th><th class="r">Amount</th><th class="r">Received</th><th class="r">Balance</th></tr>${rows.map((r) => `<tr><td>${esc(r.i.erp_ref ?? r.i.invoice_no ?? '')}</td><td>${fmtDate(r.i.invoice_date)}</td><td class="r">${amountIn(cur, r.i.grand_total)}</td><td class="r">${amountIn(cur, r.got)}</td><td class="r">${amountIn(cur, r.bal)}</td></tr>`).join('')}
<tr><th colspan="4">Closing balance</th><th class="r">${amountIn(cur, rows.reduce((a, r) => a + r.bal, 0))}</th></tr></table><script>window.onload=()=>window.print()</script>`)
    w.document.close()
  }
  if (!inv) return <Loading />
  const nextOf = (s: Step): Step | null => STEPS[STEPS.indexOf(s) + 1] ?? null
  const label: Record<string, string> = { Matched: 'Mark matched', Approved: 'Approve', Sent: 'Mark as sent', Settled: 'Mark settled' }

  return (
    <div className="space-y-4" data-testid="soa-customer-statement">
      <Head title={name} sub="Customer statement of account, from issued Tax Invoices and receipts. Admin only." />
      <div className="flex items-center gap-2">
        {(['INR', 'USD'] as const).map((c) => <button key={c} onClick={() => setCur(c)} className={`rounded px-3 py-1.5 text-[13px] font-medium ${cur === c ? 'bg-accent-tint text-accent' : 'text-text-muted hover:bg-accent-tint'}`}>{c}</button>)}
        {msg && <span className="ml-2 text-[12px] text-text">{msg}</span>}
      </div>
      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full text-[12px]">
          <thead><tr className="bg-surface-head"><th className={thCls}>Month</th><th className={thCls}>Step</th><th className={`${thCls} text-right`}>Opening</th><th className={`${thCls} text-right`}>Invoiced</th><th className={`${thCls} text-right`}>Received</th><th className={`${thCls} text-right`}>Closing</th><th className={thCls} /></tr></thead>
          <tbody>
            {months.map((m) => {
              const n = nextOf(m.step)
              return (
                <>
                  <tr key={m.ym} className="h-12 border-t border-border">
                    <td className="px-3"><button className="text-link hover:underline" onClick={() => setOpenYm(openYm === m.ym ? null : m.ym)}>{monthTitle(m.ym)}</button></td>
                    <td className="px-3"><Stepper step={m.step} /></td>
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(cur, m.opening, 0)}</td>
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(cur, m.raised, 0)}</td>
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(cur, m.got, 0)}</td>
                    <td className="px-3 text-right font-mono text-text">{amountIn(cur, m.closing, 0)}</td>
                    <td className="px-3 text-right"><div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => print(m.ym)}>A4 PDF</Button>
                      {n && <Button size="sm" onClick={() => void next(m.ym, n)}>{label[n]}</Button>}
                    </div></td>
                  </tr>
                  {openYm === m.ym && (
                    <tr key={m.ym + 'd'} className="border-t border-border bg-surface-head"><td colSpan={7} className="px-4 py-3">
                      <table className="w-full text-[12px]"><thead><tr><th className={thCls}>Invoice</th><th className={thCls}>Date</th><th className={`${thCls} text-right`}>Amount</th><th className={`${thCls} text-right`}>Received</th><th className={`${thCls} text-right`}>Balance</th><th className={thCls}>Matched</th></tr></thead>
                        <tbody>{detail(m.ym).map((r) => <tr key={r.i.id} className="h-9 border-t border-border"><td className="px-3 font-mono text-text">{r.i.erp_ref ?? r.i.invoice_no}</td><td className="px-3 text-text-2">{fmtDate(r.i.invoice_date)}</td><td className="px-3 text-right font-mono">{amountIn(cur, r.i.grand_total, 0)}</td><td className="px-3 text-right font-mono">{amountIn(cur, r.got, 0)}</td><td className="px-3 text-right font-mono">{amountIn(cur, r.bal, 0)}</td><td className="px-3"><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${r.bal <= 0.005 ? STEP_TONE.Settled : STEP_TONE.Draft}`}>{r.bal <= 0.005 ? 'Paid' : 'Open'}</span></td></tr>)}</tbody></table>
                    </td></tr>
                  )}
                </>
              )
            })}
            {months.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-text-muted">No issued invoice in {cur} for this customer.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
