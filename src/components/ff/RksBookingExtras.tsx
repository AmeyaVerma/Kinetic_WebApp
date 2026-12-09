import { useCallback, useEffect, useState } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate } from '../../lib/dates'
import type { FfShipment } from '../../lib/types'
import { openInTab } from '../../lib/openFile'
import { bookingLocked } from '../../lib/bookingLock'
import { useAccess } from '../../lib/access'
import { RksBookingWizard } from './RksBookingWizard'

/**
 * Spec v3 Phase 3 extras for an RKS booking, each backed by a server function that enforces the rule:
 *  - One status plus an optional On hold or Cancelled flag with a reason (C14)
 *  - Exceptions: Rolled, Vessel delayed, Missed cut-off, Customs hold, Damage, Shortage (I4)
 *  - Hazardous cargo: UN number, IMO class and the MSDS PDF (A9)
 *  - Customs and checklist: shipping bill or bill of entry, commercial invoice, packing list (I3)
 */

const ROLES_OPS = ['admin', 'ops', 'documentation']
const ROLES_HOLD = ['admin', 'ops', 'documentation', 'sales', 'finance', 'management']
const HOLD_REASONS = ['Customer asked', 'Documents missing', 'Payment pending', 'Line or vessel issue', 'Customs issue', 'Other']
const MAX_BYTES = 10 * 1024 * 1024

/** The On hold / Cancelled flag, shown in the booking header. */
export function RksFlagBar({ shipment }: { shipment: FfShipment }) {
  const role = String(useCurrentUser()?.role ?? '')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const [asking, setAsking] = useState<'hold' | 'cancel' | null>(null)
  const access = useAccess()
  const [reuseOpen, setReuseOpen] = useState(false)
  // Reuse booking: shown only with the tick, and only while the server says nothing blocks it (issued invoice, Zoho, BL, closed ...)
  const [reuseBlockers, setReuseBlockers] = useState<string[] | null>(null)
  useEffect(() => {
    if (!shipment.dbId || !access.can('rb.reuse.use')) { setReuseBlockers(null); return }
    let live = true
    void Promise.resolve(supabase.rpc('booking_reuse_blockers', { p_id: shipment.dbId })).then(({ data }) => { if (live) setReuseBlockers(Array.isArray(data) ? (data as string[]) : null) })
    return () => { live = false }
  }, [shipment.dbId, shipment.closedAt, shipment.reusedAt, access])
  const [holdWhy, setHoldWhy] = useState(HOLD_REASONS[0])
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const cancelled = shipment.workflowStatus === 'Cancelled'
  const can = ROLES_OPS.includes(role)
  const canHold = ROLES_HOLD.includes(role)
  const isAdmin = role === 'admin'

  const run = async (flag: string, why: string | null) => {
    setMsg('')
    const { error } = await supabase.rpc('set_ff_flag', { p_id: shipment.dbId, p_flag: flag, p_reason: why })
    if (error) { setMsg(error.message); return }
    setAsking(null); setReason('')
    await fetchFfShipments()
  }
  const requestResume = async () => {
    setMsg('')
    const { error } = await supabase.rpc('request_booking_resume', { p_id: shipment.dbId, p_note: reason || null })
    if (error) { setMsg(error.message); return }
    setReason(''); setMsg('Resume request sent to an Admin.')
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {shipment.onHold && <span title={shipment.holdReason ?? ''} className="rounded-full bg-was px-2.5 py-[3px] text-[11.5px] font-semibold text-wa">On hold: {shipment.holdReason}</span>}
      {cancelled && <span title={shipment.cancelledReason ?? ''} className="rounded-full bg-ers px-2.5 py-[3px] text-[11.5px] font-semibold text-er">Cancelled: {shipment.cancelledReason}</span>}
      {canHold && !cancelled && !shipment.onHold && <Button size="sm" variant="secondary" onClick={() => setAsking('hold')}>Hold</Button>}
      {canHold && shipment.onHold && (isAdmin
        ? <Button size="sm" variant="secondary" onClick={() => void run('unhold', null)}>Resume</Button>
        : <Button size="sm" variant="secondary" onClick={() => void requestResume()}>Request resume</Button>)}
      {access.can('rb.reuse.use') && reuseBlockers !== null && reuseBlockers.length === 0 && <Button size="sm" variant="secondary" onClick={() => { setMsg(''); setReuseOpen(true) }}>Reuse booking</Button>}
      {can && !cancelled && !shipment.closedAt && <Button size="sm" variant="ghost" className="text-accent-coral" onClick={() => setAsking('cancel')}>Cancel booking</Button>}
      {!cancelled && <RksCloseBar shipment={shipment} />}
      {asking && (
        <div className="flex w-full flex-wrap items-center gap-2">
          {asking === 'hold' && <select className="rounded-btn border border-line bg-card px-2 py-1 text-sm" value={holdWhy} onChange={(e) => setHoldWhy(e.target.value)}>{HOLD_REASONS.map((r) => <option key={r}>{r}</option>)}</select>}
          <TextInput className="max-w-xs" placeholder={asking === 'hold' ? 'Note (required)' : 'Reason (required)'} value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" disabled={!reason.trim()} onClick={() => void run(asking, asking === 'hold' ? `${holdWhy}: ${reason}` : reason)}>{asking === 'hold' ? 'Hold' : 'Cancel the booking'}</Button>
          <Button size="sm" variant="ghost" onClick={() => { setAsking(null); setMsg('') }}>Back</Button>
        </div>
      )}
      {msg && <p className="w-full text-xs text-accent-coral">{msg}</p>}
      {shipment.dbId && (
        <RksBookingWizard
          open={reuseOpen}
          reuseOf={{ dbId: shipment.dbId, ref: shipment.ref }}
          onClose={() => setReuseOpen(false)}
          onCreated={(r) => { setReuseOpen(false); setMsg(r === 'requested' ? 'Reuse request sent to an Admin. It shows the old and new values side by side in Approvals.' : 'Booking reused. The number is unchanged; the old details are in the history.') }}
        />
      )}
    </div>
  )
}

/**
 * 7 Dec (Phase 35): Close booking. Needs the lifecycle's "job closed" step ticked and every Tax Invoice / Debit Note paid; the request goes
 * to an Admin (an Admin closes at once). Closed = read-only on the server. "Request edit" asks an Admin to open it for some hours or until
 * closed again; "Close again" ends an open edit early.
 */
function RksCloseBar({ shipment }: { shipment: FfShipment }) {
  const role = String(useCurrentUser()?.role ?? '')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const [asking, setAsking] = useState<'close' | 'edit' | null>(null)
  const [note, setNote] = useState('')
  const [hours, setHours] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [blockers, setBlockers] = useState<string[] | null>(null)
  const isAdmin = role === 'admin'
  const locked = bookingLocked(shipment)
  const open = !!shipment.closedAt && !locked

  useEffect(() => {
    if (shipment.closedAt || !shipment.dbId) { setBlockers(null); return }
    void supabase.rpc('booking_close_blockers', { p_ff: shipment.dbId }).then(({ data }) => setBlockers((data as string[] | null) ?? []))
  }, [shipment.dbId, shipment.closedAt, shipment.lcClosed])

  const close = async () => {
    setMsg(null)
    const { data, error } = await supabase.rpc('request_booking_close', { p_ff: shipment.dbId, p_note: note.trim() || null })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAsking(null); setNote('')
    setMsg({ ok: true, text: data === 'closed' ? 'Booking closed. It is read-only now.' : 'Close request sent to an Admin.' })
    await fetchFfShipments()
  }
  const requestEdit = async () => {
    setMsg(null)
    const h = hours.trim() ? Number(hours) : null
    const { data, error } = await supabase.rpc('request_booking_reopen', { p_ff: shipment.dbId, p_reason: note, p_hours: h })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAsking(null); setNote(''); setHours('')
    setMsg({ ok: true, text: data === 'reopened' ? 'Open for editing.' : 'Edit request sent to an Admin.' })
    await fetchFfShipments()
  }
  const reclose = async () => {
    const { error } = await supabase.rpc('reclose_booking', { p_ff: shipment.dbId })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Closed again.' })
    if (!error) await fetchFfShipments()
  }

  return (
    <>
      {shipment.closedAt && <span data-testid="booking-closed" title={`Closed by ${shipment.closedBy ?? '—'} on ${fmtDate(shipment.closedAt)}`} className="rounded-full bg-surface-2 px-2.5 py-[3px] text-[11.5px] font-semibold text-heading">{locked ? 'Closed · read-only' : `Closed · open for edit${shipment.reopenUntil && !shipment.reopenUntil.startsWith('infinity') && new Date(shipment.reopenUntil).getFullYear() < 9999 ? ' until ' + new Date(shipment.reopenUntil).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : ''}`}</span>}
      {!shipment.closedAt && <Button size="sm" variant="secondary" disabled={!!blockers?.length} title={blockers?.length ? 'Not yet: ' + blockers.join('; ') : undefined} onClick={() => setAsking('close')} data-testid="close-booking">Close booking</Button>}
      {locked && <Button size="sm" variant="secondary" onClick={() => setAsking('edit')}>Request edit</Button>}
      {open && <Button size="sm" variant="ghost" onClick={() => void reclose()}>Close again</Button>}
      {!shipment.closedAt && !!blockers?.length && <span className="text-[11px] text-muted">Close needs: {blockers.join('; ')}.</span>}
      {asking && (
        <div className="flex w-full flex-wrap items-center gap-2">
          <TextInput className="max-w-xs" placeholder={asking === 'close' ? 'Note (optional)' : 'Reason for editing (required)'} value={note} onChange={(e) => setNote(e.target.value)} />
          {asking === 'edit' && <TextInput className="w-40" type="number" min={1} max={720} placeholder="Hours (empty = until closed again)" value={hours} onChange={(e) => setHours(e.target.value)} />}
          <Button size="sm" disabled={asking === 'edit' && !note.trim()} onClick={() => void (asking === 'close' ? close() : requestEdit())}>
            {asking === 'close' ? (isAdmin ? 'Close the booking' : 'Send close request') : (isAdmin ? 'Open for editing' : 'Send edit request')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Back</Button>
        </div>
      )}
      {msg && <p className={`w-full text-xs ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
    </>
  )
}

interface Exc { id: string; kind: string; reason: string; happened_on: string; old_date: string | null; new_date: string | null; raised_by_name: string | null; created_at: string; closed_at: string | null; close_note: string | null; closed_by_name: string | null }
const KINDS = ['Rolled', 'Vessel delayed', 'Missed cut-off', 'Customs hold', 'Damage', 'Shortage']
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

export function RksExceptions({ shipment }: { shipment: FfShipment }) {
  const role = String(useCurrentUser()?.role ?? '')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const can = ROLES_OPS.includes(role)
  const [rows, setRows] = useState<Exc[]>([])
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState(KINDS[0])
  const [reason, setReason] = useState('')
  const [date, setDate] = useState(todayIst())
  const [newDate, setNewDate] = useState('')
  const [closing, setClosing] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    if (!shipment.dbId) return
    const { data } = await supabase.from('ff_exceptions').select('*').eq('ff_shipment_id', shipment.dbId).order('created_at', { ascending: false })
    setRows((data as Exc[]) ?? [])
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])

  const needsNew = kind === 'Rolled' || kind === 'Vessel delayed'
  const raise = async () => {
    setMsg('')
    const { error } = await supabase.rpc('raise_ff_exception', { p_ff: shipment.dbId, p_kind: kind, p_reason: reason, p_date: date, p_new: needsNew ? newDate || null : null })
    if (error) { setMsg(error.message); return }
    setOpen(false); setReason(''); setNewDate('')
    await load(); await fetchFfShipments()
  }
  const close = async (id: string) => {
    setMsg('')
    const { error } = await supabase.rpc('close_ff_exception', { p_id: id, p_note: note })
    if (error) { setMsg(error.message); return }
    setClosing(null); setNote('')
    await load()
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Exceptions ({rows.filter((r) => !r.closed_at).length} open)</p>
        {can && !open && <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Raise exception</Button>}
      </div>
      {open && (
        <div className="grid grid-cols-1 gap-2 rounded-btn border border-line bg-surface-2/50 p-3 sm:grid-cols-4">
          <label className="text-[11px] text-muted">Type<Select className="mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map((k) => <option key={k}>{k}</option>)}</Select></label>
          <label className="text-[11px] text-muted">Date it happened<TextInput type="date" className="mt-1" max={todayIst()} value={date} onChange={(e) => setDate(e.target.value)} /></label>
          {needsNew && <label className="text-[11px] text-muted">New date<TextInput type="date" className="mt-1" value={newDate} onChange={(e) => setNewDate(e.target.value)} /></label>}
          <label className="text-[11px] text-muted sm:col-span-4">Reason (required)<TextInput className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          {needsNew && <p className="text-[11px] text-muted sm:col-span-4">{kind === 'Rolled' ? 'The ETD moves to the new date; the old date stays in this history.' : 'The ETA moves to the new date; the old date stays in this history.'}</p>}
          <div className="flex gap-2 sm:col-span-4"><Button size="sm" disabled={!reason.trim() || (needsNew && !newDate)} onClick={() => void raise()}>Save exception</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
        </div>
      )}
      {rows.length === 0 && !open && <p className="text-xs text-muted">No exceptions on this booking.</p>}
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.id} className="rounded-btn border border-line px-3 py-2 text-xs">
            <p className="text-heading"><b>{r.kind}</b> · {fmtDate(r.happened_on)}{r.new_date ? ` · ${r.old_date ? `from ${fmtDate(r.old_date)} ` : ''}to ${fmtDate(r.new_date)}` : ''} · {r.reason} <span className="text-muted">({r.raised_by_name ?? '—'})</span></p>
            {r.closed_at ? <p className="text-muted">Closed {fmtDate(r.closed_at)} by {r.closed_by_name ?? '—'}: {r.close_note}</p>
              : can && (closing === r.id
                ? <div className="mt-1 flex gap-2"><TextInput placeholder="Closing note (required)" value={note} onChange={(e) => setNote(e.target.value)} /><Button size="sm" disabled={!note.trim()} onClick={() => void close(r.id)}>Close</Button><Button size="sm" variant="ghost" onClick={() => setClosing(null)}>Back</Button></div>
                : <button type="button" className="mt-1 text-[11px] font-semibold text-primary hover:underline" onClick={() => { setClosing(r.id); setNote('') }}>Close with a note</button>)}
          </li>
        ))}
      </ul>
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

/** One uploaded file on the booking row (MSDS, commercial invoice, packing list): a PDF, JPG or PNG up to 10 MB. */
function FileSlot({ shipment, column, label, kind }: { shipment: FfShipment; column: 'msds_path' | 'ci_path' | 'pl_path'; label: string; kind: string }) {
  const role = String(useCurrentUser()?.role ?? '')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const path = (shipment as unknown as Record<string, unknown>)[column === 'msds_path' ? 'msdsPath' : column === 'ci_path' ? 'ciPath' : 'plPath'] as string | null | undefined
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const can = ['admin', 'documentation', 'ops', 'sales'].includes(role)
  const upload = async (file: File) => {
    setMsg('')
    if (file.size > MAX_BYTES) { setMsg('The file is over 10 MB.'); return }
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) { setMsg('Use a PDF, JPG or PNG.'); return }
    setBusy(true)
    const p = `${shipment.dbId}/${kind}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
    const { error: up } = await supabase.storage.from('booking-documents').upload(p, file, { contentType: file.type || undefined })
    if (up) { setBusy(false); setMsg(up.message); return }
    const { error } = await supabase.from('ff_shipments').update({ [column]: p }).eq('id', shipment.dbId)
    setBusy(false)
    if (error) { await supabase.storage.from('booking-documents').remove([p]); setMsg(error.message); return }
    await fetchFfShipments()
  }
  const open = async () => { if (!path) return; await openInTab(async () => (await supabase.storage.from('booking-documents').createSignedUrl(path, 120)).data?.signedUrl) }
  return (
    <div className="rounded-btn border border-line bg-surface-2/40 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="mt-1 flex items-center gap-2 text-xs">
        {path ? <button type="button" className="text-link hover:underline" onClick={() => void open()}>View file</button> : <span className="text-muted">Not attached</span>}
        {can && <label className="inline-flex cursor-pointer items-center gap-1 text-primary"><Upload size={12} /> {busy ? 'Uploading…' : path ? 'Replace' : 'Attach'}<input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} /></label>}
      </div>
      {msg && <p className="mt-1 text-[11px] text-accent-coral">{msg}</p>}
    </div>
  )
}

/** Hazardous cargo (A9): UN number, IMO class and the MSDS. Raises an Admin approval when switched on. */
export function RksHazardous({ shipment }: { shipment: FfShipment }) {
  const role = String(useCurrentUser()?.role ?? '')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const haz = shipment.hazmatStatus === 'Haz'
  const [un, setUn] = useState(shipment.unNumber ?? '')
  const [imo, setImo] = useState(shipment.imoClass ?? '')
  const [msg, setMsg] = useState('')
  const can = ['admin', 'documentation', 'ops', 'sales'].includes(role)
  const save = async (patch: Record<string, unknown>) => {
    setMsg('')
    const { error } = await supabase.from('ff_shipments').update(patch).eq('id', shipment.dbId)
    if (error) { setMsg(error.message); return }
    await fetchFfShipments()
  }
  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Hazardous cargo</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-[11px] text-muted">Hazardous
          <Select className="mt-1" disabled={!can} value={haz ? 'yes' : 'no'} onChange={(e) => void save({ hazmat_status: e.target.value === 'yes' ? 'Haz' : 'Non-Haz' })}>
            <option value="no">Non-hazardous</option><option value="yes">Hazardous (needs MSDS and an Admin approval)</option>
          </Select>
        </label>
        {haz && (
          <>
            <label className="text-[11px] text-muted">UN number<TextInput className="mt-1" disabled={!can} value={un} maxLength={8} onChange={(e) => setUn(e.target.value.toUpperCase())} onBlur={() => { if (un !== (shipment.unNumber ?? '')) void save({ un_number: un || null }) }} /></label>
            <label className="text-[11px] text-muted">IMO class<TextInput className="mt-1" disabled={!can} value={imo} maxLength={6} onChange={(e) => setImo(e.target.value)} onBlur={() => { if (imo !== (shipment.imoClass ?? '')) void save({ imo_class: imo || null }) }} /></label>
            <FileSlot shipment={shipment} column="msds_path" label="MSDS (PDF, up to 10 MB)" kind="msds" />
          </>
        )}
      </div>
      {haz && !shipment.msdsPath && <p className="text-[11px] text-wa">The booking cannot be confirmed and Shipping instructions cannot be ticked until the MSDS is attached.</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

/** Customs and checklist (I3): the shipping bill (Export) or bill of entry (Import), and the received ticks for the commercial invoice and packing list. */
export function RksCustoms({ shipment }: { shipment: FfShipment }) {
  const role = String(useCurrentUser()?.role ?? '')
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const can = ['admin', 'documentation', 'ops'].includes(role)
  const label = shipment.bookingType === 'Import' ? 'Bill of entry' : 'Shipping bill'
  const [no, setNo] = useState(shipment.customsDocNo ?? '')
  const [dt, setDt] = useState(shipment.customsDocDate ?? '')
  const [msg, setMsg] = useState('')
  const save = async (patch: Record<string, unknown>) => {
    setMsg('')
    const { error } = await supabase.from('ff_shipments').update(patch).eq('id', shipment.dbId)
    if (error) { setMsg(error.message); return }
    await fetchFfShipments()
  }
  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Customs and checklist</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-[11px] text-muted">{label} no.<TextInput className="mt-1" disabled={!can} value={no} onChange={(e) => setNo(e.target.value.toUpperCase())} onBlur={() => { if (no !== (shipment.customsDocNo ?? '')) void save({ customs_doc_no: no || null }) }} /></label>
        <label className="text-[11px] text-muted">{label} date<TextInput type="date" className="mt-1" disabled={!can} value={dt.slice(0, 10)} onChange={(e) => setDt(e.target.value)} onBlur={() => { if (dt !== (shipment.customsDocDate ?? '')) void save({ customs_doc_date: dt || null }) }} /></label>
        <span />
        <FileSlot shipment={shipment} column="ci_path" label="Commercial invoice" kind="ci" />
        <label className="flex items-center gap-2 text-xs text-heading"><input type="checkbox" className="accent-primary" disabled={!can} checked={!!shipment.ciReceived} onChange={(e) => void save({ ci_received: e.target.checked })} /> Commercial invoice received</label>
        <span />
        <FileSlot shipment={shipment} column="pl_path" label="Packing list" kind="pl" />
        <label className="flex items-center gap-2 text-xs text-heading"><input type="checkbox" className="accent-primary" disabled={!can} checked={!!shipment.plReceived} onChange={(e) => void save({ pl_received: e.target.checked })} /> Packing list received</label>
      </div>
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

/**
 * Reuse booking: the read-only "Previous use" section. Each reuse is listed with who, when, the reason and what the booking was before
 * (taken from the snapshot the server logged). Old documents and job-order mails stay linked to the booking and are listed here, not deleted.
 */
interface ReuseRow { id: string; reason: string | null; approved_by_name: string | null; requested_by_name: string | null; approved_at: string | null; applied_directly: boolean | null; old_values: { shipment?: Record<string, unknown> } | null }
export function PreviousUse({ shipment }: { shipment: FfShipment }) {
  const [rows, setRows] = useState<ReuseRow[]>([])
  const [mails, setMails] = useState<{ id: string; subject: string | null; created_at: string }[]>([])
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!shipment.dbId || !shipment.reusedAt) { setRows([]); setMails([]); return }
    let live = true
    void Promise.resolve(supabase.from('ff_reuse_history').select('id, reason, approved_by_name, requested_by_name, approved_at, applied_directly, old_values').eq('ff_shipment_id', shipment.dbId).order('approved_at', { ascending: false }))
      .then(({ data }) => { if (live) setRows((data as ReuseRow[]) ?? []) })
    void Promise.resolve(supabase.from('ff_mails').select('id, subject, created_at').eq('ff_shipment_id', shipment.dbId).lt('created_at', shipment.reusedAt).order('created_at', { ascending: false }))
      .then(({ data }) => { if (live) setMails((data as typeof mails) ?? []) })
    return () => { live = false }
  }, [shipment.dbId, shipment.reusedAt])
  if (!shipment.reusedAt || rows.length === 0) return null
  const v = (o: Record<string, unknown> | undefined, k: string) => { const x = o?.[k]; return x === null || x === undefined || x === '' ? '—' : String(x) }
  return (
    <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-xs text-body" data-testid="previous-use">
      <button type="button" className="font-semibold text-heading" onClick={() => setOpen(!open)}>Previous use ({rows.length}) {open ? '▾' : '▸'}</button>
      <span className="ml-2 text-muted">Read only. This booking was used for another shipment before; its old documents and mails stay here.</span>
      {open && (
        <div className="mt-2 space-y-2">
          {rows.map((r) => {
            const o = r.old_values?.shipment
            return (
              <div key={r.id} className="rounded-btn border border-line bg-card p-2">
                <p className="font-semibold text-heading">{r.approved_at ? fmtDate(r.approved_at) : ''}: {v(o, 'customer_name')}</p>
                <p>{v(o, 'port_of_loading')} to {v(o, 'destination')} · {v(o, 'mode')} · {v(o, 'booking_type')} · {v(o, 'commodity')}</p>
                <p className="text-muted">Reason: {r.reason ?? '—'} · {r.applied_directly ? `Done by ${r.approved_by_name ?? 'Admin'}` : `Asked by ${r.requested_by_name ?? 'Staff'}, approved by ${r.approved_by_name ?? 'Admin'}`}</p>
              </div>
            )
          })}
          {mails.length > 0 && <div><p className="font-semibold text-heading">Old mails</p><ul className="list-disc pl-4">{mails.map((m) => <li key={m.id}>{fmtDate(m.created_at)}: {m.subject ?? '(no subject)'}</li>)}</ul></div>}
          <p className="text-muted">Old documents are listed in the Documents tab and marked OLD SHIPMENT.</p>
        </div>
      )}
    </div>
  )
}
