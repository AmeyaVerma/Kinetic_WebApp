import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { askText } from '../ui/askText'
import { toast } from '../ui/Toast'
import { fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { otherTotal, type OtherBilling } from '../../lib/cfs/otherBilling'
import { Card, ErrorLine, Input, Lab, Select, Table, Td, Tr } from './ui'

/** On a job order, Invoicing: our own costs that come off its margin. Rendered only for who may see profit (SQL 3928). */
export function OtherBillingCard({ jo, boxes, rows, error, onChanged }: { jo: { id: string; cancelled_at?: string | null }; boxes: number; rows: OtherBilling[]; error: string | null; onChanged: () => void }) {
  const [edit, setEdit] = useState<OtherBilling | 'new' | null>(null)
  const remove = async (r: OtherBilling) => {
    const why = await askText(`Reason for removing "${r.detail}" (kept, never deleted)`); if (!why) return
    const { error: e } = await supabase.rpc('cfs_other_billing_remove', { p_id: r.id, p_reason: why })
    if (e) toast(e.message); else { toast('Entry removed'); onChanged() }
  }
  return (
    <div data-testid="fx-other-billing">
      <Card title={<span className="inline-flex flex-wrap items-center gap-2">Other billing <AdminOnlyTag label="Only who sees profit" /></span>} pad={false} right={jo.cancelled_at ? undefined : <Button size="sm" onClick={() => setEdit('new')}>+ Add a cost</Button>}>
        {error && <div className="p-3"><ErrorLine msg={error} /></div>}
        <Table head={['Date', 'For', 'Paid to', 'Quantity', 'Rate', 'Amount', 'Paid on', '']} empty="No other cost on this job order. What is added here comes off its profit; only the people who may see profit see it.">
          {rows.map((r) => <Tr key={r.id}><Td>{fmtDate(r.spent_on)}</Td><Td bold>{r.detail}{r.note && <span className="block text-[12.5px] font-normal text-mut">{r.note}</span>}</Td><Td>{r.paid_to}</Td><Td>{r.per === 'container' ? `${r.qty} container${r.qty === 1 ? '' : 's'}` : 'Job order'}</Td><Td right>{inr(r.rate)}</Td><Td right bold>{inr(r.amount)}</Td><Td>{r.paid_on ? fmtDate(r.paid_on) : <span className="text-mut">Not paid</span>}</Td>
            <Td>{!jo.cancelled_at && <span className="flex gap-3 text-[12.5px]"><button type="button" className="font-medium text-acc hover:underline" onClick={() => setEdit(r)}>Edit</button><button type="button" className="text-mut hover:underline" onClick={() => void remove(r)}>Remove</button></span>}</Td></Tr>)}
        </Table>
        {rows.length > 0 && <p className="border-t border-line px-4 py-3 text-[13.5px]">Total <b>₹ {inr(otherTotal(rows))}</b>, taken off the profit of this job order.</p>}
      </Card>
      {edit && <OtherForm jo={jo.id} boxes={boxes} r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged() }} />}
    </div>
  )
}

function OtherForm({ jo, boxes, r, onClose, onDone }: { jo: string; boxes: number; r: OtherBilling | null; onClose: () => void; onDone: () => void }) {
  const first = { spent_on: r?.spent_on ?? todayIso(), detail: r?.detail ?? '', paid_to: r?.paid_to ?? '', per: r?.per ?? 'container', qty: String(r?.per === 'job' ? Math.max(1, boxes) : r?.qty ?? Math.max(1, boxes)), rate: r ? String(r.rate) : '', paid_on: r?.paid_on ?? '', note: r?.note ?? '' }
  const [f, setF] = useState(first); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setErr(null); setF((p) => ({ ...p, [k]: e.target.value })) }
  const total = (f.per === 'job' ? 1 : Number(f.qty)) * Number(f.rate)
  const save = async () => {
    if (busy) return
    if (!/^\d+(\.\d{1,2})?$/.test(f.rate.trim()) || !(Number(f.rate) > 0)) { setErr('Type an amount above zero, with at most two decimals.'); return }
    if (f.per === 'container' && !/^[1-9]\d{0,3}$/.test(f.qty.trim())) { setErr('The quantity is a whole number from 1.'); return }
    setBusy(true); const { error } = await supabase.rpc('cfs_other_billing_save', { p: { ...f, id: r?.id ?? null, job_order_id: jo } }); setBusy(false)
    if (error) setErr(error.message); else { toast(r ? 'Entry saved' : 'Cost added'); onDone() }
  }
  return (
    <Modal open onClose={onClose} changed={JSON.stringify(f) !== JSON.stringify(first)} title={r ? 'Edit other billing' : 'Add other billing'} subtitle="Our own cost on this job order. It comes off the profit. Only Admins see it."
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="What it is for"><Input value={f.detail} maxLength={200} onChange={set('detail')} /></Lab>
        <Lab label="Paid to (optional)"><Input value={f.paid_to} maxLength={200} onChange={set('paid_to')} /></Lab>
        <Lab label="Charged"><Select value={f.per} onChange={set('per')}><option value="container">Per container</option><option value="job">For the whole job order</option></Select></Lab>
        {f.per === 'container' && <Lab label="Containers"><Input inputMode="numeric" value={f.qty} onChange={set('qty')} /></Lab>}
        <Lab label={f.per === 'container' ? 'Rate per container (₹)' : 'Amount (₹)'}><Input inputMode="decimal" value={f.rate} onChange={set('rate')} /></Lab>
        <Lab label="Date"><Input type="date" value={f.spent_on} onChange={set('spent_on')} /></Lab>
        <Lab label="Paid on (empty: not paid yet)"><Input type="date" value={f.paid_on} onChange={set('paid_on')} /></Lab>
        <Lab label="Remark (optional)"><Input value={f.note} maxLength={500} onChange={set('note')} /></Lab>
      </div>
      {total > 0 && <p className="mt-4 text-[14px]">Total <b>₹ {inr(total)}</b></p>}
      {err && <div className="mt-3"><ErrorLine msg={err} /></div>}
    </Modal>
  )
}
