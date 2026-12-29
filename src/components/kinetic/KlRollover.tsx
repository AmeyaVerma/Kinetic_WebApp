import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { RotateCcw } from 'lucide-react'
import type { Booking, VesselLeg } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { searchMaster } from '../../lib/masterPickers'
import { isUuid } from '../../lib/uuid'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { useBookingEdit } from '../booking/BookingEditContext'
import { DateInput } from '../ui/DateInput'
import { BkCard, bkDate, todayIst } from '../rks-booking/ui'
import { fmtDate } from '../../lib/dates'
import {
  ROLL_REASONS, daysWord, loadRollovers, rollOver, rollProblem, vesselChange, type RollGroup, type RollLoad, type Rollover,
} from '../../pages/kinetic/klRollover'

/**
 * Change 7 (Siddharth 19 Dec): roll-over on a Kinetic NVOCC booking. The Roll over button sits on the Lifecycle at
 * "Loaded on vessel" (POL) and at "Transhipment discharge and load", and on the Shipment tab's Roll-overs card. Saving moves
 * the booking to the new vessel and ETA (kl_roll_over, SQL 1710) and keeps every roll-over, shown as a marker on the Lifecycle.
 */

/** One counter per booking, so a roll-over saved on one tab reloads the other. */
export const useRollVersion = create<{ v: Record<string, number>; bump: (id: string) => void; /** the booking whose Roll over form was asked for by "Record a roll" */ ask: string | null; setAsk: (id: string | null) => void }>((set) => ({
  v: {}, ask: null, setAsk: (ask) => set({ ask }),
  bump: (id) => set((s) => ({ v: { ...s.v, [id]: (s.v[id] ?? 0) + 1 } })),
}))

export function useRollovers(dbId: string | undefined): RollLoad | null {
  const version = useRollVersion((s) => (dbId ? s.v[dbId] ?? 0 : 0))
  const [load, setLoad] = useState<RollLoad | null>(null)
  useEffect(() => {
    if (!dbId) return
    let live = true
    void loadRollovers(dbId).then((l) => { if (live) setLoad(l) })
    return () => { live = false }
  }, [dbId, version])
  return load
}

/** The booking's vessel legs, or one leg built from its own vessel fields (older bookings) */
function legsOf(b: Booking): Pick<VesselLeg, 'vesselName' | 'voyageNo' | 'etdOrigin'>[] {
  if (b.vesselLegs && b.vesselLegs.length > 0) return b.vesselLegs.map((l) => ({ vesselName: l.vesselName ?? '', voyageNo: l.voyageNo ?? '', etdOrigin: l.etdOrigin ?? null }))
  return [{ vesselName: b.vesselName ?? '', voyageNo: b.voyageNo ?? '', etdOrigin: b.etd || null }]
}

const vesselText = (l: { vesselName: string; voyageNo: string }) => [l.vesselName, l.voyageNo].filter((x) => x && x.trim()).join(' ') || 'no vessel yet'

/** "Roll over" button that opens the form under it. `at` presets where: POL (leg 1) or Transhipment (leg 2). */
export function KlRollOverButton({ booking, at }: { booking: Booking; at: 'POL' | 'Transhipment' }) {
  const { canEdit } = useBookingEdit()
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null)
  const asked = useRollVersion((s) => at === 'POL' && !!booking.dbId && s.ask === booking.dbId), setAsk = useRollVersion((s) => s.setAsk)
  useEffect(() => { if (asked) { setAsk(null); setOpen(true); requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })) } }, [asked, setAsk])
  if (!booking.dbId || booking.cancelled || !canEdit) return null
  return (
    <>
      <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        title={at === 'POL' ? 'The box did not load on this vessel at POL' : 'The box missed its onward vessel at transhipment'}>
        <RotateCcw size={13} aria-hidden="true" /> Roll over
      </button>
      {open && <div ref={box} className="basis-full"><KlRollOverForm booking={booking} at={at} onDone={() => setOpen(false)} /></div>}
    </>
  )
}

function KlRollOverForm({ booking, at, onDone }: { booking: Booking; at: 'POL' | 'Transhipment'; onDone: () => void }) {
  const me = useCurrentUser()
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const bump = useRollVersion((s) => s.bump)
  const legs = useMemo(() => legsOf(booking), [booking])
  const [leg, setLeg] = useState(at === 'POL' ? 0 : Math.min(1, legs.length - 1))
  const atKind: 'POL' | 'Transhipment' = leg === 0 ? 'POL' : 'Transhipment'
  const [port, setPort] = useState('')
  const [vessel, setVessel] = useState<{ name: string; id: string | null }>({ name: '', id: null })
  const [voyage, setVoyage] = useState('')
  const [etd, setEtd] = useState('')
  const [eta, setEta] = useState('')
  const [group, setGroup] = useState<RollGroup>('Line/Agent')
  const [reason, setReason] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [hits, setHits] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    const q = vessel.name.trim()
    if (!q || vessel.id) { setHits([]); return }
    const t = setTimeout(() => {
      // the same search as every other vessel box: one line per ship
      void searchMaster('vessel', q, 8).then((rows) => setHits(rows.flatMap((r) => (r.id ? [{ id: r.id, name: r.name }] : []))), () => setHits([]))
    }, 250)
    return () => clearTimeout(t)
  }, [vessel])

  const atPort = atKind === 'POL' ? booking.pol || '' : port
  const problem = rollProblem({ newVessel: vessel.name, reason, reasonGroup: group, atKind, atPort, newEtd: etd || null, newEta: eta || null })
  const save = async () => {
    if (problem) { setErr(problem); return }
    setBusy(true); setErr(null)
    const r = await rollOver({
      bookingId: booking.dbId!, legIndex: leg, atKind, atPort, newVessel: vessel.name.trim(), newVesselId: isUuid(vessel.id) ? vessel.id : null,
      newVoyage: voyage.trim(), newEtd: etd || null, newEta: eta || null, reasonGroup: group, reason, comment: comment.trim(), byName: me?.name ?? '',
    })
    setBusy(false)
    if (!r.ok) { setErr(r.error ?? 'The roll-over was not saved.'); return }
    bump(booking.dbId!)
    void fetchBookings()
    onDone()
  }

  const old = legs[leg]
  return (
    <div className="bk-note mt-3 space-y-3" role="group" aria-label="Roll over">
      {legs.length > 1 && (
        <label className="bk-label block">Which vessel missed
          <select className="bk-input mt-1" value={leg} onChange={(e) => setLeg(Number(e.target.value))}>
            {legs.map((l, i) => <option key={i} value={i}>{i === 0 ? `Loading at POL: ${vesselText(l)}` : `Transhipment, vessel ${i + 1}: ${vesselText(l)}`}</option>)}
          </select>
        </label>
      )}
      <p className="text-[12px]">
        {atKind === 'POL' ? `At ${booking.pol || 'POL'}` : 'At transhipment'}. Rolled from <strong>{old ? vesselText(old) : 'no vessel yet'}</strong>
        {booking.eta ? `, ETA POD ${bkDate(booking.eta)}` : ''}.
      </p>
      {atKind === 'Transhipment' && (
        <label className="bk-label block">Transhipment port
          <input className="bk-input mt-1" value={port} onChange={(e) => setPort(e.target.value)} placeholder="e.g. Colombo" />
        </label>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="bk-label relative block">New vessel
          <input className="bk-input mt-1" value={vessel.name} onChange={(e) => setVessel({ name: e.target.value, id: null })} placeholder="Type to search the Vessels master" />
          {hits.length > 0 && (
            <ul className="absolute left-0 right-0 z-20 mt-1 max-h-48 overflow-auto rounded-btn border border-line bg-surface shadow-card" role="listbox">
              {hits.map((h) => (
                <li key={h.id}><button type="button" className="w-full px-3 py-1.5 text-left text-[12px] hover:bg-surface-head" onClick={() => { setVessel({ name: h.name, id: h.id }); setHits([]) }}>{h.name}</button></li>
              ))}
            </ul>
          )}
        </label>
        <label className="bk-label block">New voyage
          <input className="bk-input mt-1" value={voyage} onChange={(e) => setVoyage(e.target.value)} />
        </label>
        <label className="bk-label block">New ETD from {atKind === 'POL' ? 'POL' : 'the transhipment port'}
          <DateInput className="mt-1" aria-label="New ETD" value={etd} onChange={setEtd} />
          {etd && etd < todayIst() && <span role="status" className="bk-warning mt-1 block text-[12px] font-normal">This date has already passed.</span>}
        </label>
        <label className="bk-label block">New ETA at POD
          <DateInput className="mt-1" aria-label="New ETA at POD" value={eta} onChange={setEta} />
        </label>
      </div>
      <fieldset>
        <legend className="bk-label">Reason</legend>
        <div className="mt-1 flex flex-wrap gap-3 text-[12px]">
          {(Object.keys(ROLL_REASONS) as RollGroup[]).map((g) => (
            <label key={g} className="inline-flex items-center gap-1.5">
              <input type="radio" name={`roll-group-${booking.dbId}`} checked={group === g} onChange={() => { setGroup(g); setReason('') }} />
              {g === 'Customer' ? 'Due to the customer' : 'Due to the line or agent'}
            </label>
          ))}
        </div>
        <select className="bk-input mt-2" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Pick the reason</option>
          {ROLL_REASONS[group].map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </fieldset>
      <label className="bk-label block">Comment
        <textarea className="bk-input mt-1" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Optional" />
      </label>
      <p className="bk-caption">Saving moves the booking to the new vessel{eta ? ' and ETA' : ''}. The old vessel stays in the roll-over record.</p>
      {err && <p className="bk-note bk-note-danger" role="alert">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save roll-over'}</button>
        <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" disabled={busy} onClick={onDone}>Cancel</button>
      </div>
    </div>
  )
}

/** One line per roll-over: "Rolled at Nhava Sheva on 12/12: MSC A 1W to MSC B 2W, +7 days. Line/Agent: No space." */
export function RollLine({ r }: { r: Rollover }) {
  const days = daysWord(r.daysAdded)
  return (
    <p className="bk-warning text-[11px]" data-testid="kl-rollover-line">
      Rolled over {r.atKind === 'POL' ? 'at POL' : `at ${r.atPort || 'transhipment'}`} on {bkDate(r.rolledOn)}: {vesselChange(r)}{days ? `, ${days}` : ''}.
      {' '}{r.reasonGroup === 'Customer' ? 'Customer' : 'Line or agent'}: {r.reason}{r.comment ? ` (${r.comment})` : ''}.
    </p>
  )
}

interface OldRoll { id: string; reason: string; old_etd: string | null; new_etd: string | null; old_eta: string | null; new_eta: string | null; rolled_by: string; rolled_at: string }
/** Rolls written down in "Rolled cargo", before roll-overs had their own form. */
function useOldRolls(dbId: string | undefined): OldRoll[] {
  const [rows, setRows] = useState<OldRoll[]>([])
  useEffect(() => {
    if (!dbId) return
    let live = true
    void Promise.resolve(supabase.from('booking_rolls').select('*').eq('booking_id', dbId).order('rolled_at')).then(({ data }) => { if (live) setRows((data ?? []) as OldRoll[]) }, () => undefined)
    return () => { live = false }
  }, [dbId])
  return rows
}
const moved = (what: string, a: string | null, b: string | null) => (b && b !== a ? `${what} ${a ? fmtDate(a) : 'not set'} to ${fmtDate(b)}` : '')

/** Shipment tab: every roll-over on the booking, with the Roll over button. */
export function KlRolloverCard({ booking }: { booking: Booking }) {
  const load = useRollovers(booking.dbId), old = useOldRolls(booking.dbId)
  if (!booking.dbId || !load || load.missing) return null
  const legs = legsOf(booking)
  return (
    <BkCard title="Roll-overs" tag={load.rows.length + old.length ? <span className="bk-caption">{load.rows.length + old.length}</span> : undefined}>
      {load.error && <p className="bk-note bk-note-danger">{load.error}</p>}
      {load.rows.length + old.length === 0 ? <p className="bk-muted text-[13px]">No roll-overs on this booking.</p> : (
        <ol className="space-y-1.5">
          {old.map((r) => <li key={r.id}><p className="bk-warning text-[11px]">Rolled on {fmtDate(r.rolled_at)}, dates only: {[moved('ETD', r.old_etd, r.new_etd), moved('ETA', r.old_eta, r.new_eta)].filter(Boolean).join(', ')}. {r.reason}</p>{r.rolled_by && <span className="bk-caption"> Saved by {r.rolled_by}.</span>}</li>)}
          {load.rows.map((r) => <li key={r.id}><RollLine r={r} />{r.byName && <span className="bk-caption"> Saved by {r.byName}.</span>}</li>)}</ol>
      )}
      <div className="mt-3 flex flex-wrap items-start gap-2">
        <KlRollOverButton booking={booking} at="POL" />
        {legs.length > 1 && <span className="bk-caption self-center">Pick the transhipment vessel inside the form.</span>}
        {legs.length === 1 && booking.transhipment === 'Yes' && <span className="bk-caption self-center">For a roll-over at transhipment, add the onward vessel as a second vessel under Shipment details first.</span>}
      </div>
    </BkCard>
  )
}
