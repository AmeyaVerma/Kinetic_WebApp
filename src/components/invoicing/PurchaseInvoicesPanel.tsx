import { useCallback, useEffect, useState } from 'react'
import { useAccess } from '../../lib/access'
import { Button } from '../ui/Button'
import { Pill, type PillTone } from '../ui/Pill'
import { TextInput, Select } from '../ui/Field'
import { MasterPicker } from '../masters/MasterPicker'
import { ItemSearch } from './ItemSearch'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { ZohoBillLink } from './ZohoBillLink'
import { loadAgentRateRows, loadBookingPrepaid, savedAgentRate } from '../../lib/agentRates'

/**
 * F4: purchase invoices (vendor and agent bills) on a booking. It reuses the vendor_bills table: a purchase invoice is a row
 * with purchase = true. Staff type items and amounts and upload the vendor's invoice; afterwards they see only the status.
 * Admin sees the upload beside the figures and approves or rejects; Accounts marks payments. Only an approved bill counts as cost.
 */
interface StatusRow { id: string; pi_no: string; vendor_name: string; status: string; reject_reason: string | null; created_at: string }
interface BillLine { id: string; bill_id: string; line_no: number; item_name: string; narration: string | null; amount: number | string; currency: 'INR' | 'USD' }
interface Bill {
  id: string; bill_no: string; vendor_name: string | null; status: string; amount: number | string; currency: string; fx_rate: number | string; amount_inr: number | string
  paid_inr: number | string; locked: boolean; upload_path: string | null; vendor_invoice_no: string | null; due_date: string | null; sac_code: string | null
  gst_rate: number | string | null; reject_reason: string | null
}
interface Pay { id: string; bill_id: string; amount_inr: number | string; utr: string; paid_on: string }
interface DraftLine { key: number; itemId: string | null; item: string; narration: string; amount: string; currency: 'INR' | 'USD' }

const n = (v: unknown) => Number(v ?? 0)
const inr = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const TONE: Record<string, PillTone> = { Waiting: 'wa', Approved: 'ok', 'Part paid': 'wa', Paid: 'ok', Rejected: 'er' }
const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_')
let keySeq = 1
const blank = (): DraftLine => ({ key: keySeq++, itemId: null, item: '', narration: '', amount: '', currency: 'INR' })

/** kind 'booking' (K9b): the same panel on a Kinetic NVOCC booking; `ff` then holds the booking's id and reference. */
export function PurchaseInvoicesPanel({ ff, onClose, kind = 'ff' }: { ff: { id: string; ref: string }; onClose: () => void; kind?: 'ff' | 'booking' }) {
  const onBooking = kind === 'booking'
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const role = String(viewAs ?? user?.role ?? '')
  const access = useAccess()
  const money = access.can('acc.payables.view')
  const isAdmin = role === 'admin'
  const [vendor, setVendor] = useState('')
  const [vendorId, setVendorId] = useState<string | null>(null)
  const [fromBooking, setFromBooking] = useState(false)
  const [testBooking, setTestBooking] = useState(false)
  const [lines, setLines] = useState<DraftLine[]>([blank()])
  const [file, setFile] = useState<File | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [bills, setBills] = useState<Bill[]>([])
  const [bl, setBl] = useState<BillLine[]>([])
  const [pays, setPays] = useState<Pay[]>([])
  const [buyInr, setBuyInr] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    const st = onBooking ? await supabase.rpc('nvocc_purchase_invoice_status', { p_booking: ff.id }) : await supabase.rpc('purchase_invoice_status', { p_ff: ff.id })
    setStatuses((st.data as StatusRow[] | null) ?? [])
    if (!money) return
    const [b, l, p] = await Promise.all([
      supabase.from('vendor_bills').select('*').eq(onBooking ? 'booking_id' : 'ff_shipment_id', ff.id).eq('purchase', true).order('created_at'),
      supabase.from('vendor_bill_lines').select('*').order('line_no'),
      supabase.from('purchase_payments').select('*').order('paid_on'),
    ])
    const rows = (b.data as Bill[] | null) ?? []
    setBills(rows)
    const ids = new Set(rows.map((r) => r.id))
    setBl(((l.data as BillLine[] | null) ?? []).filter((x) => ids.has(x.bill_id)))
    setPays(((p.data as Pay[] | null) ?? []).filter((x) => ids.has(x.bill_id)))
    if (isAdmin && !onBooking) {
      // R2: the agent buy per container type (Admin only on the server), in INR for the comparison
      // 16 Dec: Buy = Payable to line − Rebate from agent on a collect booking, the typed Buy on a prepaid one (lib/agentRates)
      const [arRows, cn, prepaid] = await Promise.all([
        loadAgentRateRows([ff.id]),
        supabase.from('ff_containers').select('size_type').eq('ff_shipment_id', ff.id),
        loadBookingPrepaid(ff.id),
      ])
      const counts = new Map<string, number>()
      for (const c of (cn.data as { size_type: string | null }[] | null) ?? []) if (c.size_type) counts.set(c.size_type, (counts.get(c.size_type) ?? 0) + 1)
      const fx = rows.map((r) => n(r.fx_rate)).find((v) => v > 1) ?? 84
      setBuyInr(arRows.reduce((a, r) => a + (counts.get(r.container_type) ?? 0) * savedAgentRate(r, prepaid).buy * (r.currency === 'USD' ? fx : 1), 0))
    }
  }, [ff.id, money, isAdmin, onBooking])
  useEffect(() => { void load() }, [load])

  // The vendor starts as the booking's agent.
  useEffect(() => {
    if (onBooking) return
    void supabase.from('ff_shipments').select('agent_name, agent_ref, is_test').eq('id', ff.id).maybeSingle().then(({ data }) => {
      const d = data as { agent_name: string | null; agent_ref: string | null; is_test: boolean | null } | null
      setTestBooking(!!d?.is_test)
      if (d?.agent_name) { setVendor(d.agent_name); setVendorId(d.agent_ref); setFromBooking(true) }
    })
  }, [ff.id, onBooking])

  const setLine = (key: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const submit = async () => {
    setMsg('')
    if (!vendor.trim()) { setMsg('Choose the vendor.'); return }
    if (!file) { setMsg('Upload the vendor invoice (PDF or image) first. It is required.'); return }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { setMsg('Only a PDF, JPG or PNG can be uploaded.'); return }
    if (file.size > 20 * 1024 * 1024) { setMsg('The file can be at most 20 MB.'); return }
    const clean = lines.filter((l) => l.item.trim() || l.amount)
    if (!clean.length) { setMsg('Add at least one line.'); return }
    if (clean.some((l) => !l.item.trim() || !(Number(l.amount) > 0))) { setMsg('Every line needs an item and an amount above zero.'); return }
    setBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    const path = `${tenant}/purchase/${ff.id}/${Date.now()}-${safeName(file.name)}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) { setBusy(false); setMsg(up.error.message); return }
    const { error } = await supabase.rpc(onBooking ? 'submit_nvocc_purchase_invoice' : 'submit_purchase_invoice', {
      ...(onBooking ? { p_booking: ff.id } : { p_ff: ff.id }), p_vendor: vendor.trim(), p_vendor_agent: vendorId,
      p_lines: clean.map((l) => ({ item_id: l.itemId, item_name: l.item.trim(), narration: l.narration.trim(), amount: Number(l.amount), currency: l.currency })),
      p_path: path,
    })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setLines([blank()]); setFile(null); setAdding(false)
    setMsg('Saved. It is waiting for Admin approval.')
    await load()
  }

  const viewUpload = async (path: string) => {
    const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
  }

  const form = (
    <div className="space-y-3 rounded-btn border border-line bg-surface-2/50 p-3 text-sm">
      <div>
        <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">Vendor</p>
        {fromBooking ? (
          <p className="font-semibold text-heading">{vendor} <span className="font-normal text-muted">(this booking's agent)</span></p>
        ) : (
          <>
            <MasterPicker master="agent" includeInactive={testBooking} value={vendor} onPick={(p) => { setVendor(p.name); setVendorId(p.id) }} onClear={() => { setVendor(''); setVendorId(null) }} placeholder="Search the vendor in Master Data" />
            <p className="mt-1 text-xs text-muted">Activate agents in Master Data → Agents.</p>
          </>
        )}
      </div>
      {lines.map((l, i) => (
        <div key={l.key} className="grid gap-2 sm:grid-cols-[1.4fr_1.4fr_7rem_5.5rem_auto]">
          <div>
            {l.item ? <p className="rounded-input border border-line bg-surface px-3 py-2 text-sm">{l.item}</p> : (
              <ItemSearch side="Purchase" hideGst label={i === 0 ? '+ Item (purchase side of the item master)' : '+ Item'} onPick={(it) => setLine(l.key, { itemId: it.id, item: it.name, currency: it.default_currency === 'USD' ? 'USD' : 'INR' })} />
            )}
          </div>
          <TextInput placeholder="Short narration" value={l.narration} onChange={(e) => setLine(l.key, { narration: e.target.value })} />
          <TextInput type="number" min="0" step="any" placeholder="Amount" value={l.amount} onChange={(e) => setLine(l.key, { amount: e.target.value })} />
          <Select value={l.currency} onChange={(e) => setLine(l.key, { currency: e.target.value as 'INR' | 'USD' })}><option>INR</option><option>USD</option></Select>
          {lines.length > 1 ? <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>Remove</Button> : <span />}
        </div>
      ))}
      <Button size="sm" variant="ghost" onClick={() => setLines((ls) => [...ls, blank()])}>+ Add another line</Button>
      <div>
        <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">Vendor invoice (PDF or image, required)</p>
        <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-xs" />
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy} onClick={() => void submit()}>{busy ? 'Saving…' : 'Save for approval'}</Button>
        <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setMsg('') }}>Cancel</Button>
      </div>
    </div>
  )

  return (
    <div className="space-y-3 rounded-btn border border-line p-3" data-testid="purchase-invoices">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-heading">Purchase invoices · {ff.ref}</p>
        <div className="flex gap-2">
          {!adding && <Button size="sm" onClick={() => { setAdding(true); setMsg('') }}>+ New purchase invoice</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
      {adding && form}
      {msg && <p className="text-xs text-muted">{msg}</p>}

      {!money && (statuses.length === 0 ? <p className="text-sm text-muted">No purchase invoices on this booking yet.</p> : (
        <table className="w-full text-left text-sm"><tbody>
          {statuses.map((s) => (
            <tr key={s.id} className="border-b border-line last:border-0">
              <td className="py-1.5 font-mono text-xs">{s.pi_no}</td><td>{s.vendor_name}</td>
              <td><Pill tone={TONE[s.status] ?? 'nu'}>{s.status}</Pill>{s.reject_reason && <span className="ml-2 text-xs text-er">{s.reject_reason}</span>}</td>
              <td className="text-xs text-muted">{fmtDate(s.created_at)}</td>
            </tr>
          ))}
        </tbody></table>
      ))}

      {money && (bills.length === 0 ? <p className="text-sm text-muted">No purchase invoices on this booking yet.</p> : bills.map((b) => (
        <BillCard key={b.id} bill={b} lines={bl.filter((x) => x.bill_id === b.id)} pays={pays.filter((x) => x.bill_id === b.id)} isAdmin={isAdmin} buyInr={buyInr} onView={viewUpload} onChanged={load} />
      )))}
    </div>
  )
}

function BillCard({ bill: b, lines, pays, isAdmin, buyInr, onView, onChanged }: { bill: Bill; lines: BillLine[]; pays: Pay[]; isAdmin: boolean; buyInr: number | null; onView: (p: string) => void; onChanged: () => Promise<void> }) {
  const [fx, setFx] = useState(String(n(b.fx_rate) > 1 ? b.fx_rate : ''))
  const [vin, setVin] = useState(b.vendor_invoice_no ?? '')
  const [due, setDue] = useState(b.due_date ?? '')
  const [sac, setSac] = useState(b.sac_code ?? '')
  const [gst, setGst] = useState(b.gst_rate == null ? '' : String(b.gst_rate))
  const [reason, setReason] = useState('')
  const [payAmt, setPayAmt] = useState('')
  const [utr, setUtr] = useState('')
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10))
  const [msg, setMsg] = useState('')
  const [replace, setReplace] = useState<File | null>(null)

  const rate = Number(fx) > 0 ? Number(fx) : 84
  const totalInr = b.status === 'Waiting' || b.status === 'Rejected' ? lines.reduce((a, l) => a + n(l.amount) * (l.currency === 'USD' ? rate : 1), 0) : n(b.amount_inr)
  const over = isAdmin && buyInr != null && buyInr > 0 && totalInr > buyInr + 0.005
  const balance = n(b.amount_inr) - n(b.paid_inr)
  const done = async (p: PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    const { error } = await p
    setMsg(error ? error.message : ok)
    if (!error) await onChanged()
  }

  return (
    <div className={`space-y-2 rounded-btn border p-3 text-sm ${over ? 'border-er bg-ers/30' : 'border-line'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs font-semibold">{b.bill_no}</span>
        <span>{b.vendor_name}</span>
        <Pill tone={TONE[b.status] ?? 'nu'}>{b.status === 'Waiting' ? 'Waiting for Admin approval' : b.status}</Pill>
        {over && <span className="text-xs font-semibold text-er">Above the booking's Buy amount (₹{inr(buyInr ?? 0)})</span>}
        <span className="ml-auto font-semibold">₹{inr(totalInr)}</span>
      </div>
      <table className="w-full text-xs"><tbody>
        {lines.map((l) => <tr key={l.id} className="border-b border-line last:border-0"><td className="py-1">{l.item_name}{l.narration ? <span className="text-muted"> · {l.narration}</span> : null}</td><td className="text-right">{l.currency} {inr(n(l.amount))}</td></tr>)}
      </tbody></table>
      {b.upload_path && <Button size="sm" variant="secondary" onClick={() => onView(b.upload_path as string)}>View vendor invoice</Button>}
      <ZohoBillLink billId={b.id} vendorName={b.vendor_name} status={b.status} />
      {b.status === 'Rejected' && b.reject_reason && <p className="text-xs text-er">Rejected: {b.reject_reason}</p>}

      {isAdmin && !b.locked && (
        <div className="grid gap-2 sm:grid-cols-5">
          <TextInput placeholder="Vendor invoice no." value={vin} onChange={(e) => setVin(e.target.value)} />
          <TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} title="Due date" />
          <TextInput placeholder="SAC" value={sac} onChange={(e) => setSac(e.target.value)} />
          <TextInput type="number" placeholder="GST %" value={gst} onChange={(e) => setGst(e.target.value)} />
          <TextInput type="number" placeholder="INR per USD" value={fx} onChange={(e) => setFx(e.target.value)} />
          <Button size="sm" variant="secondary" onClick={() => void done(supabase.rpc('admin_edit_purchase_invoice', { p_bill: b.id, p_edit: { vendor_invoice_no: vin, due_date: due, sac_code: sac, gst_rate: gst, fx_rate: fx } }), 'Details saved.')}>Save details</Button>
        </div>
      )}
      {b.status === 'Waiting' && isAdmin && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void done(supabase.rpc('decide_purchase_invoice', { p_bill: b.id, p_approve: true, p_reason: null }), 'Approved. It now counts as cost.')}>Approve</Button>
          <TextInput className="min-w-[14rem] flex-1" placeholder="Reason (required to reject)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" variant="secondary" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void done(supabase.rpc('decide_purchase_invoice', { p_bill: b.id, p_approve: false, p_reason: reason }), 'Rejected. The person sees your reason.')}>Reject</Button>
        </div>
      )}
      {(b.status === 'Waiting' || b.status === 'Rejected') && (
        <div className="flex items-center gap-2 text-xs">
          <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setReplace(e.target.files?.[0] ?? null)} />
          <Button size="sm" variant="ghost" disabled={!replace} className="disabled:opacity-50" onClick={async () => {
            if (!replace) return
            const tenant = useAuthStore.getState().activeCompanyId
            const path = `${tenant}/purchase/replace/${Date.now()}-${safeName(replace.name)}`
            const up = await supabase.storage.from('ff-doc-files').upload(path, replace, { contentType: replace.type, upsert: false })
            if (up.error) { setMsg(up.error.message); return }
            await done(supabase.rpc('set_purchase_upload', { p_bill: b.id, p_path: path }), 'Upload replaced.')
          }}>Replace upload</Button>
        </div>
      )}
      {(b.status === 'Approved' || b.status === 'Part paid' || b.status === 'Paid') && (
        <div className="space-y-1 border-t border-line pt-2 text-xs">
          <p>Paid ₹{inr(n(b.paid_inr))} of ₹{inr(n(b.amount_inr))}{b.locked ? ' · locked' : ` · balance ₹${inr(balance)}`}</p>
          {pays.map((p) => <p key={p.id} className="text-muted">₹{inr(n(p.amount_inr))} · UTR {p.utr} · {fmtDate(p.paid_on)}</p>)}
          {!b.locked && (
            <div className="flex flex-wrap items-center gap-2">
              <TextInput type="number" placeholder={`Amount (max ${inr(balance)})`} value={payAmt} onChange={(e) => setPayAmt(e.target.value)} />
              <TextInput placeholder="UTR" value={utr} onChange={(e) => setUtr(e.target.value)} />
              <TextInput type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
              <Button size="sm" onClick={() => void done(supabase.rpc('record_purchase_payment', { p_bill: b.id, p_amount_inr: Number(payAmt), p_utr: utr, p_paid_on: paidOn }), 'Payment recorded.').then(() => { setPayAmt(''); setUtr('') })}>Mark paid</Button>
            </div>
          )}
        </div>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  )
}
