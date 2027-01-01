import { tillDates, tillTone, useStorageTill } from '../../../lib/cfs/storageTill'
import { useHasBl } from '../../../lib/cfs/blFirst'
import { useBillLinks } from '../../../lib/cfs/billSales'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { uploadProblem } from '../../../lib/uploadRules'
import { BillUpload } from '../../../components/cfs/FxPurchase'
import { isBlFile, isEdiFile } from '../../../lib/cfs/mail'
import { Link } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { toast } from '../../../components/ui/Toast'
import { askText } from '../../../components/ui/askText'
import { Button } from '../../../components/ui/Button'
import { fmtDate, fmtDT, freeDays, inr, todayIso, type Container, type JobOrder } from '../../../lib/cfs/core'
import { summary, type LcStep } from '../../../lib/cfs/lifecycle'
import { Area, Card, Chip,  Input,  Note, Select, Table, Td, Tr, useCan } from '../../../components/cfs/ui'
import { billCounts, billDue, billLeft, billNet, billStands, SMALL, toReceive } from '../../../lib/cfs/money'
import { FxPaidSidebar, PAID_GREEN } from '../../../components/cfs/FxPaidSidebar'
import type { JoBill, JoInvoice, Receipt } from './data'

const Fact = ({ l, v }: { l: string; v: ReactNode }) => (
  <div className="min-w-0"><p className="text-[12px] text-mut">{l}</p><p className="mt-0.5 truncate text-[13.5px] font-medium text-ink">{v === null || v === undefined || v === '' ? <span className="text-mut">—</span> : v}</p></div>
)

// ------------------------------------------------------------------------------------------------------------------ Overview
/** Overview (RKS OverviewCards): next step with its due date, containers and free days, documents count, parties, vessel, money (Admin). */
export function OverviewTab({ jo, cs, steps, invoices, bills, files, admin, profit: seesProfit, other, go }: {
  jo: JobOrder; cs: Container[]; steps: LcStep[]; invoices: JoInvoice[]; bills: JoBill[]; files: { kind: string }[]; admin: boolean; /** may see profit (SQL 3928) */ profit: boolean; /** other billing, only with profit */ other: number; go: (tab: string) => void
}) {
  const sum = summary(steps)
  const today = todayIso(); const till = useStorageTill(jo.id, invoices)
  const nx = sum.current
  const docs: [string, boolean][] = [['BL copy', files.some((x) => isBlFile(x.kind)) || jo.doc_bl], ['EDI file', jo.source !== 'EDI' || files.some((x) => isEdiFile(x.kind))], ['Bill of Entry', jo.doc_boe], ['Duty paid', jo.doc_duty], [`DO${jo.do_validity ? `, valid to ${fmtDate(jo.do_validity)}` : ''}`, jo.doc_do], ['OOC', jo.doc_ooc]]
  const issued = invoices.filter((i) => i.status === 'issued')
  const billed = issued.reduce((s, i) => s + i.subtotal - (i.total ? (i.credit * i.subtotal) / i.total : 0), 0)
  const cost = bills.filter(billCounts).reduce((s, b) => s + b.subtotal, 0)
  const profit = billed - cost - other
  const received = issued.reduce((s, i) => s + i.paid_amount, 0)
  const doWarn = jo.do_validity && !cs.every((c) => c.cfs_out_date) ? Math.round((Date.parse(jo.do_validity) - Date.parse(today)) / 86400000) : null
  return (
    <div className="g12-84 grid items-start">
      <div className="space-y-4">
        <Card title="Next step">
          {nx ? (<>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-[16px] font-semibold text-ink">{nx.no}. {nx.name}</p><p className="mt-1 text-[13px] text-mut">{nx.role} · {nx.hint}</p></div>
              {nx.planned ? <Chip tone={nx.late ? 'red' : 'amber'}>{nx.late ? `Late since ${fmtDate(nx.planned)}` : `Due ${fmtDate(nx.planned)}`}</Chip> : <Chip tone="gray">No date set</Chip>}
            </div>
            <div className="mt-4 flex flex-wrap gap-2"><Button size="sm" onClick={() => go('lifecycle')}>Open lifecycle</Button>{[12, 13, 14, 18, 20].includes(nx.n) && <Button size="sm" variant="secondary" onClick={() => go('invoicing')}>Open invoicing</Button>}</div>
          </>) : <p className="text-[13.5px] text-ok">Every step is done.</p>}
        </Card>
        <Card title="Containers and free days" right={`${cs.length} box(es)`} pad={false}>
          <Table head={['Container', 'Size', 'CFS IN', 'Free days end', 'Storage paid till', 'Customs', 'Delivery']} empty="No containers yet.">
            {cs.map((c) => {
              const fd = c.free_days == null ? null : freeDays(c.cfs_in_date, c.free_days, today)
              return (
                <Tr key={c.id}><Td mono>{c.container_no}</Td><Td>{c.size}</Td><Td>{fmtDate(c.cfs_in_date)}</Td>
                  <Td>{fd ? <span className="inline-flex items-center gap-2">{fmtDate(fd.lastFree)} {c.cfs_out_date ? <Chip tone="gray">Out</Chip> : fd.left >= 0 ? <Chip tone={fd.left <= 2 ? 'amber' : 'green'}>{fd.left} left</Chip> : <Chip tone="red">{-fd.left} over</Chip>}</span> : <span className="text-mut">{c.cfs_in_date ? 'not set' : 'from CFS IN'}</span>}</Td>
                  <Td>{(() => { const t = till.map.get(c.id); return !t?.paid_till ? '' : c.cfs_out_date ? fmtDate(t.paid_till) : <span className="inline-flex items-center gap-2"><Chip tone={tillTone(t.paid_till, today)}>{fmtDate(t.paid_till)}</Chip>{t.paid_till === t.free_till && <span className="text-[12px] text-mut">free days</span>}</span> })()}</Td>
                  <Td>{c.rms ? <Chip tone="green">RMS</Chip> : c.below25 ? <Chip tone="amber">Exam up to 25%</Chip> : c.above25 ? <Chip tone="amber">Exam above 25%</Chip> : c.customs_status ? <Chip tone="gray">{c.customs_status}</Chip> : ''}{c.scan_type && c.scan_type !== 'NA' ? <> <Chip tone="blue">Scan {c.scan_type}</Chip></> : null}</Td>
                  <Td>{(c.delivery_type ?? jo.delivery_type) === 'destuff' ? 'Destuff' : (c.delivery_type ?? jo.delivery_type) === 'loaded' ? 'Loaded' : ''}</Td></Tr>
              )
            })}
          </Table>
        </Card>
        <Card title={`Documents ${docs.filter((d) => d[1]).length} / ${docs.length}`} right={<button type="button" className="text-acc hover:underline" onClick={() => go('documents')}>Open documents</button>}>
          <div className="flex flex-wrap gap-2">{docs.map(([l, ok]) => <Chip key={l} tone={ok ? 'green' : 'red'}>{l}</Chip>)}</div>
          {doWarn !== null && doWarn <= 2 && <p className="mt-3 text-[13px] font-medium text-er">DO {doWarn < 0 ? `expired ${-doWarn} day(s) ago` : doWarn === 0 ? 'ends today' : `ends in ${doWarn} day(s)`} and boxes are still in the CFS.</p>}
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Parties">
          <div className="grid grid-cols-2 gap-x-5 gap-y-4">
            <Fact l="Customer (job order)" v={jo.customer_name} /><Fact l="Consignee" v={jo.consignee} /><Fact l="CHA" v={jo.cha} /><Fact l="Shipper" v={jo.shipper} />
            <Fact l="Shipping line" v={jo.line} /><Fact l="CFS" v={jo.partner_code ? `${jo.partner_code} CFS` : ''} />
          </div>
        </Card>
        <Card title="Vessel and voyage" right={<button type="button" className="text-acc hover:underline" onClick={() => go('details')}>Edit</button>}>
          <div className="grid grid-cols-2 gap-x-5 gap-y-4">
            <Fact l="Vessel / voyage" v={[jo.vessel, jo.voyage].filter(Boolean).join(' / ')} /><Fact l="ETA Nhava Sheva" v={fmtDate(jo.eta)} />
            <Fact l="IGM / item" v={[jo.igm_no, jo.item_no].filter(Boolean).join(' / ')} /><Fact l="Port of loading" v={jo.port_of_loading} />
            <Fact l="Terminal, Nhava Sheva" v={jo.port_of_discharge} />
            <Fact l="Delivery" v={jo.delivery === 'partial' ? 'Partial (lots)' : 'Full'} />
          </div>
        </Card>
        {admin && (
          <Card title="Money on this job" right={<Chip tone="gray" dot={false}>Admin only</Chip>}>
            <div className="grid grid-cols-2 gap-x-5 gap-y-4">
              <Fact l="Billed (taxable)" v={`₹ ${inr(billed)}`} />{seesProfit && <Fact l="Bills (cost)" v={`₹ ${inr(cost)}`} />}
              {other > 0 && <Fact l="Other billing" v={`₹ ${inr(other)}`} />}<Fact l="Received" v={`₹ ${inr(received)}`} />{seesProfit && <Fact l="Profit" v={issued.length ? <span className={profit >= 0 ? 'text-ok' : 'text-er'}>₹ {inr(profit)}</span> : <span className="text-mut">not yet billed</span>} />}
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------------------------------------------ Invoicing
/** Invoicing (RKS Invoicing tab for a CFS): this job order's invoices with paid and due, payments recorded as receipts (UTR, TDS, advice),
 *  the Payment receipt once an invoice is paid in full, and the purchase bills. Opening an invoice goes to the existing invoice screen. */
export function InvoicingTab({ jo, invoices, bills, receipts, receiptsReady, canUse, canBills, onChanged }: {
  jo: JobOrder; invoices: JoInvoice[]; bills: JoBill[]; receipts: Receipt[]; receiptsReady: boolean; canUse: boolean; canBills: boolean; onChanged: () => void
}) {
  const [pay, setPay] = useState<JoInvoice | null>(null); const hasBl = useHasBl(jo.id)
  const till = useStorageTill(jo.id, invoices); const ts = [...till.map.values()]; const paid = tillDates(ts.map((t) => t.paid_till)); const open = ts.find((t) => t.open_till)
  const extend = canUse && hasBl !== false && !jo.closed && !jo.cancelled_at && ts.length > 0 && invoices.some((i) => i.status !== 'cancelled' && !i.deleted_at)
  const due = (i: JoInvoice) => toReceive(i, new Map([[i.id, i.credit]]))
  const [payBill, setPayBill] = useState<JoBill | null>(null)
  const can = useCan(); const canAdd = canBills && can('cfs.bills.use') && !jo.closed && !jo.cancelled_at
  const [bill, setBill] = useState<{ file: File | null } | null>(null); const pick = useRef<HTMLInputElement>(null)
  const links = useBillLinks({ all: true }, !canBills, bills)
  const make = async (i: JoInvoice) => {
    const { data, error } = await supabase.rpc('cfs_make_receipt', { p_invoice: i.id })
    if (error) { toast(error.message); return }
    const r = data as { receipt_no: string; again: boolean }
    toast(r.again ? `Receipt ${r.receipt_no} (same number as before)` : `Receipt ${r.receipt_no} made`)
    window.open(`/cfs/invoices/${i.id}/receipt`, '_blank')
  }
  const voidIt = async (r: Receipt) => {
    const why = await askText('Reason for voiding this payment (kept, never deleted)')
    if (!why) return
    const { error } = await supabase.from('cfs_receipts').update({ voided_at: new Date().toISOString(), void_reason: why }).eq('id', r.id)
    if (error) toast(error.message); else { toast('Payment voided'); onChanged() }
  }
  return (
    <div className="space-y-5">
      {paid.length > 0 && <div data-testid="fx-storage-till" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-card px-5 py-4">
        <div><p className="text-[12px] text-mut">Storage paid till</p><p className="mt-0.5 flex flex-wrap items-center gap-2 text-[15px] font-semibold text-ink">{paid.map((d) => <Chip key={d} tone={tillTone(d, todayIso())}>{fmtDate(d)}</Chip>)}{paid.length > 1 && <span className="text-[12.5px] font-normal text-mut">differs per container, see Overview</span>}</p>
          {open && <p className="mt-1 text-[12.5px] text-wa">Billed till {fmtDate(open.open_till)}{open.open_no ? ` on ${open.open_no}` : ''}, not paid in full yet.</p>}</div>
        {extend && (open ? open.open_id && <Link to={`/cfs/invoices/${open.open_id}`} className="font-medium text-acc hover:underline">Change the date on {open.open_no}</Link> : <Link to={`/cfs/invoices/new?jo=${jo.id}&ext=1`} className="font-medium text-acc hover:underline">+ Storage extension</Link>)}
      </div>}
      <Card title="Sales invoices" right={canUse ? hasBl === false ? <span className="text-[12.5px] text-wa">Upload the BL first, then the proforma can be made.</span> : <Link to={`/cfs/invoices/new?jo=${jo.id}`} className="font-medium text-acc hover:underline">+ Proforma from the tariff</Link> : undefined} pad={false}>
        <Table head={['Invoice', 'Date', 'Bill to', 'Taxable', 'Total', 'Received', 'Due', 'Status', '']} empty="No invoice yet. The proforma takes every charge from the customer’s tariff; once it is paid in full it becomes the tax invoice.">
          {invoices.map((i) => (
            <Tr key={i.id}><Td bold><Link to={`/cfs/invoices/${i.id}`} className="text-acc hover:underline">{(i.status === 'draft' && i.proforma_no) || i.invoice_no}</Link></Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.customer_name}</Td>
              <Td right>{inr(i.subtotal)}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(i.paid_amount)}</Td><Td right bold>{inr(due(i))}</Td>
              <Td><Chip tone={i.status === 'issued' ? (due(i) < 0.5 ? 'green' : 'amber') : i.status === 'cancelled' ? 'gray' : due(i) < 0.5 ? 'green' : 'blue'}>{i.status === 'issued' ? (due(i) < 0.5 ? 'Paid' : i.paid_amount > 0 ? 'Part paid' : 'Unpaid') : i.status === 'cancelled' ? 'Cancelled' : due(i) < 0.5 ? 'Proforma paid: issue tax invoice' : i.paid_amount > 0 ? 'Proforma part paid' : 'Proforma'}</Chip></Td>
              <Td>{i.status !== 'cancelled' && canUse && <span className="flex gap-3 text-[12.5px]">
                {due(i) >= 0.5 && <button type="button" className={`rounded-btn border px-2.5 py-1 ${PAID_GREEN}`} disabled={!receiptsReady} onClick={() => setPay(i)}>Paid</button>}
                {i.status === 'issued' && due(i) < 0.5 && receiptsReady && <button type="button" className="font-medium text-acc hover:underline" onClick={() => void make(i)}>Make receipt</button>}
              </span>}</Td></Tr>
          ))}
        </Table>
      </Card>
      {receiptsReady ? (
        <Card title="Payments received" right="Voided payments stay listed" pad={false}>
          <Table head={['Date', 'Invoice', 'Mode', 'UTR / cheque', 'Amount', 'TDS', 'By', '']} empty="No payment recorded yet.">
            {receipts.map((r) => (
              <Tr key={r.id} red={!!r.voided_at}><Td>{fmtDate(r.received_on)}</Td><Td>{invoices.find((i) => i.id === r.invoice_id)?.invoice_no}</Td><Td>{r.mode}</Td><Td mono>{r.reference}</Td>
                <Td right>{inr(r.amount)}</Td><Td right>{inr(r.tds_amount)}</Td><Td>{r.created_by_name}</Td>
                <Td>{r.voided_at ? <span className="text-[12.5px] text-mut">Voided: {r.void_reason}</span> : canUse && <button type="button" className="text-[12.5px] text-mut hover:underline" onClick={() => void voidIt(r)}>Void</button>}</Td></Tr>
            ))}
          </Table>
        </Card>
      ) : <Note tone="amber">Payments as separate receipts (UTR, TDS, payment advice) and the Payment receipt need the Fedrex database update (SQL 2240). Until then the invoice screen’s Paid button records the amount.</Note>}
      {canBills && (
        <Card title="Purchase bills on this job" right={<span className="flex flex-wrap items-center gap-2">{canAdd && <><Button size="sm" variant="secondary" onClick={() => setBill({ file: null })}>+ Type a bill</Button><Button size="sm" onClick={() => pick.current?.click()}>+ Upload purchase invoice</Button>
          <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" aria-label="Purchase invoice for this job order" onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (!x) return; const p = uploadProblem(x); if (p) toast(`${x.name}: ${p}`); else setBill({ file: x }) }} /></>}
          <Link to="/cfs/bills" className="font-medium text-acc hover:underline">All bills</Link></span>} pad={false}>
          <Table head={['Bill', 'Date', 'Vendor', 'Sales invoice', 'Taxable', 'Total', 'TDS', 'Balance', 'Status', '']} empty="No purchase bill linked yet.">
            {bills.map((b) => <Tr key={b.id}><Td bold><Link to={`/cfs/bills?bill=${b.id}`} className="text-acc hover:underline">{b.bill_no}</Link></Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor_name}</Td><Td>{links.rows.filter((l) => l.bill_id === b.id).map((l) => <Link key={l.invoice_id} to={`/cfs/invoices/${l.invoice_id}`} className="mr-2 text-acc hover:underline">{l.invoice_no}</Link>)}</Td><Td right>{inr(b.subtotal)}</Td><Td right>{inr(b.total)}</Td><Td right>{b.tds_amount ? inr(b.tds_amount) : ''}</Td><Td right>{billStands(b) ? inr(billLeft(b)) : ''}</Td><Td><Chip tone={b.status === 'rejected' ? 'red' : b.status === 'entered' ? 'amber' : billDue(b) < SMALL ? 'green' : 'blue'}>{b.status === 'rejected' ? 'Rejected' : b.status === 'entered' ? 'To approve' : billDue(b) < SMALL ? 'Paid' : b.paid_amount > 0 ? `Part paid of ${inr(billNet(b))}` : 'To pay'}</Chip></Td><Td>{b.status === 'approved' && canBills && billDue(b) >= SMALL && <button type="button" className={`rounded-btn border px-2.5 py-1 text-[12.5px] ${PAID_GREEN}`} onClick={() => setPayBill(b)}>Paid</button>}</Td></Tr>)}
          </Table>
        </Card>
      )}
      {bill && <BillUpload file={bill.file} jo={jo.id} onClose={() => setBill(null)} onDone={() => { setBill(null); onChanged() }} />}
      {pay && <FxPaidSidebar what={{ side: 'in', inv: pay, credit: pay.credit }} onClose={() => setPay(null)} onChanged={onChanged} />}
      {payBill && <FxPaidSidebar what={{ side: 'out', bill: payBill }} onClose={() => setPayBill(null)} onChanged={onChanged} />}
    </div>
  )
}

// ------------------------------------------------------------------------------------------------------------------ Comments and History
export interface Ev { id: string; kind: string; detail: string | null; from_value: string | null; to_value: string | null; reason: string | null; by_name: string | null; at: string }
/** Comments (RKS CommentsView for a CFS): kept as job order events of kind "comment", so they sit in History too. */
export function CommentsTab({ jo, evs, tenant, me, onChanged }: { jo: JobOrder; evs: Ev[]; tenant: string; me: string | null; onChanged: () => void }) {
  const [t, setT] = useState('')
  const list = evs.filter((e) => e.kind === 'comment')
  const add = async () => {
    if (!t.trim()) return
    const { error } = await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'comment', detail: t.trim(), by_name: me })
    if (error) toast(error.message); else { setT(''); onChanged() }
  }
  return (
    <Card title={`Comments${list.length ? ` ${list.length}` : ''}`}>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row"><Area rows={2} value={t} onChange={(e) => setT(e.target.value)} placeholder="Write a comment for the team on this job order" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void add() }} /><Button onClick={() => void add()} disabled={!t.trim()}>Post</Button></div>
      <ul className="space-y-4">{list.map((c) => <li key={c.id} className="border-b border-line pb-3 last:border-0"><p className="text-[12.5px] text-mut"><b className="text-ink">{c.by_name ?? 'Someone'}</b> · {fmtDT(c.at)}</p><p className="mt-1 whitespace-pre-wrap text-[13.5px] text-ink">{c.detail}</p></li>)}
        {!list.length && <li className="text-[13px] text-mut">No comments yet.</li>}</ul>
    </Card>
  )
}

const LABELS: Record<string, string> = { created: 'Created', saved: 'Saved', type_changed: 'Type changed', key_edit: 'Key field edited after CFS IN', mailed: 'Mailed to CFS', hold: 'Put on hold', release: 'Released', port_in: 'Port in', cfs_in: 'CFS IN', customs: 'Customs', docs: 'Documents', noc: 'NOC for gate pass', cfs_out: 'CFS OUT', lifecycle: 'Lifecycle', comment: 'Comment', payment: 'Payment', transhipment: 'Transhipment', voyage_sync: 'Voyage dates', override: 'Admin override', noc_cancelled: 'NOC cancelled', out_corrected: 'CFS OUT corrected', empty: 'Empty return', lot: 'Lot', invoiced: 'Tax invoice', cancelled: 'Cancelled', dates: 'Container dates' }
/** History (RKS HistoryView): searchable, filter by kind, India time. */
export function HistoryTab({ evs }: { evs: Ev[] }) {
  const [q, setQ] = useState(''); const [k, setK] = useState('')
  const kinds = useMemo(() => [...new Set(evs.map((e) => e.kind))].sort(), [evs])
  const rows = evs.filter((e) => (!k || e.kind === k) && (!q || `${e.detail ?? ''} ${e.reason ?? ''} ${e.by_name ?? ''} ${e.from_value ?? ''} ${e.to_value ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <Card title="History" right={`${rows.length} of ${evs.length}`} pad={false}>
      <div className="flex flex-wrap gap-3 p-4"><Input placeholder="Search history" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" /><Select value={k} onChange={(e) => setK(e.target.value)} className="max-w-[220px]"><option value="">Every kind</option>{kinds.map((x) => <option key={x} value={x}>{LABELS[x] ?? x}</option>)}</Select></div>
      <Table head={['When', 'What', 'Detail', 'Reason', 'Who']} empty="Nothing matches.">
        {rows.map((e) => <Tr key={e.id}><Td>{fmtDT(e.at)}</Td><Td bold>{LABELS[e.kind] ?? e.kind}</Td><Td className="max-w-[460px] whitespace-normal">{e.detail ?? (e.from_value || e.to_value ? `${e.from_value ?? ''} to ${e.to_value ?? ''}` : '')}</Td><Td className="whitespace-normal">{e.reason}</Td><Td>{e.by_name}</Td></Tr>)}
      </Table>
    </Card>
  )
}
