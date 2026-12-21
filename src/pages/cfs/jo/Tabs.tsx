import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { toast } from '../../../components/ui/Toast'
import { askText } from '../../../components/ui/askText'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { fmtDate, fmtDT, freeDays, inr, todayIso, type Container, type JobOrder } from '../../../lib/cfs/core'
import { summary, type LcStep } from '../../../lib/cfs/lifecycle'
import { Area, Card, Chip, ErrorLine, Input, Lab, Note, Select, Table, Td, Tr } from '../../../components/cfs/ui'
import type { JoBill, JoInvoice, Leg, Receipt } from './data'

const Fact = ({ l, v }: { l: string; v: ReactNode }) => (
  <div className="min-w-0"><p className="text-[12px] text-mut">{l}</p><p className="mt-0.5 truncate text-[13.5px] font-medium text-ink">{v === null || v === undefined || v === '' ? <span className="text-mut">—</span> : v}</p></div>
)

// ------------------------------------------------------------------------------------------------------------------ Overview
/** Overview (RKS OverviewCards): next step with its due date, containers and free days, documents count, parties, vessel and transhipment, money (Admin). */
export function OverviewTab({ jo, cs, steps, legs, invoices, bills, files, admin, go }: {
  jo: JobOrder; cs: Container[]; steps: LcStep[]; legs: Leg[]; invoices: JoInvoice[]; bills: JoBill[]; files: { kind: string }[]; admin: boolean; go: (tab: string) => void
}) {
  const sum = summary(steps)
  const today = todayIso()
  const nx = sum.current
  const docs: [string, boolean][] = [['BL copy', files.some((x) => /bl/i.test(x.kind)) || jo.doc_bl], ['EDI file', jo.source !== 'EDI' || files.some((x) => /edi/i.test(x.kind))], ['Bill of Entry', jo.doc_boe], ['Duty paid', jo.doc_duty], [`DO${jo.do_validity ? `, valid to ${fmtDate(jo.do_validity)}` : ''}`, jo.doc_do], ['OOC', jo.doc_ooc]]
  const issued = invoices.filter((i) => i.status === 'issued')
  const billed = issued.reduce((s, i) => s + i.subtotal, 0)
  const cost = bills.reduce((s, b) => s + b.subtotal, 0)
  const received = issued.reduce((s, i) => s + i.paid_amount, 0)
  const doWarn = jo.do_validity && !cs.every((c) => c.cfs_out_date) ? Math.round((Date.parse(jo.do_validity) - Date.parse(today)) / 86400000) : null
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1.3fr_1fr]">
      <div className="space-y-5">
        <Card title="Next step">
          {nx ? (<>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-[16px] font-semibold text-ink">{nx.n}. {nx.name}</p><p className="mt-1 text-[13px] text-mut">{nx.role} · {nx.hint}</p></div>
              {nx.planned ? <Chip tone={nx.late ? 'red' : 'amber'}>{nx.late ? `Late since ${fmtDate(nx.planned)}` : `Due ${fmtDate(nx.planned)}`}</Chip> : <Chip tone="gray">No date set</Chip>}
            </div>
            <div className="mt-4 flex flex-wrap gap-2"><Button size="sm" onClick={() => go('lifecycle')}>Open lifecycle</Button>{nx.n >= 12 && nx.n <= 14 && <Button size="sm" variant="secondary" onClick={() => go('invoicing')}>Open invoicing</Button>}</div>
          </>) : <p className="text-[13.5px] text-ok">Every step is done.</p>}
        </Card>
        <Card title="Containers and free days" right={`${cs.length} box(es)`} pad={false}>
          <Table head={['Container', 'Size', 'CFS IN', 'Free days end', 'Customs', 'Delivery']} empty="No containers yet.">
            {cs.map((c) => {
              const fd = freeDays(c.cfs_in_date, c.free_days ?? 0, today)
              return (
                <Tr key={c.id}><Td mono>{c.container_no}</Td><Td>{c.size}</Td><Td>{fmtDate(c.cfs_in_date)}</Td>
                  <Td>{fd ? <span className="inline-flex items-center gap-2">{fmtDate(fd.lastFree)} {c.cfs_out_date ? <Chip tone="gray">Out</Chip> : fd.left >= 0 ? <Chip tone={fd.left <= 2 ? 'amber' : 'green'}>{fd.left} left</Chip> : <Chip tone="red">{-fd.left} over</Chip>}</span> : <span className="text-mut">from CFS IN</span>}</Td>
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
      <div className="space-y-5">
        <Card title="Parties">
          <div className="grid grid-cols-2 gap-x-5 gap-y-4">
            <Fact l="Customer (job order)" v={jo.customer_name} /><Fact l="Consignee" v={jo.consignee} /><Fact l="CHA" v={jo.cha} /><Fact l="Shipper" v={jo.shipper} />
            <Fact l="Shipping line" v={jo.line} /><Fact l="CFS" v={jo.partner_code ? `${jo.partner_code} CFS` : ''} />
          </div>
        </Card>
        <Card title="Vessel and voyage" right={<button type="button" className="text-acc hover:underline" onClick={() => go('details')}>Edit</button>}>
          <div className="grid grid-cols-2 gap-x-5 gap-y-4">
            <Fact l="Vessel / voyage" v={[jo.vessel, jo.voyage].filter(Boolean).join(' / ')} /><Fact l="ETA" v={fmtDate(legs.at(-1)?.eta ?? jo.eta)} />
            <Fact l="IGM / item" v={[jo.igm_no, jo.item_no].filter(Boolean).join(' / ')} /><Fact l="Port of loading" v={jo.port_of_loading} />
            <Fact l="Transhipment" v={legs.length ? legs.map((l) => `${l.kind === 'mother' ? 'Mother' : 'Feeder'} ${l.vessel ?? ''}${l.from_port ? ` from ${l.from_port}` : ''}`).join(', ') : 'Direct'} />
            <Fact l="Delivery" v={jo.delivery === 'partial' ? 'Partial (lots)' : 'Full'} />
          </div>
        </Card>
        {admin && (
          <Card title="Money on this job" right={<Chip tone="gray" dot={false}>Admin only</Chip>}>
            <div className="grid grid-cols-2 gap-x-5 gap-y-4">
              <Fact l="Billed (taxable)" v={`₹ ${inr(billed)}`} /><Fact l="Bills (cost)" v={`₹ ${inr(cost)}`} />
              <Fact l="Received" v={`₹ ${inr(received)}`} /><Fact l="Profit" v={issued.length ? <span className={billed - cost >= 0 ? 'text-ok' : 'text-er'}>₹ {inr(billed - cost)}</span> : <span className="text-mut">not yet billed</span>} />
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------------------------------------------ Transhipment
/** Transhipment legs (RKS TranshipVessels for a CFS): mother vessel and feeder; the last leg's ETA drives the pipeline, DSR and Arriving. */
export function LegsCard({ jo, legs, ready, tenant, me, canEdit, onChanged }: { jo: JobOrder; legs: Leg[]; ready: boolean; tenant: string; me: string | null; canEdit: boolean; onChanged: () => void }) {
  const [edit, setEdit] = useState<Leg | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const blank = (): Leg => ({ leg: (legs.at(-1)?.leg ?? 0) + 1, kind: legs.length ? 'feeder' : 'mother', vessel: '', voyage: '', vessel_id: null, voyage_id: null, from_port: '', to_port: legs.length ? 'Nhava Sheva' : '', etd: null, eta: null })
  const save = async () => {
    if (!edit) return
    setErr(null)
    const row = { ...edit, tenant_id: tenant, job_order_id: jo.id, vessel: edit.vessel || null, voyage: edit.voyage || null, from_port: edit.from_port || null, to_port: edit.to_port || null }
    const { error } = edit.id ? await supabase.from('cfs_jo_legs').update(row).eq('id', edit.id) : await supabase.from('cfs_jo_legs').insert(row)
    if (error) { setErr(error.message); return }
    // the last leg's ETA is the job order's ETA (pipeline, DSR, Arriving and the lifecycle plan follow it)
    const last = [...legs.filter((l) => l.id !== edit.id), edit].sort((a, b) => a.leg - b.leg).at(-1)!
    if (last.eta && last.eta !== jo.eta) {
      await supabase.from('cfs_job_orders').update({ eta: last.eta }).eq('id', jo.id)
    }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'transhipment', detail: `Leg ${edit.leg} (${edit.kind}) ${edit.vessel ?? ''} ${edit.voyage ?? ''}, ETA ${fmtDate(edit.eta)}`, by_name: me })
    toast('Transhipment saved'); setEdit(null); onChanged()
  }
  const remove = async (l: Leg) => {
    const why = await askText(`Reason for removing leg ${l.leg}`)
    if (!why || !l.id) return
    const { error } = await supabase.from('cfs_jo_legs').delete().eq('id', l.id)
    if (error) { toast(error.message); return }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'transhipment', detail: `Removed leg ${l.leg} ${l.vessel ?? ''}`, reason: why, by_name: me })
    onChanged()
  }
  return (
    <Card title="Transhipment" right={ready && canEdit ? <Button size="sm" variant="secondary" onClick={() => setEdit(blank())}>+ Add leg</Button> : undefined} pad={false}>
      {!ready ? <div className="p-5"><Note tone="amber">Transhipment legs need the Fedrex database update (SQL 2240).</Note></div> : (
        <Table head={['Leg', 'Vessel / voyage', 'From', 'To', 'ETD', 'ETA', '']} empty="Direct: no transhipment. Add a leg when the boxes come on a feeder.">
          {legs.map((l) => (
            <Tr key={l.id}><Td bold>{l.leg} {l.kind === 'mother' ? 'Mother' : 'Feeder'}</Td><Td>{[l.vessel, l.voyage].filter(Boolean).join(' / ')}</Td><Td>{l.from_port}</Td><Td>{l.to_port}</Td><Td>{fmtDate(l.etd)}</Td><Td bold>{fmtDate(l.eta)}</Td>
              <Td>{canEdit && <span className="flex gap-3 text-[12.5px]"><button type="button" className="text-acc hover:underline" onClick={() => setEdit(l)}>Edit</button><button type="button" className="text-mut hover:underline" onClick={() => void remove(l)}>Remove</button></span>}</Td></Tr>
          ))}
        </Table>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? `Leg ${edit.leg}` : 'Add transhipment leg'} subtitle="The last leg’s ETA becomes the job order’s ETA, so the pipeline and DSR follow the feeder."
          footer={<div className="flex gap-2"><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={() => void save()}>Save leg</Button></div>}>
          <ErrorLine msg={err} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Lab label="Leg"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Leg['kind'] })}><option value="mother">Mother vessel</option><option value="feeder">Feeder</option></Select></Lab>
            <Lab label="Order"><Input inputMode="numeric" value={String(edit.leg)} onChange={(e) => setEdit({ ...edit, leg: Number(e.target.value) || 1 })} /></Lab>
            <Lab label="Vessel"><Input value={edit.vessel ?? ''} onChange={(e) => setEdit({ ...edit, vessel: e.target.value.toUpperCase() })} /></Lab>
            <Lab label="Voyage"><Input value={edit.voyage ?? ''} onChange={(e) => setEdit({ ...edit, voyage: e.target.value.toUpperCase() })} /></Lab>
            <Lab label="From port"><Input value={edit.from_port ?? ''} onChange={(e) => setEdit({ ...edit, from_port: e.target.value })} /></Lab>
            <Lab label="To port"><Input value={edit.to_port ?? ''} onChange={(e) => setEdit({ ...edit, to_port: e.target.value })} /></Lab>
            <Lab label="ETD"><Input type="date" value={edit.etd ?? ''} onChange={(e) => setEdit({ ...edit, etd: e.target.value || null })} /></Lab>
            <Lab label="ETA"><Input type="date" value={edit.eta ?? ''} onChange={(e) => setEdit({ ...edit, eta: e.target.value || null })} /></Lab>
          </div>
        </Modal>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------------------------------------------------------ Invoicing
const MODES = ['NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other']
/** Invoicing (RKS Invoicing tab for a CFS): this job order's invoices with paid and due, payments recorded as receipts (UTR, TDS, advice),
 *  the Payment receipt once an invoice is paid in full, and the purchase bills. Opening an invoice goes to the existing invoice screen. */
export function InvoicingTab({ jo, invoices, bills, receipts, receiptsReady, tenant, me, canUse, canBills, onChanged }: {
  jo: JobOrder; invoices: JoInvoice[]; bills: JoBill[]; receipts: Receipt[]; receiptsReady: boolean; tenant: string; me: string | null; canUse: boolean; canBills: boolean; onChanged: () => void
}) {
  const [pay, setPay] = useState<JoInvoice | null>(null)
  const due = (i: JoInvoice) => Math.max(0, i.total - i.paid_amount)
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
      <Card title="Sales invoices" right={canUse ? <Link to={`/cfs/invoices/new?jo=${jo.id}`} className="font-medium text-acc hover:underline">+ Draft invoice from the tariff</Link> : undefined} pad={false}>
        <Table head={['Invoice', 'Date', 'Bill to', 'Taxable', 'Total', 'Received', 'Due', 'Status', '']} empty="No invoice yet. The proforma takes every charge from the customer’s tariff; once it is paid in full it becomes the tax invoice.">
          {invoices.map((i) => (
            <Tr key={i.id}><Td bold><Link to={`/cfs/invoices/${i.id}`} className="text-acc hover:underline">{i.invoice_no || 'Draft'}</Link></Td><Td>{fmtDate(i.invoice_date)}</Td><Td>{i.customer_name}</Td>
              <Td right>{inr(i.subtotal)}</Td><Td right>{inr(i.total)}</Td><Td right>{inr(i.paid_amount)}</Td><Td right bold>{inr(due(i))}</Td>
              <Td><Chip tone={i.status === 'issued' ? (due(i) < 0.5 ? 'green' : 'amber') : i.status === 'cancelled' ? 'gray' : due(i) < 0.5 ? 'green' : 'blue'}>{i.status === 'issued' ? (due(i) < 0.5 ? 'Paid' : i.paid_amount > 0 ? 'Part paid' : 'Unpaid') : i.status === 'cancelled' ? 'Cancelled' : due(i) < 0.5 ? 'Proforma paid: issue tax invoice' : i.paid_amount > 0 ? 'Proforma part paid' : 'Proforma'}</Chip></Td>
              <Td>{i.status !== 'cancelled' && canUse && <span className="flex gap-3 text-[12.5px]">
                {due(i) >= 0.5 && <button type="button" className="font-medium text-acc hover:underline" disabled={!receiptsReady} title={receiptsReady ? undefined : 'Needs the Fedrex database update (SQL 2240)'} onClick={() => setPay(i)}>Payment received</button>}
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
        <Card title="Purchase bills on this job" right={<Link to="/cfs/bills" className="font-medium text-acc hover:underline">Open purchase bills</Link>} pad={false}>
          <Table head={['Bill', 'Date', 'Vendor', 'Taxable', 'Total', 'Paid']} empty="No CFS bill linked yet.">
            {bills.map((b) => <Tr key={b.id}><Td bold>{b.bill_no}</Td><Td>{fmtDate(b.bill_date)}</Td><Td>{b.vendor_name}</Td><Td right>{inr(b.subtotal)}</Td><Td right>{inr(b.total)}</Td><Td right>{inr(b.paid_amount)}</Td></Tr>)}
          </Table>
        </Card>
      )}
      {pay && <PayModal inv={pay} tenant={tenant} me={me} jo={jo} onClose={() => setPay(null)} onDone={() => { setPay(null); onChanged() }} />}
    </div>
  )
}

/** Payment received (RKS Paid sidebar for a CFS): date, mode, UTR or cheque, amount, TDS, payment advice. The invoice's paid figure follows the receipts. */
export function PayModal({ inv, jo, tenant, me, onClose, onDone }: { inv: JoInvoice; jo: { id: string } | null; tenant: string; me: string | null; onClose: () => void; onDone: () => void }) {
  const due = Math.max(0, inv.total - inv.paid_amount)
  const [f, setF] = useState({ received_on: todayIso(), mode: 'NEFT/RTGS', reference: '', amount: due.toFixed(2), tds_amount: '0', note: '' })
  const [file, setFile] = useState<File | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const amt = Number(f.amount) || 0; const tds = Number(f.tds_amount) || 0
  const go = async () => {
    setErr(null)
    if (amt + tds <= 0) { setErr('Type the amount received.'); return }
    if (amt + tds > due + 0.5) { setErr(`That is more than the ₹ ${inr(due)} still due on this invoice.`); return }
    if (!f.reference.trim() && f.mode !== 'Cash') { setErr('Type the UTR, cheque or DD number, so the payment can be found in the bank.'); return }
    // RKS rule (21 Dec, paid first): TDS cut needs the customer's TDS letter attached
    if (tds > 0 && !file) { setErr('TDS was cut: attach the customer’s TDS letter (or declaration) before saving.'); return }
    setBusy(true)
    let advice_path: string | null = null
    if (file) {
      const path = `${tenant}/receipts/${inv.id}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`
      const up = await supabase.storage.from('cfs-files').upload(path, file)
      if (up.error) { setErr(up.error.message); setBusy(false); return }
      advice_path = path
    }
    const { error } = await supabase.from('cfs_receipts').insert({ tenant_id: tenant, invoice_id: inv.id, received_on: f.received_on, mode: f.mode, reference: f.reference.trim() || null, amount: amt, tds_amount: tds, note: f.note.trim() || null, advice_path, created_by_name: me })
    setBusy(false)
    if (error) { setErr(error.message); return }
    if (jo) await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo.id, kind: 'payment', detail: `₹ ${inr(amt)}${tds ? ` + TDS ₹ ${inr(tds)}` : ''} against ${inv.invoice_no} by ${f.mode} ${f.reference}`, by_name: me })
    toast(amt + tds + 0.5 >= due ? (inv.status === 'draft' ? 'Paid in full. You can issue the tax invoice now.' : 'Paid in full. You can make the receipt now.') : 'Part payment recorded')
    onDone()
  }
  return (
    <Modal open onClose={onClose} title={`Payment received: ${inv.status === 'draft' ? 'proforma for ' : ''}${inv.invoice_no}`} subtitle={`₹ ${inr(due)} due of ₹ ${inr(inv.total)}. Every payment is kept; a wrong one is voided, never deleted.`}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void go()} disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Received on"><Input type="date" value={f.received_on} onChange={(e) => setF({ ...f, received_on: e.target.value })} /></Lab>
        <Lab label="Mode"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Lab>
        <Lab label="Amount received (₹)"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Lab>
        <Lab label="TDS deducted (₹)"><Input inputMode="decimal" value={f.tds_amount} onChange={(e) => setF({ ...f, tds_amount: e.target.value })} /></Lab>
        <Lab label="UTR / cheque / DD number" wide><Input className="font-mono" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value.toUpperCase() })} /></Lab>
        <Lab label="Note" wide><Area rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Lab>
        <label className="text-[12px] font-medium text-mut sm:col-span-2">{tds > 0 ? 'Payment advice and TDS letter (needed: TDS was cut)' : 'Payment advice (optional)'}
          <input type="file" className="mt-1 block text-[13px] text-ink" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      </div>
    </Modal>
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

const LABELS: Record<string, string> = { created: 'Created', saved: 'Saved', type_changed: 'Type changed', key_edit: 'Key field edited after CFS IN', mailed: 'Mailed to CFS', hold: 'Put on hold', release: 'Released', port_in: 'Port in', cfs_in: 'CFS IN', customs: 'Customs', docs: 'Documents', noc: 'NOC for gate pass', cfs_out: 'CFS OUT', lifecycle: 'Lifecycle', comment: 'Comment', payment: 'Payment', transhipment: 'Transhipment', voyage_sync: 'Voyage dates', cancelled: 'Cancelled', dates: 'Container dates' }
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
