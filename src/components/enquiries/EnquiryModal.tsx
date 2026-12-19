import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { MasterPicker } from '../masters/MasterPicker'
import { PartySearchField } from '../nvocc/PartySearchField'
import { LOSS_REASONS, boxesOf, type Enquiry, type EnquiryBoxes, type EnquiryStatus, type LossReason } from '../../lib/enquiries'
import { useCompanyKind } from '../../lib/company'
import { ENQUIRY_SOURCES } from '../../pages/kinetic/strategy/klStrategy'
import '../ops/ops.css'

/**
 * Add or open one enquiry (Admin only, SQL 1560). Top: who and what (customer, shipper, Import or Export, POL, POD, FPOD, agent,
 * boxes, the rate we quoted, comments). Bottom: the outcome, Open, Won or Lost. Lost asks for the reason, and for "Rate didn't work"
 * the rate the customer wanted. Won offers Convert to booking, which opens New booking filled from this enquiry; the booking, once
 * confirmed, is linked back here.
 */

interface Pick { id: string | null; name: string }
const NONE: Pick = { id: null, name: '' }
const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

interface Form {
  date: string
  direction: 'Import' | 'Export' | ''
  customer: Pick
  shipper: Pick
  pol: Pick
  pod: Pick
  fpod: Pick
  agent: Pick
  boxes: EnquiryBoxes[]
  quoted: string
  currency: string
  comments: string
  status: EnquiryStatus
  reason: LossReason | ''
  wanted: string
  lossNote: string
  /** 19 Dec strategy data (SQL 1950), shown at Kinetic: where it came from, when (date and time), who won it, how many quotes */
  source: string
  receivedAt: string
  lostTo: string
  quoteVersion: number
}
const blank = (): Form => ({
  date: todayIst(), direction: '', customer: NONE, shipper: NONE, pol: NONE, pod: NONE, fpod: NONE, agent: NONE,
  boxes: [{ type: '', n: 1 }], quoted: '', currency: 'USD', comments: '', status: 'Open', reason: '', wanted: '', lossNote: '',
  source: '', receivedAt: '', lostTo: '', quoteVersion: 1,
})
const fromRow = (e: Enquiry): Form => ({
  date: e.enquiry_date, direction: e.direction ?? '', customer: { id: e.customer_party_id, name: e.customer_name },
  shipper: { id: e.shipper_party_id, name: e.shipper_name ?? '' }, pol: { id: e.pol_id, name: e.pol ?? '' }, pod: { id: e.pod_id, name: e.pod ?? '' },
  fpod: { id: e.fpod_id, name: e.fpod ?? '' }, agent: { id: e.agent_id, name: e.agent_name ?? '' },
  boxes: e.containers.length ? e.containers : [{ type: '', n: 1 }], quoted: e.quoted_rate == null ? '' : String(e.quoted_rate), currency: e.quoted_currency || 'USD',
  comments: e.comments ?? '', status: e.status, reason: e.loss_reason ?? '', wanted: e.wanted_rate == null ? '' : String(e.wanted_rate), lossNote: e.loss_note ?? '',
  ...strategyFrom(e),
})
type StrategyCols = { source?: string | null; received_at?: string | null; lost_to?: string | null; quote_version?: number | null }
const localDt = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16)
}
const strategyFrom = (e: Enquiry) => {
  const x = e as Enquiry & StrategyCols
  return { source: x.source ?? '', receivedAt: localDt(x.received_at), lostTo: x.lost_to ?? '', quoteVersion: Number(x.quote_version) || 1 }
}
const num = (v: string) => (v.trim() === '' ? null : Number(v))
const badNum = (v: string) => v.trim() !== '' && !(Number(v) >= 0)

export function EnquiryModal({ open, enquiry, bookingRef, presetCustomer, onClose, onSaved }: {
  open: boolean
  /** null = Add enquiry */
  enquiry: Enquiry | null
  /** The booking number when the enquiry is linked to a booking. */
  bookingRef?: string | null
  /** Add from a party page: the customer is filled in. */
  presetCustomer?: Pick | null
  onClose: () => void
  onSaved: () => void
}) {
  const me = useCurrentUser()
  const navigate = useNavigate()
  const kinetic = useCompanyKind() === 'kinetic'
  const [f, setF] = useState<Form>(blank)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!open) return
    setF(enquiry ? fromRow(enquiry) : { ...blank(), customer: presetCustomer ?? NONE })
    setErr(''); setBusy(false)
  }, [open, enquiry, presetCustomer])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const pick = (p: { id: string | null; name: string }): Pick => ({ id: p.id, name: p.name })

  const boxes = f.boxes.filter((b) => b.n > 0 && b.type.trim())
  const missing: string[] = []
  if (!f.customer.name.trim()) missing.push('customer')
  if (!f.pol.name.trim()) missing.push('POL')
  if (!f.pod.name.trim()) missing.push('POD')
  if (!boxes.length) missing.push('the boxes (count and type)')
  if (f.boxes.some((b) => b.n > 0 && !b.type.trim())) missing.push('a type for every line of boxes')
  if (badNum(f.quoted)) missing.push('a quoted rate as a number')
  if (f.status === 'Lost' && !f.reason) missing.push('the reason it was lost')
  if (f.status === 'Lost' && f.reason === 'rate' && (f.wanted.trim() === '' || badNum(f.wanted))) missing.push('the rate the customer wanted')
  const samePort = !!f.pol.name && f.pol.name.trim().toLowerCase() === f.pod.name.trim().toLowerCase()
  if (samePort) missing.push('a POD that is not the POL')

  const row = () => ({
    enquiry_date: f.date || todayIst(), direction: f.direction || null,
    customer_party_id: f.customer.id, customer_name: f.customer.name.trim(),
    shipper_party_id: f.shipper.id, shipper_name: f.shipper.name.trim() || null,
    containers: boxes.map((b) => ({ type: b.type.trim(), n: b.n })),
    pol_id: f.pol.id, pol: f.pol.name, pod_id: f.pod.id, pod: f.pod.name, fpod_id: f.fpod.id, fpod: f.fpod.name || null,
    agent_id: f.agent.id, agent_name: f.agent.name || null,
    quoted_rate: num(f.quoted), quoted_currency: f.currency,
    comments: f.comments.trim() || null,
    status: f.status, loss_reason: f.status === 'Lost' ? f.reason || null : null,
    wanted_rate: f.status === 'Lost' && f.reason === 'rate' ? num(f.wanted) : null,
    loss_note: f.status === 'Lost' ? f.lossNote.trim() || null : null,
    ...(enquiry && f.status === enquiry.status ? {} : { decided_by_name: f.status === 'Open' ? null : me?.name ?? null }),
    // the date-time box is India time; it is saved as that instant
    ...(kinetic ? { source: f.source || null, received_at: f.receivedAt ? new Date(`${f.receivedAt}:00+05:30`).toISOString() : null, lost_to: f.status === 'Lost' ? f.lostTo.trim() || null : null, quote_version: Math.max(1, Math.min(99, f.quoteVersion)) } : {}),
  })

  /** Saves; returns the enquiry id, or null when it failed. */
  const save = async (): Promise<string | null> => {
    if (missing.length || busy) return null
    setBusy(true); setErr('')
    const res = enquiry
      ? await supabase.from('enquiries').update(row()).eq('id', enquiry.id).select('id').single()
      : await supabase.from('enquiries').insert({ ...row(), created_by_name: me?.name ?? null }).select('id').single()
    setBusy(false)
    if (res.error) { setErr(res.error.message); return null }
    return (res.data as { id: string }).id
  }
  const saveAndClose = async () => { if (await save()) onSaved() }
  const convert = async () => {
    const id = await save()
    if (!id) return
    onSaved()
    navigate(kinetic ? `/nvocc?new=1&fromEnquiry=${id}` : `/freight?fromEnquiry=${id}`)
  }
  const remove = async () => {
    if (!enquiry || !window.confirm(`Delete enquiry ${enquiry.enquiry_no}? It goes from the list and the reports.`)) return
    setBusy(true)
    const { error } = await supabase.from('enquiries').delete().eq('id', enquiry.id)
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved()
  }

  const { boxes: nBoxes, teu } = boxesOf({ containers: boxes })
  const linked = enquiry?.booking_id && enquiry.status === 'Won'
  const L = 'ops-cap block'
  const I = 'ops-input mt-1 w-full'

  return (
    <Modal open={open} onClose={onClose} wide
      title={enquiry ? `Enquiry ${enquiry.enquiry_no}` : 'Add enquiry'}
      subtitle={enquiry ? `Added ${enquiry.created_by_name ? `by ${enquiry.created_by_name} ` : ''}on ${new Date(enquiry.created_at).toLocaleDateString('en-GB')}. Admin only.` : 'Admin only. Staff never see enquiries.'}
      footer={<div className="ops flex w-full flex-wrap items-center gap-2">
        {enquiry && <button type="button" className="ops-btn" disabled={busy} onClick={() => void remove()} title="Delete this enquiry"><Trash2 size={13} aria-hidden="true" />Delete</button>}
        <span className="ops-cap mr-auto" role={missing.length ? 'alert' : undefined}>{missing.length ? `Still needed: ${missing.join(', ')}.` : nBoxes ? `${nBoxes} box${nBoxes === 1 ? '' : 'es'}${teu ? `, ${teu} TEU` : ''}` : ''}</span>
        <button type="button" className="ops-btn" onClick={onClose}>Cancel</button>
        {f.status === 'Won' && !linked && <button type="button" className="ops-btn" disabled={!!missing.length || busy} onClick={() => void convert()} data-testid="enquiry-convert">Save and convert to booking</button>}
        <button type="button" className="ops-btn ops-btn-primary" disabled={!!missing.length || busy} onClick={() => void saveAndClose()} data-testid="enquiry-save">{busy ? 'Saving…' : enquiry ? 'Save' : 'Add enquiry'}</button>
      </div>}>
      <div className="ops space-y-5" data-testid="enquiry-form">
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={L}>Enquiry date
            <div className="mt-1"><DateInput value={f.date} onChange={(v: string) => set('date', v)} /></div></label>
          <div className={L}>Import or export
            <div className="mt-1 flex gap-1" role="radiogroup" aria-label="Import or export">
              {(['Import', 'Export'] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={f.direction === d} onClick={() => set('direction', f.direction === d ? '' : d)}
                  className={`ops-btn ops-btn-sm ${f.direction === d ? 'ops-btn-primary' : ''}`}>{d}</button>
              ))}
            </div></div>
          <div className="hidden lg:block" />
          <div className={L}>Customer*
            <div className="mt-1"><PartySearchField value={f.customer.name} roles={[]} placeholder="Search or add a customer" allowAdd onSelect={(p) => set('customer', { id: p.id, name: p.name })} onClear={() => set('customer', NONE)} /></div></div>
          <div className={L}>Shipper
            <div className="mt-1"><PartySearchField value={f.shipper.name} roles={[]} placeholder="Search or add a shipper" allowAdd onSelect={(p) => set('shipper', { id: p.id, name: p.name })} onClear={() => set('shipper', NONE)} /></div></div>
          <div className={L}>Agent
            <div className="mt-1"><MasterPicker master="agent" value={f.agent.name} onPick={(p) => set('agent', pick(p))} onClear={() => set('agent', NONE)} placeholder="Search an agent" /></div></div>
          <div className={L}>POL*
            <div className="mt-1"><MasterPicker master="sea_port" value={f.pol.name} onPick={(p) => set('pol', pick(p))} onClear={() => set('pol', NONE)} placeholder="Port of loading" /></div></div>
          <div className={L}>POD*
            <div className="mt-1"><MasterPicker master="sea_port" value={f.pod.name} onPick={(p) => set('pod', pick(p))} onClear={() => set('pod', NONE)} placeholder="Port of discharge" /></div></div>
          <div className={L}>FPOD
            <div className="mt-1"><MasterPicker master="sea_port" value={f.fpod.name} onPick={(p) => set('fpod', pick(p))} onClear={() => set('fpod', NONE)} placeholder="If not the POD" /></div></div>
        </section>
        {kinetic && (
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Where it came from">
            <label className={L}>Came in by
              <select className={I} value={f.source} onChange={(e) => set('source', e.target.value)}>
                <option value="">Not set</option>
                {ENQUIRY_SOURCES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select></label>
            <label className={L}>Received (date and time, India)
              <input type="datetime-local" className={I} value={f.receivedAt} onChange={(e) => set('receivedAt', e.target.value)} /></label>
            <div className={L}>Quotes sent
              <div className="mt-1 flex items-center gap-2">
                <span className="ops-input w-12 text-center" aria-live="polite">{f.quoteVersion}</span>
                <button type="button" className="ops-btn ops-btn-sm" onClick={() => set('quoteVersion', Math.min(99, f.quoteVersion + 1))}>Re-quoted</button>
                {f.quoteVersion > 1 && <button type="button" className="ops-btn ops-btn-sm" onClick={() => set('quoteVersion', f.quoteVersion - 1)} aria-label="One quote fewer">−</button>}
              </div></div>
          </section>
        )}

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
          <label className={L}>Rate we quoted (per box)
            <div className="mt-1 flex gap-1">
              <select className="ops-input w-20" aria-label="Currency" value={f.currency} onChange={(e) => set('currency', e.target.value)}><option>USD</option><option>INR</option><option>EUR</option></select>
              <input className="ops-input w-full text-right" inputMode="decimal" value={f.quoted} onChange={(e) => set('quoted', e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" />
            </div></label>
          <label className={`${L} sm:col-span-2`}>Comments
            <textarea className={I} rows={2} value={f.comments} onChange={(e) => set('comments', e.target.value)} maxLength={1000} placeholder="Anything worth keeping: cargo, timing, what they said" /></label>
        </section>

        <section className="rounded-card border border-border p-3" aria-label="Outcome">
          <div className="flex flex-wrap items-center gap-3">
            <p className="ops-h2">Outcome</p>
            <div className="flex gap-1" role="radiogroup" aria-label="Outcome">
              {(['Open', 'Won', 'Lost'] as const).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={f.status === s} onClick={() => set('status', s)} data-testid={`enquiry-status-${s}`}
                  className={`ops-btn ops-btn-sm ${f.status === s ? 'ops-btn-primary' : ''}`}>{s}</button>
              ))}
            </div>
            {linked && <span className="ops-cap">Booking <Link className="ops-link font-semibold" to={kinetic && bookingRef ? `/nvocc/${bookingRef}` : `/freight/${enquiry?.booking_id}`}>{bookingRef ?? 'linked'}</Link></span>}
          </div>
          {f.status === 'Won' && !linked && <p className="ops-cap mt-2">Convert to booking opens New booking filled from this enquiry. Once you confirm the booking, it is linked here.</p>}
          {f.status === 'Lost' && (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className={L}>Reason*
                <select className={I} value={f.reason} onChange={(e) => set('reason', e.target.value as LossReason | '')} aria-required="true">
                  <option value="">Choose a reason</option>
                  {LOSS_REASONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select></label>
              {f.reason === 'rate' && (
                <label className={L}>Rate the customer wanted ({f.currency})*
                  <input className={`${I} text-right`} inputMode="decimal" value={f.wanted} onChange={(e) => set('wanted', e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" /></label>
              )}
              {kinetic && <label className={L}>Lost to
                <input className={I} value={f.lostTo} onChange={(e) => set('lostTo', e.target.value)} maxLength={120} placeholder="Forwarder or line, if known" /></label>}
              <label className={`${L} ${f.reason === 'rate' || kinetic ? '' : 'sm:col-span-2'}`}>Note
                <input className={I} value={f.lossNote} onChange={(e) => set('lossNote', e.target.value)} maxLength={300} placeholder="Optional" /></label>
            </div>
          )}
        </section>
        {err && <p className="ops-danger text-[12px]" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}
