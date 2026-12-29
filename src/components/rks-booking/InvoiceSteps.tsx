import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { signedUrl } from '../../lib/ffDocs'
import { buildInvoicePdf } from '../invoicing/InvoicePdfButton'
import { askForSale } from '../finance/SaleDuePrompt'
import { DateInput } from '../ui/DateInput'
import { Chip, bkDate, todayIst } from './ui'
import { NV_COST_TYPES, NV_COST_WORD, type NvCostType } from '../../lib/nvCostType'
import { useFeature } from '../../lib/features'

/**
 * Lifecycle > Billing (Siddharth, 23 Dec; SQL 2960): every sales invoice made in Invoicing stands here by itself, the freight one on its step, each local one as
 * its own step, "Local invoice 2 sent to customer". Nothing marks itself: the round tick does. "+ Others" adds one that was not made in the ERP, sales or purchase,
 * line, customer or someone else; a purchase added here is in the booking's purchase list too.
 */
export interface InvStep {
  id: string; side: 'sales' | 'purchase'; kind: 'freight' | 'local' | 'other'; no?: number | null; party: 'customer' | 'line' | 'other'; who: string; title?: string | null
  on: string | null; by: string | null; ready: boolean; may_remove: boolean
  invoice?: { id: string; ref: string; doc: string; approved: boolean } | null; file?: { path: string | null; name: string } | null
}
export interface InvSteps { /** NVOCC (SQL 2970): the line's freight invoice is in already */ line_freight?: boolean; may: boolean; may_buy: boolean; line: string | null; customer: string | null; next_local: number; rows: InvStep[] }

/** A freight booking, or a Kinetic NVOCC booking (SQL 2970). */
export type InvScope = { ffId: string; bookingId?: undefined; bookingRef?: undefined } | { bookingId: string; bookingRef: string; ffId?: undefined }

export function useInvoiceSteps(id: string | undefined, on: boolean, nvocc = false) {
  const [data, setData] = useState<InvSteps | null>(null), [none, setNone] = useState(false)
  const load = useCallback(async () => {
    if (!on || !id) { setData(null); return }
    const { data: d, error } = await (nvocc ? supabase.rpc('kl_invoice_steps_list', { p_booking: id }) : supabase.rpc('ff_invoice_steps_list', { p_ff: id }))
    setData((was) => (error ? was : (d as InvSteps | null))); setNone(!error && !d)
  }, [id, on, nvocc])
  useEffect(() => { void load() }, [load])
  return { data, /** the database answered: this person does not see these steps, so they are not theirs to tick */ none, reload: load }
}

export const invStepName = (r: InvStep): string =>
  `${r.kind === 'freight' ? 'Freight invoice' : r.kind === 'local' ? `${r.title || 'Local invoice'} ${r.no ?? ''}`.trim() : r.title || 'Other invoice'} ${r.side === 'sales' ? 'sent to' : 'received from'} ${r.who}`

/** What it is and a way to open it: the ERP invoice's own PDF, or the file that was uploaded. */
export function InvoiceLine({ r }: { r: InvStep }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const open = async () => {
    const tab = window.open('', '_blank')
    setErr(''); setBusy(true)
    const url = r.invoice ? await buildInvoicePdf(r.invoice.id).then((x) => URL.createObjectURL(x.blob), () => null) : r.file?.path ? await signedUrl(r.file.path) : null
    setBusy(false)
    if (!url) { tab?.close(); setErr('It could not be opened.'); return }
    if (tab) { tab.opener = null; tab.location.href = url }
  }
  const name = r.invoice?.ref ?? r.file?.name
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
      {name ? (r.invoice || r.file?.path
        ? <button type="button" className="bk-link inline-flex max-w-full items-center gap-1 font-semibold" disabled={busy} onClick={() => void open()} data-testid="inv-step-open"><span className="truncate">{name}</span><ExternalLink size={12} className="shrink-0" aria-hidden="true" /></button>
        : <span className="bk-muted">{name}</span>) : <span className="bk-muted">No file added</span>}
      {r.invoice && <Chip kind={r.invoice.approved ? 'delivered' : 'customs'}>{r.invoice.doc === 'Tax Invoice' ? 'Tax invoice' : r.invoice.approved ? 'Proforma, approved' : 'Proforma, not approved yet'}</Chip>}
      {err && <span className="bk-danger">{err}</span>}
    </span>
  )
}

/** One invoice as a step of its own. */
export function InvoiceStepRow({ r, may, onChanged }: { r: InvStep; may: boolean; onChanged: (text: string) => void }) {
  const [ask, setAsk] = useState<'date' | 'remove' | null>(null)
  const [date, setDate] = useState(todayIst())
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const name = invStepName(r)
  const run = async (p: PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setBusy(true); setErr('')
    const { error } = await p
    setBusy(false)
    if (error) setErr(error.message); else { setAsk(null); onChanged(ok) }
  }
  const press = may && r.side === 'sales' && r.ready
  return (
    <li className="px-4 py-3" data-testid="inv-step">
      <div className="flex flex-wrap items-start gap-3">
        {r.on
          ? (may && r.side === 'sales' ? <button type="button" className="bk-step-done" disabled={busy} title="Press to mark it not sent" aria-label={`Mark not sent: ${name}`} onClick={() => void run(supabase.rpc('ff_invoice_step_mark', { p_id: r.id, p_on: null }), `${name}: not sent.`)}><Check size={13} strokeWidth={3} aria-hidden="true" /></button>
            : <span className="bk-step-done"><Check size={13} strokeWidth={3} aria-hidden="true" /></span>)
          : <button type="button" className="bk-step-open" disabled={!press || busy} title={press ? 'Mark it sent' : r.ready ? undefined : 'It can be marked sent once it is approved'} aria-label={`Mark sent: ${name}`} data-testid="inv-step-mark" onClick={() => { setDate(todayIst()); setAsk('date') }}><Check size={13} strokeWidth={3} className="bk-step-ghost" aria-hidden="true" /></button>}
        <div className="min-w-0 flex-1">
          <p className={`text-[13px] ${r.on ? 'font-medium' : 'bk-text-2'}`}>{name}</p>
          <InvoiceLine r={r} />
          {!r.on && r.side === 'sales' && <p className="bk-muted mt-0.5 text-[11px]">{r.ready ? 'Not marked sent yet.' : 'Can be marked sent once it is approved.'}</p>}
          {r.on && r.by && <p className="bk-muted mt-0.5 text-[11px]">{r.side === 'sales' ? 'Sent' : 'Added'}, {r.by}</p>}
        </div>
        <span className="bk-mono text-right text-[12px]">{r.on ? bkDate(r.on, true) : ''}</span>
        {r.may_remove && ask !== 'remove' && <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm bk-muted" aria-label={`Remove ${name}`} title="Remove" onClick={() => setAsk('remove')}><Trash2 size={14} aria-hidden="true" /></button>}
      </div>
      {ask === 'date' && (
        <div className="bk-note mt-3 flex flex-wrap items-end gap-2">
          <label className="bk-label">Date sent<DateInput aria-label="Date sent" className="mt-1" value={date} onChange={setDate} /></label>
          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy || !date} data-testid="inv-step-sent" onClick={() => void run(supabase.rpc('ff_invoice_step_mark', { p_id: r.id, p_on: date }), `${name}: marked sent.`)}>{busy ? 'Saving' : 'Mark sent'}</button>
          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAsk(null)}>Cancel</button>
        </div>
      )}
      {ask === 'remove' && (
        <div className="bk-note mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          <span>Remove this{r.side === 'purchase' ? ' here and from the purchase list' : ''}?</span>
          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void run(supabase.rpc('ff_invoice_step_remove', { p_id: r.id }), `${name}: removed.`)}>Remove</button>
          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setAsk(null)}>Keep</button>
        </div>
      )}
      {err && <p role="alert" className="bk-danger mt-2 text-[12px]">{err}</p>}
    </li>
  )
}

type Pick = 'purchase' | 'sales'
/** "+ Others": an invoice that was not made in the ERP. */
export function OtherInvoice({ scope, data, onChanged }: { scope: InvScope; data: InvSteps; onChanged: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const [side, setSide] = useState<Pick>('sales')
  const [party, setParty] = useState<InvStep['party']>('customer')
  const [who, setWho] = useState('')
  const [which, setWhich] = useState('') // sales: "1", "2"… or "other"
  const [title, setTitle] = useState('')
  const [buy, setBuy] = useState<'local' | 'freight' | NvCostType>('local') // NVOCC has no line invoice steps, so the line's own invoices come in here
  const [no, setNo] = useState('')
  const [on, setOn] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const pick = useRef<HTMLInputElement>(null)
  const types = useFeature('purchase_once') && !!scope.bookingId // SQL 3660: what the invoice is for, whoever sent it
  if (!data.may) return null
  const used = new Set(data.rows.filter((r) => r.side === 'sales' && r.kind === 'local').map((r) => r.no))
  const locals = Array.from({ length: Math.max(data.next_local, 1) + 2 }, (_, i) => i + 1)
  const local = side === 'sales' && which !== 'other'
  const start = () => { setOpen(true); setSide('sales'); setParty('customer'); setWho(''); setWhich(String(locals.find((n) => !used.has(n)) ?? data.next_local)); setTitle(''); setBuy(types ? 'other' : 'local'); setNo(''); setOn(''); setFile(null); setErr('') }
  const lineBuy = !!scope.bookingId && side === 'purchase' && (types || party === 'line') && buy !== 'other'
  const target = party === 'other' ? who.trim() || '…' : party === 'line' ? data.line || 'the line' : side === 'purchase' ? data.customer || 'the customer' : 'customer'
  const label = `${local ? `Local invoice ${which}` : title.trim() || (lineBuy ? (types ? `${NV_COST_WORD[buy as NvCostType]} invoice` : `Line ${buy} invoice`) : 'Other invoice')} ${side === 'sales' ? 'sent to' : 'received from'} ${target}`
  const save = async () => {
    setErr('')
    if (party === 'other' && !who.trim()) { setErr('Type the name.'); return }
    if (side === 'purchase' && !file) { setErr('Choose the invoice file.'); return }
    if (file && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { setErr('Only a PDF, JPG or PNG can be uploaded.'); return }
    if (file && file.size > 15 * 1024 * 1024) { setErr('A file can be at most 15 MB.'); return }
    setBusy(true)
    let path: string | null = null
    if (file) {
      const t = useAuthStore.getState().activeCompanyId, n = `${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-100)}`
      path = side === 'purchase' ? `${t}/purchase-bills/${scope.ffId ?? scope.bookingId}/${n}` : scope.bookingId ? `${t}/nvocc-invoices/${scope.bookingId}/${n}` : `${t}/${scope.ffId}/STEP_FILE/${n}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
      if (up.error) { setBusy(false); setErr(up.error.message); return }
    }
    const { error } = await supabase.rpc('ff_invoice_step_add', { p: { ...(scope.bookingId ? { booking: scope.bookingId } : { ff: scope.ffId }), buy_kind: lineBuy || (types && side === 'purchase') ? buy : null, side, kind: local ? 'local' : 'other', no: local ? which : null, party, party_name: party === 'other' ? who : null, title: local ? null : title, on: on || null, path, file_name: file?.name ?? null, size: file?.size ?? null, type: file?.type ?? null, vendor_no: side === 'purchase' ? no : null } })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setOpen(false)
    window.dispatchEvent(new Event('purchase-docs-changed'))
    if (lineBuy && buy !== 'slot') askForSale({ ...scope, kind: types ? 'local' : buy as 'local' | 'freight', files: 1, vendor: types })
    onChanged(side === 'purchase' ? `${label}: added. It is in the booking's purchase list too, to link with its sales invoice.` : `${label}: added${on ? ' and marked sent' : ', not marked sent yet'}.`)
  }
  const seg = <T extends string>(value: T, set: (v: T) => void, list: [T, string, boolean?][], name: string) => (
    <span role="group" aria-label={name} className="inline-flex flex-wrap gap-1">{list.map(([k, l, off]) => <button key={k} type="button" aria-pressed={value === k} disabled={off} onClick={() => set(k)} className={`bk-btn bk-btn-sm ${value === k ? 'bk-btn-primary' : 'bk-btn-ghost'}`}>{l}</button>)}</span>
  )
  return (
    <li className="px-4 py-3">
      {!open ? <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={start} data-testid="inv-other-open"><Plus size={14} aria-hidden="true" /> Others</button> : (
        <div className="bk-note space-y-3" data-testid="inv-other">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {seg(side, setSide, [['sales', 'Sales (sent)'], ['purchase', 'Purchase (received)', !data.may_buy]], 'Sales or purchase')}
            <span className="inline-flex flex-wrap items-center gap-2"><span className="bk-muted text-[12px]">{side === 'sales' ? 'Sent to' : 'Received from'}</span>{seg(party, setParty, [['line', 'Line'], ['customer', 'Customer'], ['other', 'Someone else']], side === 'sales' ? 'Sent to' : 'Received from')}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {side === 'sales' && <label className="bk-label">Which invoice<select className="bk-input mt-1" value={which} onChange={(e) => setWhich(e.target.value)} data-testid="inv-other-which">
              {locals.map((n) => <option key={n} value={n} disabled={used.has(n)}>{`Local ${n}${used.has(n) ? ' (already here)' : ''}`}</option>)}<option value="other">Other</option></select></label>}
            {party === 'other' && <label className="bk-label">Name<input className="bk-input mt-1" value={who} onChange={(e) => setWho(e.target.value)} placeholder="e.g. transporter or CHA" /></label>}
            {types && side === 'purchase' && <label className="bk-label">What it is for<select className="bk-input mt-1" value={buy} onChange={(e) => setBuy(e.target.value as NvCostType)} data-testid="inv-other-buy">{NV_COST_TYPES.map((k) => <option key={k} value={k}>{NV_COST_WORD[k]}</option>)}</select></label>}
            {!types && !!scope.bookingId && side === 'purchase' && party === 'line' && <label className="bk-label">Which invoice<select className="bk-input mt-1" value={buy} onChange={(e) => setBuy(e.target.value as 'local' | 'freight' | 'other')} data-testid="inv-other-buy"><option value="local">Line local invoice</option><option value="freight" disabled={!!data.line_freight}>Line freight invoice{data.line_freight ? ' (already in)' : ''}</option><option value="other">Other</option></select></label>}
            {!local && !lineBuy && <label className="bk-label">What it is for (optional)<input className="bk-input mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Storage invoice" /></label>}
            {side === 'purchase' && <label className="bk-label">Their invoice no. (optional)<input className="bk-input mt-1" value={no} onChange={(e) => setNo(e.target.value)} /></label>}
            <label className="bk-label">{side === 'sales' ? 'Date sent (leave empty if not sent yet)' : 'Date received'}<DateInput aria-label="Date" className="mt-1" value={on} onChange={setOn} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" data-testid="inv-other-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => pick.current?.click()}>{file ? 'Change file' : 'Choose file'}</button>
            <span className="bk-muted min-w-0 truncate">{file ? file.name : side === 'purchase' ? 'PDF, JPG or PNG' : 'PDF, JPG or PNG (optional)'}</span>
          </div>
          <p className="text-[12.5px]"><span className="bk-muted">New step:</span> <b className="font-semibold">{label}</b></p>
          {err && <p role="alert" className="bk-danger text-[12px]">{err}</p>}
          <div className="flex gap-2"><button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void save()} data-testid="inv-other-save">{busy ? 'Saving' : 'Add'}</button><button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button></div>
        </div>
      )}
    </li>
  )
}
