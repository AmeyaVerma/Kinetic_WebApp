import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate } from '../../lib/dates'
import type { FfShipment } from '../../lib/types'
import { openInTab } from '../../lib/openFile'
import { bookingLocked } from '../../lib/bookingLock'
import { markClosedHere } from '../../lib/scenes'
import { useFfKind } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { RksBookingWizard } from './RksBookingWizard'
import { HOLD_REASONS, RETIRED_REASONS, holdLine, retiredMark } from '../../lib/holdReasons'

/**
 * Spec v3 Phase 3 extras for an RKS booking, each backed by a server function that enforces the rule:
 *  - One status plus an optional On hold or Cancelled flag with a reason (C14)
 *  - Exceptions: Rolled, Vessel delayed, Missed cut-off, Customs hold, Damage, Shortage (I4)
 *  - Hazardous cargo: UN number, IMO class and the MSDS PDF (A9)
 *  - Customs and checklist: shipping bill or bill of entry, commercial invoice, packing list (I3)
 */

// final decisions 14 Dec: Hold asks one short reason (typed, or one of these picked from the list); the reason shows on the booking
// (lib/holdReasons). F191: two reasons say what became of the booking and show as its mark: Cancelled by customer, Number free to reuse.
function HoldReasonPicks({ value, onPick }: { value: string; onPick: (r: string) => void }) {
  const portal = useFfKind() === 'rks' // docs/RKS_PORTAL_RULES.md rule 12
  const chip = (r: string) => (
    <button key={r} type="button" aria-pressed={value === r} onClick={() => onPick(r)}
      className={`min-h-10 rounded-full border px-3 text-xs font-medium sm:min-h-8 ${value === r ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:bg-surface-head'}`}>{r}</button>
  )
  return (
    <div className="w-full space-y-1.5">
      <div className="flex flex-wrap gap-1.5" aria-label="Waiting for something">{HOLD_REASONS.map(chip)}</div>
      <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs text-text-muted">Not going ahead:</span>{RETIRED_REASONS.map(chip)}</div>
      {portal && <p className="text-xs text-text-muted">The customer reads the reason you pick here on their portal. A reason you type yourself stays with us.</p>}
    </div>
  )
}

/**
 * Reuse booking (final decisions 14 Dec: it lives in the booking's More menu). `show` is true only with the access tick and while the
 * server says nothing blocks it (issued invoice, Zoho, BL, closed ...); `start` opens the wizard; `node` holds the wizard and its message.
 */
export function useReuseBooking(shipment: FfShipment): { show: boolean; start: () => void; node: ReactNode } {
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const [blockers, setBlockers] = useState<string[] | null>(null)
  const canReuse = access.can('rb.reuse.use')
  useEffect(() => {
    if (!shipment.dbId || !canReuse) { setBlockers(null); return }
    let live = true
    void Promise.resolve(supabase.rpc('booking_reuse_blockers', { p_id: shipment.dbId })).then(({ data }) => { if (live) setBlockers(Array.isArray(data) ? (data as string[]) : null) })
    return () => { live = false }
  }, [shipment.dbId, shipment.closedAt, shipment.reusedAt, canReuse])
  const node = <>
    {msg && <p className="mt-2 text-xs text-primary" role="status">{msg}</p>}
    {shipment.dbId && (
      <RksBookingWizard
        open={open}
        reuseOf={{ dbId: shipment.dbId, ref: shipment.ref }}
        onClose={() => setOpen(false)}
        onCreated={(r) => { setOpen(false); setMsg(r === 'requested' ? 'Reuse request sent to an Admin. It shows the old and new values side by side in Approvals.' : 'Booking reused. The number is unchanged; the old details are in the history.') }}
      />
    )}
  </>
  return { show: canReuse && blockers !== null && blockers.length === 0, start: () => { setMsg(''); setOpen(true) }, node }
}

/** A booking emptied by "Clear booking for reuse": the number waits on hold and the booking has no party any more. */
export const isCleared = (f: FfShipment): boolean => retiredMark(f.holdReason) === 'Number free to reuse' && !!f.onHold && !f.customerName

/**
 * Clear booking for reuse (Siddharth, 28 Dec): empties the booking now and keeps the number for a later shipment; Reuse booking fills it.
 * Same tick and same checks as Reuse booking (booking_clear_for_reuse, SQL 4023). RKS only: a Kinetic number is never used again.
 */
export function useClearBooking(shipment: FfShipment, mayReuse: boolean): { show: boolean; start: () => void; node: ReactNode } {
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')
  const ready = reason.trim().length >= 3 && !busy
  const clear = async () => {
    if (!ready) return
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('booking_clear_for_reuse', { p_id: shipment.dbId, p_reason: reason.trim() })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setOpen(false); setReason('')
    setDone(`${shipment.ref} is cleared and free to reuse. Use More, Reuse booking to put a new shipment on it.`)
    await refreshFfShipment(shipment.dbId)
  }
  const close = () => { if (!busy) setOpen(false) }
  const node = <>
    {done && <p className="mt-2 text-xs text-primary" role="status">{done}</p>}
    <Modal open={open} onClose={close} title={`Clear ${shipment.ref} for reuse?`}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>Back</Button><Button disabled={!ready} onClick={() => void clear()}>{busy ? 'Clearing…' : 'Yes, clear it'}</Button></div>}>
      <div className="space-y-3 text-sm text-body">
        <p>The booking is emptied now: customer, route, dates, containers, rates and documents. The number stays and waits for a new shipment.</p>
        <p>The old details are kept under Previous use on this booking. They do not come back into the booking.</p>
        <TextInput autoFocus maxLength={200} aria-label="Why is it cleared" placeholder="Why is it cleared? For example: Customer cancelled" value={reason}
          onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void clear() }} />
        {err && <p className="text-xs text-accent-coral" role="alert">{err}</p>}
      </div>
    </Modal>
  </>
  return { show: mayReuse && !isCleared(shipment), start: () => { setErr(''); setDone(''); setOpen(true) }, node }
}

/**
 * Hold booking (Ameya, 17 Dec: back in the RKS booking's More menu, so a booking can be parked and picked up or reused later).
 * Same rules as before: the rb.hold.use tick (an Admin holds every key), a short required reason, set_ff_flag on the server.
 * `hold` shows while the booking is open and not on hold; `resume` shows while it is on hold. `node` holds the reason box and the message.
 */
export function useHoldBooking(shipment: FfShipment): { hold: boolean; resume: boolean; startHold: () => void; startResume: () => void; node: ReactNode } {
  const role = String(useCurrentUser()?.role ?? '')
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const access = useAccess()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const canHold = access.can('rb.hold.use') && !!shipment.dbId
  const cancelled = shipment.workflowStatus === 'Cancelled'
  const locked = bookingLocked(shipment)

  const putOnHold = async () => {
    const why = reason.trim()
    if (!why || busy) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('set_ff_flag', { p_id: shipment.dbId, p_flag: 'hold', p_reason: why })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAsking(false); setReason('')
    setMsg({ ok: true, text: `${shipment.ref} is on hold. Use More, Resume booking to put it back to work, or Reuse booking to use the number again.` })
    await refreshFfShipment(shipment.dbId)
  }
  const resume = async () => {
    if (busy) return
    setBusy(true); setMsg(null); setAsking(false)
    // M5 (Siddharth 184): RKS staff with Hold access resume directly (0837); request_booking_resume does the same for them on the server
    const { error } = role === 'admin'
      ? await supabase.rpc('set_ff_flag', { p_id: shipment.dbId, p_flag: 'unhold', p_reason: null })
      : await supabase.rpc('request_booking_resume', { p_id: shipment.dbId, p_note: null })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: `${shipment.ref} is back to work.` })
    await refreshFfShipment(shipment.dbId)
  }

  const node = <>
    {asking && (
      <div className="mt-2 flex w-full flex-wrap items-center gap-2" data-testid="hold-reason">
        <HoldReasonPicks value={reason} onPick={setReason} />
        <TextInput className="max-w-xs" autoFocus maxLength={120} aria-label="Reason for the hold"
          placeholder="Pick one above or type a short reason" value={reason} onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void putOnHold(); if (e.key === 'Escape') setAsking(false) }} />
        <Button size="sm" disabled={!reason.trim() || busy} onClick={() => void putOnHold()}>{busy ? 'Saving…' : 'Put on hold'}</Button>
        <Button size="sm" variant="ghost" onClick={() => { setAsking(false); setReason('') }}>Back</Button>
      </div>
    )}
    {msg && <p className={`mt-2 w-full text-xs ${msg.ok ? 'text-primary' : 'text-accent-coral'}`} role="status">{msg.text}</p>}
  </>
  return {
    hold: canHold && !cancelled && !locked && !shipment.onHold,
    resume: canHold && !!shipment.onHold,
    startHold: () => { setMsg(null); setAsking(true) },
    startResume: () => void resume(),
    node,
  }
}

/**
 * The On hold / Cancelled flag, shown in the booking header. `withReuse` keeps the old Reuse button (the legacy page); the RKS booking page has it in More.
 * `holdButtons` false: the RKS booking page puts Hold and Resume in its More menu (useHoldBooking), so the bar shows only the flag.
 */
export function RksFlagBar({ shipment, withReuse = false, holdButtons = true, closeBar = true }: { shipment: FfShipment; withReuse?: boolean; holdButtons?: boolean; /** false: Close booking lives in More and opens this bar */ closeBar?: boolean }) {
  const role = String(useCurrentUser()?.role ?? '')
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [asking, setAsking] = useState<'hold' | 'cancel' | null>(null)
  const access = useAccess()
  const reuse = useReuseBooking(shipment)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const cancelled = shipment.workflowStatus === 'Cancelled'
  const canHold = access.can('rb.hold.use')
  const isAdmin = role === 'admin'

  const run = async (flag: string, why: string | null) => {
    setMsg('')
    const { error } = await supabase.rpc('set_ff_flag', { p_id: shipment.dbId, p_flag: flag, p_reason: why })
    if (error) { setMsg(error.message); return }
    setAsking(null); setReason('')
    await refreshFfShipment(shipment.dbId)
  }
  const requestResume = async () => {
    setMsg('')
    const { error } = await supabase.rpc('request_booking_resume', { p_id: shipment.dbId, p_note: reason || null })
    if (error) { setMsg(error.message); return }
    setReason(''); setMsg('Booking resumed.')
    await refreshFfShipment(shipment.dbId)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {shipment.onHold && shipment.holdReason !== retiredMark(shipment.holdReason) && <span title={shipment.holdReason ?? ''} className="rounded-full bg-was px-2.5 py-[3px] text-[11.5px] font-semibold text-wa">{holdLine(shipment.holdReason)}</span>}
      {cancelled && <span title={shipment.cancelledReason ?? ''} className="rounded-full bg-ers px-2.5 py-[3px] text-[11.5px] font-semibold text-er">Cancelled: {shipment.cancelledReason}</span>}
      {holdButtons && canHold && !cancelled && !shipment.onHold && <Button size="sm" variant="secondary" onClick={() => setAsking('hold')}>Hold</Button>}
      {/* M5 (Siddharth 184): RKS staff with Hold access resume directly (0837); requestResume stays for an older database */}
      {holdButtons && canHold && shipment.onHold && <Button size="sm" variant="secondary" onClick={() => void (isAdmin ? run('unhold', null) : requestResume())}>Resume</Button>}
      {withReuse && reuse.show && <Button size="sm" variant="secondary" onClick={reuse.start}>Reuse booking</Button>}
      {/* B13: no Cancel booking button for RKS; Hold with an Admin approval is the way */}
      {!cancelled && closeBar && <RksCloseBar shipment={shipment} />}
      {asking && (
        <div className="flex w-full flex-wrap items-center gap-2">
          <TextInput className="max-w-xs" autoFocus maxLength={asking === 'hold' ? 120 : undefined} list={asking === 'hold' ? 'hold-reasons' : undefined}
            placeholder={asking === 'hold' ? 'Short reason for the hold (required)' : 'Reason (required)'} value={reason} onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && reason.trim()) void run(asking, reason.trim()) }} />
          {asking === 'hold' && <datalist id="hold-reasons">{[...HOLD_REASONS, ...RETIRED_REASONS].map((r) => <option key={r} value={r} />)}</datalist>}
          <Button size="sm" disabled={!reason.trim()} onClick={() => void run(asking, reason.trim())}>{asking === 'hold' ? 'Hold' : 'Cancel the booking'}</Button>
          <Button size="sm" variant="ghost" onClick={() => { setAsking(null); setMsg('') }}>Back</Button>
        </div>
      )}
      {msg && <p className="w-full text-xs text-accent-coral">{msg}</p>}
      {withReuse && reuse.node}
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
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [asking, setAsking] = useState<'close' | 'edit' | null>(null)
  const [note, setNote] = useState('')
  const [hours, setHours] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [blockers, setBlockers] = useState<string[] | null>(null)
  const rksOnly = useFfKind() === 'rks'
  const isAdmin = role === 'admin'
  // F73: the button shows only to people who can use it; it used to end in "You do not have access"
  const mayClose = useAccess().can('rb.close.use')
  // 1016 (Ameya, 14 Dec): on RKS staff close at once (no approval), and only an Admin changes a closed booking
  const rksCo = useFfKind() === 'rks' // 1020: Kinetic freight follows the RKS booking rules
  const locked = bookingLocked(shipment)
  const open = !!shipment.closedAt && !locked

  useEffect(() => {
    if (shipment.closedAt || !shipment.dbId || !mayClose) { setBlockers(null); return }
    void supabase.rpc('booking_close_blockers', { p_ff: shipment.dbId }).then(({ data }) => setBlockers((data as string[] | null) ?? []))
  }, [shipment.dbId, shipment.closedAt, shipment.lcClosed, mayClose])

  const close = async () => {
    setMsg(null)
    const { data, error } = await supabase.rpc('request_booking_close', { p_ff: shipment.dbId, p_note: note.trim() || null })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAsking(null); setNote('')
    setMsg({ ok: true, text: data === 'closed' ? 'Booking closed. It is read-only now.' : 'Close request sent to an Admin.' })
    if (data === 'closed') markClosedHere(shipment.dbId)
    await refreshFfShipment(shipment.dbId)
  }
  const requestEdit = async () => {
    setMsg(null)
    const h = hours.trim() ? Number(hours) : null
    const { data, error } = await supabase.rpc('request_booking_reopen', { p_ff: shipment.dbId, p_reason: note, p_hours: h })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAsking(null); setNote(''); setHours('')
    setMsg({ ok: true, text: data === 'reopened' ? 'Open for editing.' : 'Edit request sent to an Admin.' })
    await refreshFfShipment(shipment.dbId)
  }
  const reclose = async () => {
    const { error } = await supabase.rpc('reclose_booking', { p_ff: shipment.dbId })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Closed again.' })
    if (error) return
    markClosedHere(shipment.dbId)
    await refreshFfShipment(shipment.dbId)
  }

  return (
    <>
      {shipment.closedAt && <span data-testid="booking-closed" title={`Closed by ${shipment.closedBy ?? '—'} on ${fmtDate(shipment.closedAt)}`} className="rounded-full bg-surface-2 px-2.5 py-[3px] text-[11.5px] font-semibold text-heading">{locked ? (rksCo ? 'Closed · only an Admin can change it' : 'Closed · read-only') : `Closed · open for edit${shipment.reopenUntil && !shipment.reopenUntil.startsWith('infinity') && new Date(shipment.reopenUntil).getFullYear() < 9999 ? ' until ' + new Date(shipment.reopenUntil).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : ''}`}</span>}
      {/* the hover sits on a wrapper too, since a disabled button shows no tooltip in some browsers */}
      {!shipment.closedAt && mayClose && <span className="inline-flex" title={blockers?.length ? `Close needs: ${blockers.join('; ')}.` : undefined} data-testid="close-needs">
        <Button size="sm" variant="secondary" disabled={!!blockers?.length} title={blockers?.length ? `Close needs: ${blockers.join('; ')}.` : undefined} onClick={() => setAsking('close')} data-testid="close-booking">Close booking</Button></span>}
      {locked && (!rksCo || isAdmin) && <Button size="sm" variant="secondary" onClick={() => setAsking('edit')}>{rksCo ? 'Open for staff to edit' : 'Open for editing'}</Button>}
      {open && <Button size="sm" variant="ghost" onClick={() => void reclose()}>Close again</Button>}
      {/* final decisions 14 Dec: what closing still needs shows on hover over Close booking, so the header stays clean. F179: at RKS it stands in words,
          because a phone has no hover and the bar opens only when Close booking is pressed in More */}
      {rksOnly && !shipment.closedAt && mayClose && !!blockers?.length && <p className="w-full text-[13px] text-body" data-testid="close-needs-words">It cannot close yet: {blockers.join('; ')}.</p>}
      {asking && (
        <div className="flex w-full flex-wrap items-center gap-2">
          <TextInput className="max-w-xs" placeholder={asking === 'close' ? 'Note (optional)' : 'Reason for editing (required)'} value={note} onChange={(e) => setNote(e.target.value)} />
          {asking === 'edit' && <TextInput className="w-40" type="number" min={1} max={720} placeholder="Hours (empty = until closed again)" value={hours} onChange={(e) => setHours(e.target.value)} />}
          <Button size="sm" disabled={asking === 'edit' && !note.trim()} onClick={() => void (asking === 'close' ? close() : requestEdit())}>
            {asking === 'close' ? (isAdmin || rksCo ? 'Close the booking' : 'Send close request') : 'Open for editing'}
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
  const access = useAccess()
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const can = access.can('rb.exceptions.use')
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
    await load(); await refreshFfShipment(shipment.dbId)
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

/**
 * One file on the booking row (MSDS, commercial invoice, packing list). Siddharth 68: files are uploaded only in the Documents tab
 * (an MSDS uploaded there also fills this slot, so the hazardous-cargo gate still clears). Here the file can be opened, and the
 * link takes the person to Documents to add or replace it.
 */
function FileSlot({ shipment, column, label }: { shipment: FfShipment; column: 'msds_path' | 'ci_path' | 'pl_path'; label: string }) {
  const access = useAccess()
  const path = (shipment as unknown as Record<string, unknown>)[column === 'msds_path' ? 'msdsPath' : column === 'ci_path' ? 'ciPath' : 'plPath'] as string | null | undefined
  const can = access.can('rb.documents.upload.use') && access.can('rb.documents.view')
  const open = async () => { if (!path) return; await openInTab(async () => (await supabase.storage.from('booking-documents').createSignedUrl(path, 120)).data?.signedUrl) }
  return (
    <div className="rounded-btn border border-line bg-surface-2/40 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="mt-1 flex items-center gap-2 text-xs">
        {path ? <button type="button" className="text-link hover:underline" onClick={() => void open()}>View file</button> : <span className="text-muted">Not attached</span>}
        {can && <Link to="?tab=documents" className="text-primary hover:underline">{path ? 'Replace in Documents' : 'Upload in Documents'}</Link>}
      </div>
    </div>
  )
}

/** Hazardous cargo (A9): UN number, IMO class and the MSDS. Raises an Admin approval when switched on. */
/** On the booking page these fields belong to Edit and Save like every other one (F145): the page passes its draft, and Cancel undoes them. */
export interface DraftEdit { val: <K extends keyof FfShipment>(k: K) => FfShipment[K]; set: (p: Partial<FfShipment>) => void }
export function RksHazardous({ shipment, editable = true, draft }: { shipment: FfShipment; editable?: boolean; draft?: DraftEdit }) {
  const access = useAccess()
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const haz = (draft ? draft.val('hazmatStatus') : shipment.hazmatStatus) === 'Haz'
  const [un, setUn] = useState(shipment.unNumber ?? '')
  const [imo, setImo] = useState(shipment.imoClass ?? '')
  const [msg, setMsg] = useState('')
  // Siddharth 67: on the booking page's Shipment tab these fields change only after Edit, like every other field there
  const can = access.can('rb.documents.upload.use') && editable
  const save = async (patch: Record<string, unknown>) => {
    setMsg('')
    const { error } = await supabase.from('ff_shipments').update(patch).eq('id', shipment.dbId)
    if (error) { setMsg(error.message); return }
    await refreshFfShipment(shipment.dbId)
  }
  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Hazardous cargo</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-[11px] text-muted">Hazardous
          <Select className="mt-1" disabled={!can} value={haz ? 'yes' : 'no'} onChange={(e) => { const s = e.target.value === 'yes' ? 'Haz' : 'Non-Haz'; if (draft) draft.set({ hazmatStatus: s }); else void save({ hazmat_status: s }) }}>
            <option value="no">Non-hazardous</option><option value="yes">Hazardous (needs MSDS)</option>
          </Select>
        </label>
        {haz && (
          <>
            <label className="text-[11px] text-muted">UN number<TextInput className="mt-1" disabled={!can} value={draft ? String(draft.val('unNumber') ?? '') : un} maxLength={8} onChange={(e) => (draft ? draft.set({ unNumber: e.target.value.toUpperCase() }) : setUn(e.target.value.toUpperCase()))} onBlur={() => { if (!draft && un.trim() !== (shipment.unNumber ?? '')) void save({ un_number: un.trim() || null }) }} /></label>
            <label className="text-[11px] text-muted">IMO class<TextInput className="mt-1" disabled={!can} value={draft ? String(draft.val('imoClass') ?? '') : imo} maxLength={6} onChange={(e) => (draft ? draft.set({ imoClass: e.target.value }) : setImo(e.target.value))} onBlur={() => { if (!draft && imo.trim() !== (shipment.imoClass ?? '')) void save({ imo_class: imo.trim() || null }) }} /></label>
            <FileSlot shipment={shipment} column="msds_path" label="MSDS" />
          </>
        )}
      </div>
      {haz && !shipment.msdsPath && <p className="text-[11px] text-wa">The booking cannot be confirmed and Shipping instructions cannot be ticked until the MSDS is uploaded in Documents.</p>}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

/** Customs and checklist (I3): the shipping bill (Export) or bill of entry (Import), and the received ticks for the commercial invoice and packing list. */
export function RksCustoms({ shipment, editable = true, draft }: { shipment: FfShipment; editable?: boolean; draft?: DraftEdit }) {
  const access = useAccess()
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const can = access.can('rb.shipment.use') && editable
  const label = shipment.bookingType === 'Import' ? 'Bill of entry' : 'Shipping bill'
  const [no, setNo] = useState(shipment.customsDocNo ?? '')
  const [dt, setDt] = useState(shipment.customsDocDate ?? '')
  const [msg, setMsg] = useState('')
  const save = async (patch: Record<string, unknown>) => {
    setMsg('')
    const { error } = await supabase.from('ff_shipments').update(patch).eq('id', shipment.dbId)
    if (error) { setMsg(error.message); return }
    await refreshFfShipment(shipment.dbId)
  }
  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Customs and checklist</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-[11px] text-muted">{label} no.<TextInput className="mt-1" disabled={!can} value={draft ? String(draft.val('customsDocNo') ?? '') : no} onChange={(e) => (draft ? draft.set({ customsDocNo: e.target.value.toUpperCase() }) : setNo(e.target.value.toUpperCase()))} onBlur={() => { if (!draft && no.trim() !== (shipment.customsDocNo ?? '')) void save({ customs_doc_no: no.trim() || null }) }} /></label>
        <label className="text-[11px] text-muted">{label} date<TextInput type="date" className="mt-1" disabled={!can} value={(draft ? String(draft.val('customsDocDate') ?? '') : dt).slice(0, 10)} onChange={(e) => (draft ? draft.set({ customsDocDate: e.target.value }) : setDt(e.target.value))} onBlur={() => { if (!draft && dt !== (shipment.customsDocDate ?? '')) void save({ customs_doc_date: dt || null }) }} /></label>
        <span />
        <FileSlot shipment={shipment} column="ci_path" label="Commercial invoice" />
        <label className="flex items-center gap-2 text-xs text-heading"><input type="checkbox" className="accent-primary" disabled={!can} checked={!!(draft ? draft.val('ciReceived') : shipment.ciReceived)} onChange={(e) => { if (draft) draft.set({ ciReceived: e.target.checked }); else void save({ ci_received: e.target.checked }) }} /> Commercial invoice received</label>
        <span />
        <FileSlot shipment={shipment} column="pl_path" label="Packing list" />
        <label className="flex items-center gap-2 text-xs text-heading"><input type="checkbox" className="accent-primary" disabled={!can} checked={!!(draft ? draft.val('plReceived') : shipment.plReceived)} onChange={(e) => { if (draft) draft.set({ plReceived: e.target.checked }); else void save({ pl_received: e.target.checked }) }} /> Packing list received</label>
      </div>
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

/**
 * Reuse booking: the read-only "Previous use" section. Each reuse is listed with who, when, the reason and what the booking was before
 * (taken from the snapshot the server logged). M6 130: the reused booking is clean; the old documents (rks_previous_use_docs, 0811) and the
 * job-order mails sent before the reuse are listed here, read only, with the old documents downloadable. Before 0811 the old documents stay
 * in the Documents tab marked OLD SHIPMENT.
 */
interface ReuseRow { id: string; reason: string | null; approved_by_name: string | null; requested_by_name: string | null; approved_at: string | null; applied_directly: boolean | null; old_values: { shipment?: Record<string, unknown> } | null }
export function PreviousUse({ shipment }: { shipment: FfShipment }) {
  const [rows, setRows] = useState<ReuseRow[]>([])
  const [mails, setMails] = useState<{ id: string; subject: string | null; sent_at: string }[]>([])
  const [docs, setDocs] = useState<{ id: string; slot: string; version: number; file_name: string; uploaded_at: string; storage_path: string }[] | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!shipment.dbId || !shipment.reusedAt) { setRows([]); setMails([]); setDocs(null); return }
    let live = true
    void Promise.resolve(supabase.rpc('rks_previous_uses', { p_ff: shipment.dbId }))
      .then(({ data }) => { if (live) setRows((data as ReuseRow[]) ?? []) })
    void Promise.resolve(supabase.from('ff_mails').select('id, subject, sent_at').eq('ff_shipment_id', shipment.dbId).lt('sent_at', shipment.reusedAt).order('sent_at', { ascending: false }))
      .then(({ data }) => { if (live) setMails((data as typeof mails) ?? []) })
    void Promise.resolve(supabase.rpc('rks_previous_use_docs', { p_ff: shipment.dbId }))
      .then(({ data, error }) => { if (live) setDocs(error ? null : ((data as NonNullable<typeof docs>) ?? [])) })
    return () => { live = false }
  }, [shipment.dbId, shipment.reusedAt])
  if (!shipment.reusedAt || rows.length === 0) return null
  const v = (o: Record<string, unknown> | undefined, k: string) => { const x = o?.[k]; return x === null || x === undefined || x === '' ? '—' : String(x) }
  return (
    <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-xs text-body" data-testid="previous-use">
      <button type="button" className="font-semibold text-heading" onClick={() => setOpen(!open)}>Previous use ({rows.length}) {open ? '▾' : '▸'}</button>
      <span className="ml-2 text-muted">Read only. This booking was used for another shipment before; its old documents and mails are kept here, not in the current use.</span>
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
          {mails.length > 0 && <div><p className="font-semibold text-heading">Old mails</p><ul className="list-disc pl-4">{mails.map((m) => <li key={m.id}>{fmtDate(m.sent_at)}: {m.subject ?? '(no subject)'}</li>)}</ul></div>}
          {docs === null ? <p className="text-muted">Old documents are listed in the Documents tab and marked OLD SHIPMENT.</p>
            : docs.length > 0 && (
              <div><p className="font-semibold text-heading">Old documents</p>
                <ul className="list-disc pl-4">{docs.map((d) => (
                  <li key={d.id}>{fmtDate(d.uploaded_at)}: {d.slot.replace(/_/g, ' ')} v{d.version} · <button type="button" className="text-primary underline" onClick={() => void openInTab(async () => (await supabase.storage.from('ff-doc-files').createSignedUrl(d.storage_path, 120)).data?.signedUrl)}>{d.file_name}</button></li>
                ))}</ul>
              </div>
            )}
        </div>
      )}
    </div>
  )
}
