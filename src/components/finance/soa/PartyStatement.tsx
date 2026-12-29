import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { Button } from '../../ui/Button'
import { Loading } from '../../ui/Loading'
import { useAccess } from '../../../lib/access'
import { fmtDate } from '../../../lib/dates'
import { monthTitle } from '../../../lib/soa'
import { soaDetail, soaMonths, soaWord, type SoaDoc, type SoaReceipt } from '../../../lib/customerSoa'
import { PageHeader } from '../../ui/PageHeader'
import { amountIn, AdminTag, LockPage, thCls, useIsAdmin } from '../shared'
import { Stepper } from './Stepper'
import { STEPS, STEP_TONE, type Step } from './soaSteps'
import { CountUp } from '../../ui/motionKit'

/**
 * SOA option B, the statement page for one party (agent or customer). Admin only.
 * Agent: opens the agent panel on the SOA page (design B, 20 Dec).
 * Finalise button there (the Admin approval gate); Mark as sent is here; Settled is Complete on the month page.
 * Customer: months are built from issued Tax Invoices, Debit and Credit Notes and invoice_receipts. Each step is one press, in order. A4 PDF prints the open month.
 */
export function PartyStatement() {
  const { kind, id } = useParams()
  const admin = useIsAdmin()
  const access = useAccess()
  const allowed = admin || access.can('soa.page.view')
  if (!allowed) return <LockPage title="SOA" what="SOA" />
  // 20 Dec (design B): an agent's statement is the panel on the SOA page; old links open it there
  return kind === 'agent' ? <Navigate to={`/soa?party=${encodeURIComponent(id ?? '')}`} replace /> : <CustomerStatement id={id ?? ''} />
}

const Head = ({ title, sub }: { title: string; sub: string }) => (
  <div>
    <Link to="/soa" className="text-[12px] text-link hover:underline">← All statements</Link>
    <div className="mt-1"><PageHeader title={title} subtitle={sub} tag={<AdminTag />} /></div>
  </div>
)

/* ── Customer ──────────────────────────────────────────────────────────── */
interface CMonth { month: string; status: Step; currency: string }
/** Also shown inside the SOA page's customer panel (embedded: no back link or page title). */
export function CustomerStatement({ id, embedded }: { id: string; embedded?: boolean }) {
  const [name, setName] = useState('')
  const [inv, setInv] = useState<SoaDoc[] | null>(null)
  const [rec, setRec] = useState<SoaReceipt[]>([])
  const [cm, setCm] = useState<CMonth[]>([])
  const [cur, setCur] = useState<'INR' | 'USD'>('INR')
  const [openYm, setOpenYm] = useState<string | null>(null)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const [{ data: p }, { data: i }, { data: c }] = await Promise.all([
      supabase.from('parties').select('display_name').eq('id', id).maybeSingle(),
      supabase.from('invoices').select('id, erp_ref, invoice_no, invoice_date, currency, grand_total, status, doc_kind, against_invoice_id').eq('party_id', id).eq('type', 'AR').in('doc_kind', ['Tax Invoice', 'Debit Note', 'Credit Note']).not('status', 'in', '("Cancelled","Void","Draft")').eq('is_test', false).is('deleted_at', null).order('invoice_date'),
      supabase.from('soa_customer_months').select('month, status, currency').eq('party_id', id),
    ])
    setName((p as { display_name: string } | null)?.display_name ?? 'Customer')
    const list = (i as unknown as SoaDoc[]) ?? []
    setInv(list)
    setCm((c as unknown as CMonth[]) ?? [])
    if (list.length) {
      const { data: r } = await supabase.from('invoice_receipts').select('invoice_id, received_on, amount, tds_amount, round_off').in('invoice_id', list.map((x) => x.id)).is('voided_at', null)
      setRec((r as SoaReceipt[]) ?? [])
    } else setRec([])
  }, [id])
  useEffect(() => { void load() }, [load])

  const months = useMemo(() => soaMonths(inv ?? [], rec, cur).map((m) => ({ ...m, step: (cm.find((c) => c.month.slice(0, 7) === m.ym && c.currency === cur)?.status ?? 'Draft') as Step })), [inv, rec, cm, cur])
  const credits = months.some((m) => m.credited > 0) // the column shows once there is a credit note

  const next = async (ym: string, to: Step) => {
    setMsg('')
    const note = to === 'Sent' ? (window.prompt('Note for the record (optional): how or to whom was it sent?') ?? '') : null
    const { error } = await supabase.rpc('soa_customer_step', { p_party: id, p_month: `${ym}-01`, p_currency: cur, p_to: to, p_note: note })
    setMsg(error ? error.message : `${monthTitle(ym)}: ${to}.`)
    await load()
  }
  const detail = (ym: string) => soaDetail(inv ?? [], rec, cur, ym)
  const print = (ym: string) => {
    const rows = detail(ym)
    const w = window.open('', '_blank')
    if (!w) { setMsg('Allow pop-ups to open the A4 statement.'); return }
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string)
    w.document.write(`<!doctype html><title>${esc(name)} ${ym}</title><style>@page{size:A4;margin:16mm}body{font:12px/1.5 system-ui,sans-serif;color:black}h1{font-size:18px;margin:0}table{border-collapse:collapse;width:100%;margin-top:14px}th,td{border-bottom:1px solid silver;padding:6px 8px;text-align:left}td.r,th.r{text-align:right;font-variant-numeric:tabular-nums}body{overflow-wrap:anywhere}td.r,th.r{overflow-wrap:normal;white-space:nowrap}</style>
<h1>Statement of account</h1><p>${esc(name)} · ${monthTitle(ym)} · ${cur}</p>
<table><tr><th>Invoice</th><th>Date</th><th class="r">Amount</th><th class="r">Received</th><th class="r">Balance</th></tr>${rows.map((r) => `<tr><td>${r.i.doc_kind === 'Tax Invoice' ? '' : esc(r.i.doc_kind) + ' '}${esc(r.i.erp_ref ?? r.i.invoice_no ?? '')}</td><td>${fmtDate(r.i.invoice_date)}</td><td class="r">${amountIn(cur, r.amount)}</td><td class="r">${amountIn(cur, r.got)}</td><td class="r">${amountIn(cur, r.bal)}</td></tr>`).join('')}
<tr><th colspan="4">Closing balance</th><th class="r">${amountIn(cur, rows.reduce((a, r) => a + r.bal, 0))}</th></tr></table><script>window.onload=()=>window.print()</script>`)
    w.document.close()
  }
  if (!inv) return <Loading />
  const nextOf = (s: Step): Step | null => STEPS[STEPS.indexOf(s) + 1] ?? null
  const label: Record<string, string> = { Matched: 'Mark matched', Approved: 'Approve', Sent: 'Mark as sent', Settled: 'Mark settled' }

  return (
    <div className="space-y-4" data-testid="soa-customer-statement">
      {embedded
        ? <div><h2 className="text-[18px] font-semibold text-text">{name}</h2><p className="mt-0.5 text-[12.5px] text-text-muted">Customer statement of account, from issued tax invoices, credit and debit notes and receipts</p></div>
        : <Head title={name} sub="Customer statement of account, from issued Tax Invoices, credit and debit notes and receipts. Admin only." />}
      <div className="flex items-center gap-2">
        {(['INR', 'USD'] as const).map((c) => <button key={c} onClick={() => setCur(c)} className={`rounded px-3 py-1.5 text-[13px] font-medium ${cur === c ? 'bg-accent-tint text-accent' : 'text-text-muted hover:bg-accent-tint'}`}>{c}</button>)}
        {msg && <span className="ml-2 text-[12px] text-text">{msg}</span>}
      </div>
      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full text-[12px]">
          <thead><tr className="bg-surface-head"><th className={thCls}>Month</th><th className={thCls}>Step</th><th className={`${thCls} text-right`}>Opening</th><th className={`${thCls} text-right`}>Invoiced</th>{credits && <th className={`${thCls} text-right`}>Credit notes</th>}<th className={`${thCls} text-right`}>Received</th><th className={`${thCls} text-right`}>Closing</th><th className={thCls} /></tr></thead>
          <tbody>
            {months.map((m, mi) => {
              const n = nextOf(m.step)
              return (
                <>
                  <tr key={m.ym} className="h-12 border-t border-border">
                    <td className="px-3"><button className="text-link hover:underline" onClick={() => setOpenYm(openYm === m.ym ? null : m.ym)}>{monthTitle(m.ym)}</button></td>
                    <td className="px-3"><Stepper step={m.step} /></td>
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(cur, m.opening, 0)}</td>
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(cur, m.raised, 0)}</td>
                    {credits && <td className="px-3 text-right font-mono text-text-2">{m.credited > 0 ? amountIn(cur, -m.credited, 0) : '—'}</td>}
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(cur, m.got, 0)}</td>
                    {/* RKS animation 52: the closing balance counts up (first 15 months only) */}
                    <td className="px-3 text-right font-mono text-text">{mi < 15 ? <CountUp key={cur} value={amountIn(cur, m.closing, 0)} /> : amountIn(cur, m.closing, 0)}</td>
                    <td className="px-3 text-right"><div className="flex justify-end gap-2">
                      <Button size="sm" variant="secondary" onClick={() => print(m.ym)}>A4 PDF</Button>
                      {n && <Button size="sm" onClick={() => void next(m.ym, n)}>{label[n]}</Button>}
                    </div></td>
                  </tr>
                  {openYm === m.ym && (
                    <tr key={m.ym + 'd'} className="border-t border-border bg-surface-head"><td colSpan={credits ? 8 : 7} className="px-4 py-3">
                      {/* 52: the month's invoices rise in when the month is opened */}
                      <table className="m-rise w-full text-[12px]"><thead><tr><th className={thCls}>Invoice</th><th className={thCls}>Date</th><th className={`${thCls} text-right`}>Amount</th><th className={`${thCls} text-right`}>Received</th><th className={`${thCls} text-right`}>Balance</th><th className={thCls}>Matched</th></tr></thead>
                        <tbody>{detail(m.ym).map((r) => <tr key={r.i.id} className="h-9 border-t border-border"><td className="px-3 font-mono text-text">{r.i.erp_ref ?? r.i.invoice_no}{r.i.doc_kind !== 'Tax Invoice' && <span className="ml-2 font-sans text-text-muted">{r.i.doc_kind}</span>}</td><td className="px-3 text-text-2">{fmtDate(r.i.invoice_date)}</td><td className="px-3 text-right font-mono">{amountIn(cur, r.amount, 0)}</td><td className="px-3 text-right font-mono">{amountIn(cur, r.got, 0)}</td><td className="px-3 text-right font-mono">{amountIn(cur, r.bal, 0)}</td><td className="px-3"><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${soaWord(r) === 'Open' ? STEP_TONE.Draft : STEP_TONE.Settled}`}>{soaWord(r)}</span></td></tr>)}</tbody></table>
                    </td></tr>
                  )}
                </>
              )
            })}
            {months.length === 0 && <tr><td colSpan={credits ? 8 : 7} className="px-4 py-8 text-center text-text-muted">No issued invoice in {cur} for this customer.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
