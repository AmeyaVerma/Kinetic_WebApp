import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { MasterPicker } from '../masters/MasterPicker'
import { PartySearchField } from '../nvocc/PartySearchField'
import { SOURCE_LABEL, type QuoteBoxes, type QuoteSource } from '../../lib/quoteRequests'
import '../ops/ops.css'

/**
 * A quote request that came by mail, phone, WhatsApp or a visit (portal requests arrive by themselves). Staff and Admins.
 * The database numbers it (QR-0001) and makes its enquiry.
 */
interface Pick { id: string | null; name: string }
const NONE: Pick = { id: null, name: '' }

export function NewQuoteRequest({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const me = useCurrentUser()
  const blank = { source: 'mail' as QuoteSource, customer: NONE, contact: '', email: '', phone: '', direction: 'Export' as 'Export' | 'Import', service: 'NVOCC' as 'NVOCC' | 'Forwarding',
    pol: NONE, pod: NONE, fpod: NONE, boxes: [{ type: '', n: 1 }] as QuoteBoxes[], cargoDate: '', commodity: '', remarks: '' }
  const [f, setF] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setF(blank); setErr(''); setBusy(false) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }))
  const boxes = f.boxes.filter((b) => b.n > 0 && b.type.trim())
  const missing = [!f.customer.name.trim() && 'customer', !f.pol.name.trim() && 'POL', !f.pod.name.trim() && 'POD', !boxes.length && 'the boxes (count and type)'].filter(Boolean) as string[]

  const save = async () => {
    if (missing.length || busy) return
    setBusy(true); setErr('')
    const { data, error } = await supabase.from('quote_requests').insert({
      source: f.source, customer_party_id: f.customer.id, customer_name: f.customer.name.trim(), contact_name: f.contact, contact_email: f.email, contact_phone: f.phone,
      direction: f.direction, service: f.service, pol: f.pol.name, pod: f.pod.name, fpod: f.fpod.name || null,
      containers: boxes.map((b) => ({ type: b.type.trim(), n: b.n })), cargo_date: f.cargoDate || null, commodity: f.commodity, remarks: f.remarks, created_by_name: me?.name ?? null,
    }).select('id').single()
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved((data as { id: string }).id)
  }

  const L = 'ops-cap block'
  const I = 'ops-input mt-1 w-full'
  return (
    <Modal open={open} onClose={onClose} wide title="New quote request" subtitle="For a request that came by mail, phone or WhatsApp. Portal requests come in by themselves."
      footer={<div className="ops flex w-full flex-wrap items-center gap-2">
        <span className="ops-cap mr-auto" role={missing.length ? 'alert' : undefined}>{missing.length ? `Still needed: ${missing.join(', ')}.` : ''}</span>
        <button type="button" className="ops-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="ops-btn ops-btn-primary" disabled={!!missing.length || busy} onClick={() => void save()} data-testid="quote-request-save">{busy ? 'Saving…' : 'Add request'}</button>
      </div>}>
      <div className="ops space-y-4">
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className={L}>Came by
            <select className={I} value={f.source} onChange={(e) => set('source', e.target.value as QuoteSource)}>
              {(['mail', 'phone', 'whatsapp', 'visit'] as QuoteSource[]).map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
            </select></label>
          <label className={L}>Service
            <select className={I} value={f.service} onChange={(e) => set('service', e.target.value as 'NVOCC' | 'Forwarding')}><option value="NVOCC">NVOCC</option><option value="Forwarding">Freight forwarding</option></select></label>
          <label className={L}>Import or export
            <select className={I} value={f.direction} onChange={(e) => set('direction', e.target.value as 'Export' | 'Import')}><option>Export</option><option>Import</option></select></label>
          <div className={`${L} sm:col-span-3`}>Customer*
            <div className="mt-1"><PartySearchField value={f.customer.name} roles={[]} placeholder="Search or add a customer" allowAdd onSelect={(p) => set('customer', { id: p.id, name: p.name })} onClear={() => set('customer', NONE)} /></div></div>
          <label className={L}>Contact person<input className={I} value={f.contact} onChange={(e) => set('contact', e.target.value)} /></label>
          <label className={L}>Email<input className={I} type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></label>
          <label className={L}>Phone or WhatsApp<input className={I} value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+91…" /></label>
          <div className={L}>POL*<div className="mt-1"><MasterPicker master="sea_port" value={f.pol.name} onPick={(p) => set('pol', { id: p.id, name: p.name })} onClear={() => set('pol', NONE)} placeholder="Port of loading" /></div></div>
          <div className={L}>POD*<div className="mt-1"><MasterPicker master="sea_port" value={f.pod.name} onPick={(p) => set('pod', { id: p.id, name: p.name })} onClear={() => set('pod', NONE)} placeholder="Port of discharge" /></div></div>
          <div className={L}>FPOD<div className="mt-1"><MasterPicker master="sea_port" value={f.fpod.name} onPick={(p) => set('fpod', { id: p.id, name: p.name })} onClear={() => set('fpod', NONE)} placeholder="If not the POD" /></div></div>
        </section>
        <section>
          <p className="ops-cap">Boxes*</p>
          <div className="mt-1 space-y-2">
            {f.boxes.map((b, i) => (
              <div key={i} className="flex items-center gap-2">
                <input className="ops-input w-16 text-right" inputMode="numeric" aria-label="How many" value={b.n || ''}
                  onChange={(e) => set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, n: Math.min(999, Number(e.target.value.replace(/[^0-9]/g, '')) || 0) } : x)))} />
                <span className="ops-muted">×</span>
                <div className="w-48"><MasterPicker master="container_type" value={b.type} onPick={(p) => set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, type: p.name } : x)))} onClear={() => set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, type: '' } : x)))} placeholder="20GP, 40HC" /></div>
                {f.boxes.length > 1 && <button type="button" className="ops-btn ops-btn-sm" aria-label="Remove this line" onClick={() => set('boxes', f.boxes.filter((_, j) => j !== i))}><Trash2 size={13} aria-hidden="true" /></button>}
              </div>
            ))}
            <button type="button" className="ops-btn ops-btn-sm" onClick={() => set('boxes', [...f.boxes, { type: '', n: 1 }])}>Add another type</button>
          </div>
        </section>
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className={L}>Cargo ready<div className="mt-1"><DateInput value={f.cargoDate} onChange={(v: string) => set('cargoDate', v)} /></div></label>
          <label className={`${L} sm:col-span-2`}>Cargo<input className={I} value={f.commodity} onChange={(e) => set('commodity', e.target.value)} placeholder="Ceramic tiles, palletised" /></label>
          <label className={`${L} sm:col-span-3`}>Remarks<textarea className={I} rows={2} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} maxLength={1000} /></label>
        </section>
        {err && <p className="ops-danger text-[12px]" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}
