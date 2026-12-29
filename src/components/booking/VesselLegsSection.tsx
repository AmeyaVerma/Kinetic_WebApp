import { MasterPicker } from '../masters/MasterPicker'
import { useEffect, useState } from 'react'
import { isUuid } from '../../lib/uuid'
import { Plus, Ship, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { EditableDateOnlyPill, EditableWallTimePill } from '../ui/EditableDatePill'
import type { Booking, VesselLeg } from '../../lib/types'
import { KL_VOYAGE_TIMES, klVoyageLabel, legFromVoyage, useKlVoyages, type KlVoyage } from '../kinetic/klVoyage'
import { KlVoyageModal } from '../kinetic/KlVoyageModal'
import { legNotes, transitProblem } from '../../lib/bookingChecks'

const EMPTY_LEG: Omit<VesselLeg, 'id'> = {
  vesselId: null,
  vesselName: '',
  voyageNo: '',
  etaOrigin: null,
  etdOrigin: null,
  etaDestination: null,
  portId: null,
  terminal: null,
  plannedGateOpen: null,
  plannedGateClose: null,
  plannedSiCutoff: null,
  plannedVgmCutoff: null,
  plannedCyCutoff: null,
  voyageId: null,
  berthingAt: null,
  sailingAt: null,
}

/** A leg read from the database or built from a booking can carry nulls where a text is expected (a booking with no
    vessel yet). Every leg is passed through here so the card only ever sees strings. */
const safeLeg = (l: VesselLeg): VesselLeg => ({ ...l, vesselName: l.vesselName ?? '', voyageNo: l.voyageNo ?? '' })

/** Legacy bookings (or ones nobody's opened this tab on yet) have no
    vesselLegs array — fall back to a single leg built from the booking's
    flat vessel/voyage/date fields captured at creation. First edit here
    materializes the real array via onChange. */
function legsFromBooking(booking: Booking): VesselLeg[] {
  if (booking.vesselLegs && booking.vesselLegs.length > 0) return booking.vesselLegs.map(safeLeg)
  return [
    {
      id: 'primary',
      vesselId: booking.vesselId,
      vesselName: booking.vesselName ?? '',
      voyageNo: booking.voyageNo ?? '',
      etaOrigin: null,
      etdOrigin: booking.etd || null,
      etaDestination: booking.eta || null,
      portId: null,
      terminal: booking.terminal ?? null,
      plannedGateOpen: booking.plannedGateOpen ?? null,
      plannedGateClose: booking.plannedGateClose ?? null,
      plannedSiCutoff: booking.plannedSiCutoff ?? null,
      plannedVgmCutoff: booking.plannedVgmCutoff ?? null,
      plannedCyCutoff: booking.plannedCyCutoff ?? null,
      voyageId: booking.voyageId ?? null,
    },
  ]
}

/** Vessels section (Shipment details O+D) — one card per vessel leg
    (transhipment support). Vessel/voyage is picked from the Vessels
    master; picking a voyage pre-fills ETD/SOB origin, ETA destination,
    from that voyage's schedule. */
export function VesselLegsSection({
  booking,
  legs: legsIn,
  readOnly,
  onChange,
}: {
  booking: Booking
  /** The legs to show. The booking page passes the Edit draft's copy while
      an Admin is editing, so Cancel discards vessel changes with the rest. */
  legs?: VesselLeg[]
  readOnly?: boolean
  onChange: (legs: VesselLeg[]) => void
}) {
  const legs = (legsIn && legsIn.length > 0 ? legsIn : legsFromBooking(booking)).map(safeLeg)
  // Transhipment = No means a single-leg voyage — only one vessel allowed.
  // Yes opens it up to multiple legs (one per transhipment port).
  const multipleAllowed = booking.transhipment === 'Yes'

  const updateLeg = (id: string, patch: Partial<VesselLeg>) => {
    onChange(legs.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  }
  const addLeg = () => {
    if (!multipleAllowed) return
    onChange([...legs, { id: `leg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ...EMPTY_LEG }])
  }
  const removeLeg = (id: string) => {
    if (legs.length <= 1) return
    onChange(legs.filter((l) => l.id !== id))
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Vessels</p>
        <button
          type="button"
          onClick={addLeg}
          disabled={!multipleAllowed || readOnly}
          title={multipleAllowed ? undefined : 'Set Transhipment to Yes to add more than one vessel'}
          className="flex items-center gap-1 text-xs font-medium text-link hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
        >
          <Plus size={13} /> Add vessel
        </button>
      </div>
      <div className="space-y-4">
        {legs.map((leg, i) => (
          <VesselLegCard
            key={leg.id}
            leg={leg}
            index={i}
            removable={legs.length > 1 && !readOnly}
            readOnly={readOnly}
            bookingRef={booking.bookingRef}
            onChange={(patch) => updateLeg(leg.id, patch)}
            onRemove={() => removeLeg(leg.id)}
          />
        ))}
      </div>
    </div>
  )
}

function VesselLegCard({
  leg,
  index,
  removable,
  readOnly,
  bookingRef,
  onChange,
  onRemove,
}: {
  leg: VesselLeg
  index: number
  removable: boolean
  readOnly?: boolean
  bookingRef: string
  onChange: (patch: Partial<VesselLeg>) => void
  onRemove: () => void
}) {
  // Siddharth, 21 Dec 2026: the voyage comes from the vessel's voyages in the voyage master, or is added in the pop-up. Picking one
  // fills this leg's dates, cut-offs, berthing, and sailing from the voyage; after that the database keeps the leg and the
  // voyage in sync both ways (SQL 2480), so a change here reaches the voyage and every other booking on it.
  const { rows: voyages, loaded, reload } = useKlVoyages(isUuid(leg.vesselId) ? leg.vesselId : null)
  const [adding, setAdding] = useState(false)

  const pickVessel = (v: { id: string; name: string }) => {
    onChange({ vesselId: v.id, vesselName: v.name, voyageNo: '', voyageId: null })
  }

  const pickVoyage = (v: KlVoyage | null) => {
    if (!v) { onChange({ voyageNo: '', voyageId: null }); return }
    onChange(legFromVoyage(v, leg.vesselName))
  }
  const linked = voyages.find((v) => v.id === leg.voyageId) ?? null
  const typedOnly = !leg.voyageId && (leg.voyageNo ?? '').trim() ? (leg.voyageNo ?? '').trim() : ''

  // who moves along: the other open bookings on this voyage, by name
  const [others, setOthers] = useState<string[]>([])
  const voyageId = linked?.id ?? null
  useEffect(() => {
    setOthers([])
    if (!voyageId || readOnly) return
    let live = true
    void Promise.resolve(supabase.from('bookings').select('booking_ref, cancelled, voided, workflow_status').eq('voyage_id', voyageId).neq('booking_ref', bookingRef).order('booking_ref').limit(200)).then(({ data }) => {
      if (live) setOthers(((data as { booking_ref: string; cancelled: boolean | null; voided: boolean | null; workflow_status: string | null }[] | null) ?? []).filter((b) => !b.cancelled && !b.voided && b.workflow_status !== 'Closed').map((b) => b.booking_ref))
    }, () => undefined)
    return () => { live = false }
  }, [voyageId, readOnly, bookingRef])
  const wrong = readOnly ? null : transitProblem(leg.etdOrigin, leg.etaDestination)
  const notes = readOnly ? [] : legNotes(leg)

  // The port of this leg, from the Ports master. On a later leg it prints as the transhipment place on the BL.
  const [portName, setPortName] = useState('')

  useEffect(() => {
    if (!leg.portId) {
      setPortName('')
      return
    }
    let cancelled = false
    supabase
      .from('sea_ports')
      .select('id,name')
      .eq('id', leg.portId)
      .single()
      .then(({ data }) => {
        if (!cancelled && data) setPortName(data.name as string)
      })
    return () => {
      cancelled = true
    }
  }, [leg.portId])

  return (
    <div className="rounded-card border border-line bg-surface-2/40 p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-heading">
          <Ship size={13} className="text-primary" /> Vessel {index + 1}
        </p>
        {removable && (
          <button
            type="button"
            onClick={onRemove}
            title="Remove vessel"
            aria-label={`Remove vessel ${index + 1}`}
            className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-muted hover:text-accent-red"
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {/* Siddharth, 21 Dec (match RKS): the RKS vessel picker, close matches first, "Add to master" when the vessel is not there */}
        <div className="block rounded-btn border border-line bg-surface px-3 py-2 focus-within:border-primary">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Vessel</p>
          <div className="-mx-1 mt-0.5">
            <MasterPicker master="vessel" value={leg.vesselName ?? ''} disabled={readOnly} placeholder="Search or add a vessel"
              onPick={(p) => pickVessel({ id: p.id ?? '', name: p.name })}
              onClear={() => onChange({ vesselId: '', vesselName: '', voyageNo: '' })} />
          </div>
        </div>
        <label className="block rounded-btn border border-line bg-surface px-3 py-2 focus-within:border-primary sm:col-span-2">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Voyage{linked ? ' · from the voyage master' : ''}</p>
          <select
            value={leg.voyageId ?? ''}
            onChange={(e) => {
              if (e.target.value === '__add__') { setAdding(true); return }
              pickVoyage(voyages.find((x) => x.id === e.target.value) ?? null)
            }}
            disabled={readOnly || !leg.vesselName}
            className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="" className="bg-white text-[#0F172A]">
              {!leg.vesselName ? 'Pick the vessel first' : !loaded ? 'Loading voyages…' : typedOnly ? `${typedOnly} (added to the voyage master when you save)` : voyages.length ? 'Pick a voyage' : 'No voyages yet: add one'}
            </option>
            {voyages.map((v) => (
              <option key={v.id} value={v.id} className="bg-white text-[#0F172A]">{klVoyageLabel(v)}</option>
            ))}
            {!readOnly && <option value="__add__" className="bg-white text-[#0F172A]">+ Add a new voyage…</option>}
          </select>
          {linked && !readOnly && (
            <p className="mt-1 text-[10px] text-muted">A change to a date or cut-off here changes the voyage and every open booking on it{others.length ? `: ${others.slice(0, 6).join(', ')}${others.length > 6 ? ` and ${others.length - 6} more` : ''}` : ''}.</p>
          )}
        </label>
        <KlVoyageModal
          open={adding}
          vesselId={isUuid(leg.vesselId) ? leg.vesselId : null}
          vesselName={leg.vesselName}
          existing={voyages}
          start={{ voyage: (leg.voyageNo ?? '').toUpperCase(), polEtd: leg.etdOrigin, podEta: leg.etaDestination }}
          onClose={() => setAdding(false)}
          onSaved={(v) => { setAdding(false); reload(); pickVoyage(v) }}
          onTyped={(patch) => { setAdding(false); onChange({ ...patch, voyageId: null }) }}
        />
        <EditableDateOnlyPill
          label="ETA Origin"
          value={(leg.etaOrigin ?? '').slice(0, 10)}
          disabled={readOnly}
          onChange={(v) => onChange({ etaOrigin: v || null })}
        />
        <EditableDateOnlyPill
          label="ETD / SOB Origin"
          value={(leg.etdOrigin ?? '').slice(0, 10)}
          disabled={readOnly}
          onChange={(v) => onChange({ etdOrigin: v || null })}
        />
        <EditableDateOnlyPill
          label="ETA Destination"
          value={(leg.etaDestination ?? '').slice(0, 10)}
          disabled={readOnly}
          onChange={(v) => onChange({ etaDestination: v || null })}
        />
        <div className="sm:col-span-2">
          <p className="font-mono text-[10px] uppercase tracking-wide text-muted">Port</p>
          <MasterPicker master="sea_port" value={portName} disabled={readOnly} placeholder="Search the Ports master"
            onPick={(p) => { onChange({ portId: p.id ?? null }); setPortName(p.name) }} onClear={() => { onChange({ portId: null }); setPortName('') }} />
        </div>
        {KL_VOYAGE_TIMES.map(([, label, key]) => (
          <EditableWallTimePill
            key={key}
            label={label}
            hint="India time"
            value={(leg[key] as string | null | undefined) ?? ''}
            disabled={readOnly}
            onChange={(v) => onChange({ [key]: v || null } as Partial<VesselLeg>)}
          />
        ))}
      </div>
      {wrong && <p className="mt-2 text-[12px] font-medium text-accent-coral" role="alert" data-testid="leg-wrong">{wrong}</p>}
      {notes.map((n) => <p key={n} className="mt-2 text-[12px] font-medium text-accent-orange" role="status" data-testid="leg-note">{n}</p>)}
    </div>
  )
}
