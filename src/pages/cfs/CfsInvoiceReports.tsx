import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useRows, daysBetween, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { Chip, ExportBar, Pills, Table, Td, Tr } from '../../components/cfs/ui'
import type { Inv, Note_ } from './CfsBilling'
import { useBackState } from '../../lib/backState'
import { tdsWord } from '../../components/cfs/FxTds'
import { useTdsPending } from '../../lib/cfs/tds'

interface Rc { id: string; invoice_id: string; received_on: string; mode: string; reference: string | null; amount: number; tds_amount: number; tds_letter_path: string | null; voided_at: string | null; created_by_name: string | null }
export type View = 'status' | 'outstanding' | 'received' | 'tds_pending' | 'tds' | 'none'
const VIEWS: { key: View; label: string }[] = [
  { key: 'status', label: 'Invoice status' }, { key: 'outstanding', label: 'Outstanding payments' }, { key: 'received', label: 'Payments received' },
  { key: 'tds_pending', label: 'TDS declaration pending' }, { key: 'tds', label: 'With / without TDS' }, { key: 'none', label: 'No payment received' },
]

/** The six RKS invoice reports (RksInvoiceReports) for Fedrex: same views, from Fedrex invoices, approved notes and receipts. */
export function FxInvoiceReports({ invs, notes, view, setView }: { invs: Inv[]; notes: Note_[]; view: View; setView: (v: View) => void }) {
  const nav = useNavigate()
  const rc = useRows<Rc>('cfs_receipts', { order: 'received_on', limit: 10000 })
  const pend = useTdsPending(rc.rows)
  const [from, setFrom] = useBackState('fx-inv-reports.from', ''); const [to, setTo] = useBackState('fx-inv-reports.to', '')
  const live = rc.rows.filter((r) => !r.voided_at && invs.some((i) => i.id === r.invoice_id))
  const credit = (id: string) => notes.filter((n) => n.invoice_id === id && n.status === 'approved').reduce((s, n) => s + (n.kind === 'credit' ? 1 : -1) * ((n.total ?? 0) > 0 ? Number(n.total) : n.amount + n.gst), 0)
  const due = (i: Inv) => (i.status !== 'issued' ? 0 : Math.max(0, i.total - i.paid_amount - credit(i.id)))
  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to)
  const issued = invs.filter((i) => i.status === 'issued' && inRange(i.invoice_date))
  const tdsOf = (id: string) => live.filter((r) => r.invoice_id === id).reduce((s, r) => s + Number(r.tds_amount), 0)
  const stateOf = (i: Inv) => i.status === 'cancelled' ? 'Cancelled' : i.status === 'draft' ? 'Proforma' : due(i) < 0.5 ? 'Paid' : i.paid_amount > 0 ? 'Part paid' : 'Unpaid'
  const no = (id: string) => invs.find((i) => i.id === id)

  const data = useMemo((): { head: string[]; rows: { id: string; cells: (string | number)[] }[] } => {
    const age = (i: Inv) => daysBetween(i.invoice_date, todayIso()) ?? 0
    switch (view) {
      case 'status': return { head: ['Invoice', 'Date', 'CFS', 'Customer', 'Total', 'Received', 'Due', 'Status'], rows: invs.filter((i) => inRange(i.invoice_date)).map((i) => ({ id: i.id, cells: [i.invoice_no, fmtDate(i.invoice_date), i.partner_code, i.customer_name, i.total, i.paid_amount, due(i), stateOf(i)] })) }
      case 'outstanding': return { head: ['Invoice', 'Date', 'Customer', 'Due date', 'Days', 'Total', 'Due'], rows: issued.filter((i) => due(i) >= 0.5).sort((a, b) => age(b) - age(a)).map((i) => ({ id: i.id, cells: [i.invoice_no, fmtDate(i.invoice_date), i.customer_name, fmtDate(i.due_date ?? null), age(i), i.total, due(i)] })) }
      case 'received': return { head: ['Date', 'Invoice', 'Customer', 'Mode', 'UTR / cheque', 'Amount', 'TDS'], rows: live.filter((r) => inRange(r.received_on)).map((r) => ({ id: r.invoice_id, cells: [fmtDate(r.received_on), no(r.invoice_id)?.invoice_no ?? '', no(r.invoice_id)?.customer_name ?? '', r.mode, r.reference ?? '', Number(r.amount), r.tds_amount ? Number(r.tds_amount) : ''] })) }
      case 'tds_pending': return { head: ['Invoice', 'Date', 'Customer', 'TDS', 'Declaration due', 'Status'], rows: pend.rows.filter((r) => { const i = no(r.id); return i && inRange(i.invoice_date) }).map((r) => ({ id: r.id, cells: [r.no, fmtDate(no(r.id)!.invoice_date), r.customer, Number(r.tds), r.due ? fmtDate(r.due) : 'After the tax invoice', r.due ? tdsWord(r) : 'Proforma'] })) }
      case 'tds': return { head: ['Invoice', 'Date', 'Customer', 'Taxable', 'Received', 'TDS', 'TDS %'], rows: issued.filter((i) => i.paid_amount > 0).map((i) => { const t = tdsOf(i.id); return { id: i.id, cells: [i.invoice_no, fmtDate(i.invoice_date), i.customer_name, i.subtotal, i.paid_amount - t, t ? t : 'Without TDS', t && i.subtotal ? `${Math.round((t / i.subtotal) * 1000) / 10}%` : ''] } }) }
      case 'none': return { head: ['Invoice', 'Date', 'Customer', 'Days', 'Total'], rows: issued.filter((i) => i.paid_amount <= 0 && due(i) >= 0.5).sort((a, b) => age(b) - age(a)).map((i) => ({ id: i.id, cells: [i.invoice_no, fmtDate(i.invoice_date), i.customer_name, age(i), i.total] })) }
    }
  }, [view, invs, notes, rc.rows, pend.rows, from, to]) // eslint-disable-line react-hooks/exhaustive-deps

  const money = (h: string) => ['Total', 'Received', 'Due', 'Amount', 'TDS', 'Taxable'].includes(h)
  return (
    <>
      <Pills value={view} onChange={setView} items={VIEWS} />
      <div className="mb-3 flex flex-wrap items-center gap-3 text-[13px] text-mut">
        <label className="flex items-center gap-1">From <input type="date" className="rounded-[8px] border border-line bg-transparent px-2 py-1" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-1">To <input type="date" className="rounded-[8px] border border-line bg-transparent px-2 py-1" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <span className="ml-auto flex gap-2"><ExportBar name={`fedrex-${view}`} headers={data.head} rows={data.rows.map((r) => r.cells)} money={data.head.flatMap((h, i) => (money(h) ? [i] : []))} /></span>
      </div>
      {view === 'tds_pending' && <p className="mb-2 text-[12.5px] text-mut">Payments where the customer cut TDS and no TDS declaration has come yet. It is due 3 days after the tax invoice; after that the customer’s next tax invoice waits.</p>}
      <Table head={data.head} loading={rc.loading} empty="Nothing in this report.">
        {data.rows.map((r, k) => <Tr key={k} onClick={() => nav(`/cfs/invoices/${r.id}`)}>{r.cells.map((c, i) => <Td key={i} right={money(data.head[i]) || typeof c === 'number'} bold={i === 0}>{data.head[i] === 'Status' ? <Chip tone={c === 'Paid' ? 'green' : c === 'Cancelled' || String(c).endsWith(' late') ? 'red' : c === 'Proforma' ? 'gray' : 'amber'}>{c}</Chip> : typeof c === 'number' && money(data.head[i]) ? inr(c) : c}</Td>)}</Tr>)}
      </Table>
    </>
  )
}
