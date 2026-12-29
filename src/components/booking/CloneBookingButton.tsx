import { istDay } from '../../lib/dates'
import { useState } from 'react'
import { useAccess } from '../../lib/access'
import { useNavigate } from 'react-router-dom'
import { Copy } from 'lucide-react'
import { Button } from '../ui/Button'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import type { Booking } from '../../lib/types'

/**
 * Clone a booking (REQ-048): the parties, lane, cargo and agents are copied; the
 * new booking gets its own server-allocated number, no dates, no container numbers,
 * no vessel and no charges (marked "Costing later"), so nothing is carried that
 * belongs to the first shipment.
 */
export function CloneBookingButton({ booking }: { booking: Booking }) {
  const c = useCloneBooking(booking)
  if (!c.can) return null
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant="secondary" disabled={c.busy} className="disabled:opacity-50" onClick={() => void c.run()}>
        <Copy size={13} /> {c.busy ? 'Copying…' : 'Copy booking'}
      </Button>
      {c.error && <span className="text-xs text-accent-coral">{c.error}</span>}
    </span>
  )
}

/** The clone itself, for a More menu (K-F25): `can`, `run`, `busy` and the error to show. */
export function useCloneBooking(booking: Booking): { can: boolean; run: () => Promise<void>; busy: boolean; error: string } {
  const createBooking = useDataStore((s) => s.createBooking)
  const user = useCurrentUser()
  const access = useAccess()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canClone = (access.can('rb.copy.use') || access.can('kb.copy.use')) && !!booking.dbId

  const clone = async () => {
    if (!window.confirm(`Copy ${booking.bookingRef} into a new booking with its own number? Dates, vessel, containers and charges are not copied.`)) return
    setBusy(true)
    setError('')
    const id = await createBooking(
      {
        direction: booking.direction,
        bookingPartyId: booking.bookingPartyId,
        bookingPartyName: booking.bookingPartyName,
        bookingDate: istDay(new Date()),
        principal: booking.principal,
        shipper: booking.shipper,
        consignee: booking.consignee,
        notifyParty: booking.notifyParty,
        originAgentId: booking.originAgentId ?? null,
        destinationAgentId: booking.destinationAgentId ?? null,
        freeDaysOrigin: booking.freeDaysOrigin, // Kinetic: the database puts today's standards in (SQL 3571)
        freeDaysDest: booking.freeDaysDest,
        transitTime: booking.transitTime,
        vesselId: '',
        vesselName: '',
        voyageNo: '',
        portOfReceipt: booking.portOfReceipt,
        pol: booking.pol,
        pod: booking.pod,
        finalPlaceOfDischarge: booking.finalPlaceOfDischarge,
        etd: '',
        eta: '',
        freightTerms: booking.freightTerms ?? null,
        surveyorId: booking.surveyorId ?? null,
        emptyYardId: booking.emptyYardId ?? null,
        depotId: booking.depotId ?? null,
        surveyorRefId: booking.surveyorRefId ?? null,
        containerType: booking.containerType,
        containerQty: booking.containerQty,
        containerNos: [],
        costingLater: true,
        commodity: booking.commodity,
        hsCode: booking.hsCode,
        packages: booking.packages,
        packageType: booking.packageType,
        grossWeightKg: booking.grossWeightKg,
        sealNo: '',
      } as unknown as Parameters<typeof createBooking>[0],
      [],
      { actor: user?.name ?? 'Ops', isAdmin: user?.role === 'admin' },
    )
    setBusy(false)
    if (!id) return setError('Could not create the booking. Nothing was created.')
    navigate(`/nvocc/${id}`)
  }

  return { can: canClone, run: clone, busy, error }
}
