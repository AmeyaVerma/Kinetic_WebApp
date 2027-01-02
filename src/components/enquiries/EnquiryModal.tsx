import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useIsAdmin } from '../finance/shared'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { MasterPicker } from '../masters/MasterPicker'
import { directionOf } from '../../lib/bookingChecks'
import { usePortCountries } from '../../lib/portCountry'
import { PartySearchField } from '../nvocc/PartySearchField'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { letGo, mayClose } from '../../lib/leaveGuard'
import { LOSS_REASONS, boxesOf, type Enquiry, type EnquiryBoxes, type EnquiryStatus, type LossReason } from '../../lib/enquiries'
import '../ops/ops.css'

/**
 * Add or open one enquiry (Admins, and staff who open the list of bookings; SQL 4087). Top: who and what (customer, shipper, Import or Export, POL, POD, FPOD, agent,
 * boxes, the rate we quoted, comments). Bottom: the outcome, Open, Won or Lost. Lost asks for the reason, and for "Rate"
 * the rate it went for. Won offers Convert to booking, which opens New booking filled from this enquiry; the booking, once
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
  /** RKS: the quoted rate of each line of boxes, as typed */
  rates: string[]
  nextCall: string
  validTill: string
  quoted: string
  currency: string
  comments: string
  status: EnquiryStatus
  reason: LossReason | ''
  wanted: string
  lossNote: string
}
const blank = (): Form => ({
  date: todayIst(), direction: '', customer: NONE, shipper: NONE, pol: NONE, pod: NONE, fpod: NONE, agent: NONE,
  boxes: [{ type: '', n: 1 }], rates: [''], nextCall: '', validTill: '', quoted: '', currency: 'USD', comments: '', status: 'Open', reason: '', wanted: '', lossNote: '',
})
const fromRow = (e: Enquiry): Form => ({
  date: e.enquiry_date, direction: e.direction ?? '', customer: { id: e.customer_party_id, name: e.customer_name },
  shipper: { id: e.shipper_party_id, name: e.shipper_name ?? '' }, pol: { id: e.pol_id, name: e.pol ?? '' }, pod: { id: e.pod_id, name: e.pod ?? '' },
  fpod: { id: e.fpod_id, name: e.fpod ?? '' }, agent: { id: e.agent_id, name: e.agent_name ?? '' },
  boxes: e.containers.length ? e.containers : [{ type: '', n: 1 }], rates: e.containers.length ? e.containers.map((c) => { const r = c.rate ?? e.quoted_rate; return r == null ? '' : String(r) }) : [''], nextCall: e.next_call_on ?? '', validTill: e.valid_till ?? '', quoted: e.quoted_rate == null ? '' : String(e.quoted_rate), currency: e.quoted_currency || 'USD',
  comments: e.comments ?? '', status: e.status, reason: e.loss_reason ?? '', wanted: e.wanted_rate == null ? '' : String(e.wanted_rate), lossNote: e.loss_note ?? '',
})
const num = (v: string) => (v.trim() === '' ? null : Number(v))
const badNum = (v: string) => v.trim() !== '' && !(Number(v) >= 0)

export function EnquiryModal({ open, enquiry, bookingRef, nvoccBooking, presetCustomer, onClose, onSaved }: {
  open: boolean
  /** null = Add enquiry */
  enquiry: Enquiry | null
  /** The booking number when the enquiry is linked to a booking. */
  bookingRef?: string | null
  /** Kinetic (change 6 at Kinetic, SQL 1740): the NVOCC booking this enquiry became, when linked. */
  nvoccBooking?: { id: string; ref: string } | null
  /** Add from a party page: the customer is filled in. */
  presetCustomer?: Pick | null
  onClose: () => void
  onSaved: () => void
}) {
  const me = useCurrentUser(), admin = useIsAdmin()
  const navigate = useNavigate()
  // Change 6 at Kinetic (19 Dec): Kinetic converts to an NVOCC booking or a freight booking; RKS converts to a freight booking as before
  const klCo = useCompanyKind() === 'kinetic'
  // F181, F192 at Kinetic (switch enquiry_calls): next call, valid till, a rate per type and one Make the booking. Off, the form is as it was
  const kinetic = !useFeature('enquiry_calls') && klCo
  const [asking, setAsking] = useState(false)
  const [f, setF] = useState<Form>(blank), asIs = useRef('')
  const changed = open && !!asIs.current && JSON.stringify(f) !== asIs.current
  const chose = useRef(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!open) return
    const start = enquiry ? fromRow(enquiry) : { ...blank(), customer: presetCustomer ?? NONE }
    asIs.current = JSON.stringify(start); setF(start)
    chose.current = !!enquiry?.direction
    setErr(''); setBusy(false); setAsking(false)
  }, [open, enquiry, presetCustomer])
  // Import or Export is filled from the two ports while nobody has chosen it; it can still be changed, and a cross trade stays empty
  const countries = usePortCountries([f.pol.id, f.pod.id])
  const byPorts = directionOf(countries[f.pol.id ?? ''], countries[f.pod.id ?? ''])
  const known = !!countries[f.pol.id ?? ''] && !!countries[f.pod.id ?? '']
  useEffect(() => { if (!chose.current && known) setF((x) => {
    const filled = { ...x, direction: byPorts }
    if (JSON.stringify(x) === asIs.current) asIs.current = JSON.stringify(filled) // filled by the screen: that is no typing to ask about on closing
    return filled
  }) }, [byPorts, known])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const pick = (p: { id: string | null; name: string }): Pick => ({ id: p.id, name: p.name })

  // audit F192 (RKS): a rate for each container type; it lands in the booking's Sell. Kinetic keeps its one rate
  const lines = f.boxes.map((b, i) => ({ ...b, rate: kinetic ? undefined : num(f.rates[i] ?? '') }))
  const boxes = lines.filter((b) => b.n > 0 && b.type.trim())
  const firstRate = kinetic ? num(f.quoted) : boxes.find((b) => b.rate != null)?.rate ?? null
  const missing: string[] = []
  if (!f.customer.name.trim()) missing.push('customer')
  if (!f.pol.name.trim()) missing.push('POL')
  if (!f.pod.name.trim()) missing.push('POD')
  if (!boxes.length) missing.push('the boxes (count and type)')
  if (f.boxes.some((b) => b.n > 0 && !b.type.trim())) missing.push('a type for every line of boxes')
  if (kinetic ? badNum(f.quoted) : f.rates.some(badNum)) missing.push('a quoted rate as a number')
  if (f.validTill && f.validTill < f.date) missing.push('a valid-till day after the enquiry')
  if (f.status === 'Lost' && !f.reason) missing.push('the reason it was lost')
  if (f.status === 'Lost' && f.reason === 'rate' && (f.wanted.trim() === '' || badNum(f.wanted))) missing.push('the rate we lost to')
  const samePort = !!f.pol.name && f.pol.name.trim().toLowerCase() === f.pod.name.trim().toLowerCase()
  if (samePort) missing.push('a POD that is not the POL')

  const row = () => ({
    enquiry_date: f.date || todayIst(), direction: f.direction || null,
    customer_party_id: f.customer.id, customer_name: f.customer.name.trim(),
    shipper_party_id: f.shipper.id, shipper_name: f.shipper.name.trim() || null,
    containers: boxes.map((b) => ({ type: b.type.trim(), n: b.n, ...(b.rate == null ? {} : { rate: b.rate }), ...(b.free == null ? {} : { free: b.free }) })),
    pol_id: f.pol.id, pol: f.pol.name, pod_id: f.pod.id, pod: f.pod.name, fpod_id: f.fpod.id, fpod: f.fpod.name || null,
    agent_id: f.agent.id, agent_name: f.agent.name || null,
    quoted_rate: firstRate, quoted_currency: f.currency,
    ...(kinetic ? {} : { next_call_on: f.status === 'Open' ? f.nextCall || null : null, valid_till: f.validTill || null }),
    comments: f.comments.trim() || null,
    status: f.status, loss_reason: f.status === 'Lost' ? f.reason || null : null,
    wanted_rate: f.status === 'Lost' && f.reason === 'rate' ? num(f.wanted) : null,
    loss_note: f.status === 'Lost' ? f.lossNote.trim() || null : null,
    ...(enquiry && f.status === enquiry.status ? {} : { decided_by_name: f.status === 'Open' ? null : me?.name ?? null }),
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
  const convert = async (to: 'freight' | 'nvocc' = 'freight') => {
    const id = await save()
    if (!id) return
    onSaved()
    letGo() // it is saved: opening the booking form is no leaving
    navigate(`${to === 'nvocc' ? '/nvocc' : '/freight'}?fromEnquiry=${id}`)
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
  const linked = (enquiry?.booking_id || (klCo && nvoccBooking)) && enquiry?.status === 'Won'
  const L = 'ops-cap block'
  const I = 'ops-input mt-1 w-full'

  return (
    <Modal open={open} onClose={onClose} changed={changed} wide
      title={enquiry ? `Enquiry ${enquiry.enquiry_no}` : 'Add enquiry'}
      subtitle={enquiry ? `Added ${enquiry.created_by_name ? `by ${enquiry.created_by_name} ` : ''}on ${new Date(enquiry.created_at).toLocaleDateString('en-GB')}.${enquiry.status !== 'Open' && enquiry.decided_by_name ? ` Marked ${enquiry.status} by ${enquiry.decided_by_name}.` : ''}` : 'Record every enquiry, then its result.'}
      footer={<div className="ops flex w-full flex-wrap items-center gap-2">
        {enquiry && admin && <button type="button" className="ops-btn" disabled={busy} onClick={() => void remove()} title="Delete this enquiry"><Trash2 size={13} aria-hidden="true" />Delete</button>}
        <span className="ops-cap mr-auto" role={missing.length ? 'alert' : undefined}>{missing.length ? `Still needed: ${missing.join(', ')}.` : nBoxes ? `${nBoxes} box${nBoxes === 1 ? '' : 'es'}${teu ? `, ${teu} TEU` : ''}` : ''}</span>
        <button type="button" className="ops-btn" onClick={() => { if (mayClose(changed)) onClose() }}>Cancel</button>
        {f.status === 'Won' && !linked && kinetic && <button type="button" className="ops-btn" disabled={!!missing.length || busy} onClick={() => void convert('freight')} data-testid="enquiry-convert-freight">Save and convert to freight booking</button>}
        {f.status === 'Won' && !linked && kinetic && <button type="button" className="ops-btn" disabled={!!missing.length || busy} onClick={() => void convert('nvocc')} data-testid="enquiry-convert-nvocc">Save and convert to NVOCC booking</button>}
        {f.status === 'Won' && !linked && !klCo && <button type="button" className="ops-btn ops-btn-primary" disabled={!!missing.length || busy} onClick={() => void convert()} data-testid="enquiry-convert">Save and make the booking</button>}
        {f.status === 'Won' && !linked && klCo && !kinetic && !asking && <button type="button" className="ops-btn ops-btn-primary" disabled={!!missing.length || busy} onClick={() => setAsking(true)} data-testid="enquiry-convert">Make the booking</button>}
        {f.status === 'Won' && !linked && klCo && !kinetic && asking && <span className="flex items-center gap-2" role="group" aria-label="Which booking?">
          <span className="ops-cap">Which booking?</span>
          <button type="button" autoFocus className="ops-btn ops-btn-primary" disabled={!!missing.length || busy} onClick={() => void convert('nvocc')} data-testid="enquiry-make-nvocc">NVOCC</button>
          <button type="button" className="ops-btn ops-btn-primary" disabled={!!missing.length || busy} onClick={() => void convert('freight')} data-testid="enquiry-make-freight">Freight</button></span>}
        <button type="button" className={`ops-btn ${f.status === 'Won' && !linked && !kinetic ? '' : 'ops-btn-primary'}`} disabled={!!missing.length || busy} onClick={() => void saveAndClose()} data-testid="enquiry-save">{busy ? 'Saving…' : enquiry ? 'Save' : 'Add enquiry'}</button>
      </div>}>
      <div className="ops space-y-5" data-testid="enquiry-form">
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={L}>Enquiry date
            <div className="mt-1"><DateInput value={f.date} onChange={(v: string) => set('date', v)} /></div></label>
          <div className={L}>Import or export
            <div className="mt-1 flex gap-1" role="radiogroup" aria-label="Import or export">
              {(['Import', 'Export'] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={f.direction === d} onClick={() => { chose.current = true; set('direction', f.direction === d ? '' : d) }}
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

        <section>
          <p className="ops-cap">{kinetic ? 'Boxes*' : klCo ? 'Containers, the rate we quoted for one, and the free days at destination when agreed*' : 'Containers and the rate we quoted for one*'}</p>
          <div className="mt-1 space-y-2">
            {f.boxes.map((b, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input className="ops-input w-16 text-right" inputMode="numeric" aria-label="How many" value={b.n || ''}
                  onChange={(e) => set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, n: Math.min(999, Number(e.target.value.replace(/[^0-9]/g, '')) || 0) } : x)))} />
                <span className="ops-muted">×</span>
                <div className="w-48"><MasterPicker master="container_type" value={b.type} onPick={(p) => set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, type: p.name } : x)))} onClear={() => set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, type: '' } : x)))} placeholder="20GP, 40HC" /></div>
                {!kinetic && <input className="ops-input w-28 text-right" inputMode="decimal" aria-label={`Rate quoted for one ${b.type || 'container'}, ${f.currency}`} placeholder={`Rate, ${f.currency}`} value={f.rates[i] ?? ''}
                  onChange={(e) => set('rates', f.boxes.map((_, j) => (j === i ? e.target.value.replace(/[^0-9.]/g, '') : f.rates[j] ?? '')))} />}
                {klCo && !kinetic && <input className="ops-input w-28 text-right" inputMode="numeric" aria-label={`Free days at destination agreed for ${b.type || 'this type'}`} placeholder="Free days" value={b.free ?? ''}
                  onChange={(e) => { const t = e.target.value.replace(/[^0-9]/g, '').slice(0, 3); set('boxes', f.boxes.map((x, j) => (j === i ? { ...x, free: t === '' ? null : Math.min(120, Number(t)) } : x))) }} />}
                {f.boxes.length > 1 && <button type="button" className="ops-btn ops-btn-sm" aria-label="Remove this line" onClick={() => setF((x) => ({ ...x, boxes: x.boxes.filter((_, j) => j !== i), rates: x.boxes.map((_, j) => x.rates[j] ?? '').filter((_, j) => j !== i) }))}><Trash2 size={13} aria-hidden="true" /></button>}
              </div>
            ))}
            <button type="button" className="ops-btn ops-btn-sm" onClick={() => set('boxes', [...f.boxes, { type: '', n: 1 }])}>Add another type</button>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {!kinetic && <>
            <label className={L}>Currency of the rates
              <select className={I} value={f.currency} onChange={(e) => set('currency', e.target.value)}><option>USD</option><option>INR</option><option>EUR</option></select></label>
            <label className={L}>Rate valid till
              <div className="mt-1"><DateInput value={f.validTill} onChange={(v: string) => set('validTill', v)} /></div></label>
            {f.status === 'Open' && <label className={L}>Call the customer next on
              <div className="mt-1"><DateInput value={f.nextCall} onChange={(v: string) => set('nextCall', v)} /></div></label>}
          </>}
          {kinetic && <label className={L}>Rate we quoted (per box)
            <div className="mt-1 flex gap-1">
              <select className="ops-input w-20" aria-label="Currency" value={f.currency} onChange={(e) => set('currency', e.target.value)}><option>USD</option><option>INR</option><option>EUR</option></select>
              <input className="ops-input w-full text-right" inputMode="decimal" value={f.quoted} onChange={(e) => set('quoted', e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" />
            </div></label>}
          <label className={`${L} ${kinetic ? 'sm:col-span-2' : 'sm:col-span-3'}`}>Comments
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
            {linked && enquiry?.booking_id && <span className="ops-cap">Booking <Link className="ops-link font-semibold" to={`/freight/${enquiry.booking_id}`}>{bookingRef ?? 'linked'}</Link></span>}
            {linked && !enquiry?.booking_id && nvoccBooking && <span className="ops-cap">NVOCC booking <Link className="ops-link font-semibold" to={`/nvocc/${nvoccBooking.ref || nvoccBooking.id}`}>{nvoccBooking.ref || 'linked'}</Link></span>}
          </div>
          {f.status === 'Won' && !linked && klCo && !kinetic && <p className="ops-cap mt-2">Make the booking asks NVOCC or Freight and opens New booking with everything from this enquiry, the rates as Sell too.{f.currency === 'EUR' ? ' A rate in EUR is not carried: type it on the booking.' : ''} Until the booking is made, the list shows "booking not made".</p>}
          {f.status === 'Won' && !linked && !klCo && <p className="ops-cap mt-2">Make the booking opens New booking with everything from this enquiry, the USD rates as Sell too. Until the booking is made, the list shows "booking not made".</p>}
          {f.status === 'Won' && !linked && kinetic && <p className="ops-cap mt-2">Convert opens a new NVOCC booking or a new freight booking filled from this enquiry. Once you confirm the booking, it is linked here.</p>}
          {f.status === 'Lost' && (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className={L}>Reason*
                <select className={I} value={f.reason} onChange={(e) => set('reason', e.target.value as LossReason | '')} aria-required="true">
                  <option value="">Choose a reason</option>
                  {LOSS_REASONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select></label>
              {f.reason === 'rate' && (
                <label className={L}>Lost to, rate per container ({f.currency})*
                  <input className={`${I} text-right`} inputMode="decimal" value={f.wanted} onChange={(e) => set('wanted', e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" /></label>
              )}
              <label className={`${L} ${f.reason === 'rate' ? '' : 'sm:col-span-2'}`}>Note
                <input className={I} value={f.lossNote} onChange={(e) => set('lossNote', e.target.value)} maxLength={300} placeholder="Optional" /></label>
            </div>
          )}
        </section>
        {err && <p className="ops-danger text-[12px]" role="alert">{err}</p>}
      </div>
    </Modal>
  )
}
