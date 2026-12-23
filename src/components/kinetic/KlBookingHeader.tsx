import type { ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import { portShown } from '../../lib/portDisplay'
import type { Booking } from '../../lib/types'
import { bookingTypeLabel } from '../../lib/bookingType'
import { Button } from '../ui/Button'
import { useBookingEdit } from '../booking/BookingEditContext'
import { useNvoccHold } from '../booking/HoldControl'
import { useCloneBooking } from '../booking/CloneBookingButton'
import { MoreMenu } from '../rks-booking/BookingHeader'
import { Chip, Skel, type ChipKind } from '../rks-booking/ui'
import { KycBadge } from '../kyc/KycBadge'
import { KlKycBanner } from '../kyc/KycBlock'
import { BackLink } from '../../components/ui/BackLink'

const STATUS_CHIP: Record<string, ChipKind> = {
  Booked: 'booked', 'CRO issued': 'booked', Allocated: 'booked', 'Empty out': 'transit', 'Gated in': 'arrived', 'Gated in full': 'arrived',
  'BL approved': 'arrived', 'BL released': 'transit', Sailed: 'transit', Arrived: 'arrived', Delivered: 'delivered', 'Empty returned': 'delivered',
  Closed: 'delivered', Hold: 'hold', Cancelled: 'booked',
}

/**
 * Part 3 (18 Dec): the Kinetic NVOCC booking header in the RKS pattern (BookingHeader): breadcrumb, booking number, type and status
 * chips, the one line of party, lane and vessel, Edit on the right with a More menu (Print, Copy booking no., Hold or Resume,
 * Reuse booking, Copy link), and the small lifecycle ship (KlHeaderShip) underneath. Hold keeps its reason box and its rules (anyone
 * who edits NVOCC bookings resumes at once; a booking held by the credit check waits for an Admin, the server says so).
 * Reuse booking is the old Clone booking button. The old "Latest update" line, the read-only bar and Assign (Sales owner) are gone:
 * everyone owns every booking, and the History tab keeps every change.
 */
export function KlBookingHeader({ booking, status, statusWaiting, onHold, isAdmin, ship, notes }: {
  booking: Booking
  isAdmin: boolean
  /** The box-based status (kl_booking_status, Closed from the lifecycle) or the workflow word before it loads */
  status: string | null
  statusWaiting: boolean
  onHold: boolean
  ship: ReactNode
  notes?: ReactNode
}) {
  const edit = useBookingEdit()
  const { dirtyCount } = edit
  const hold = useNvoccHold({ dbId: booking.dbId, onHold, isAdmin })
  const reuse = useCloneBooking(booking)
  const live = !booking.cancelled && !booking.demo && !!booking.dbId
  const more = [
    { label: 'Print or save as PDF', run: () => window.print() },
    { label: 'Copy booking no.', run: () => void navigator.clipboard?.writeText(booking.bookingRef) },
    { label: 'Hold booking', run: hold.startHold, show: live && !onHold },
    { label: hold.canResume ? 'Resume booking' : 'Ask an Admin to resume', run: hold.resume, show: live && onHold },
    { label: 'Reuse booking', run: () => void reuse.run(), show: reuse.can && !reuse.busy },
    { label: 'Copy link to this booking', run: () => void navigator.clipboard?.writeText(`${window.location.origin}/nvocc/${booking.dbId ?? booking.id}`) },
  ]
  const type = bookingTypeLabel(booking)
  const shown = booking.cancelled ? (booking.voided ? 'Voided' : 'Cancelled') : onHold ? 'Hold' : status
  const lane = `${portShown(booking.pol) || 'POL not set'} to ${portShown(booking.finalPlaceOfDischarge || booking.pod) || 'POD not set'}`
  const vessel = [booking.vesselName, booking.voyageNo].filter((x) => x && x.trim()).join(' / ')

  return (
    <header className="bk-card">
      <div className="px-5 pt-4">
        <nav className="bk-caption mb-2" aria-label="Breadcrumb">
          <BackLink to="/nvocc" className="bk-link" onClick={(e) => {
            if (dirtyCount > 0 && !window.confirm(`You have ${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'} on this booking. Leave and discard them?`)) e.preventDefault()
          }}>NVOCC bookings</BackLink> <span aria-hidden="true">/</span> <span className="bk-text-2">{booking.bookingRef}</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="bk-title bk-mono">{booking.bookingRef}</h1>
              {type && <Chip kind={booking.direction === 'Import' ? 'transit' : 'arrived'}>{type}</Chip>}
              <Chip kind="outline">NVOCC</Chip>
              {statusWaiting ? <span className="inline-block w-20"><Skel h={22} /></span> : shown ? <Chip kind={STATUS_CHIP[shown] ?? 'booked'}>{shown === 'Hold' ? 'On hold' : shown}</Chip> : null}
              {booking.hazmatStatus === 'Haz' && <Chip kind="hold">Haz</Chip>}
              {/* 1500 (change 1): the booking party's KYC status, with what is missing (same badge as the RKS header) */}
              <KycBadge partyId={booking.bookingPartyId && /^[0-9a-f-]{36}$/i.test(booking.bookingPartyId) ? booking.bookingPartyId : null} name={booking.bookingPartyName} />
            </div>
            <p className="bk-text-2 mt-1 text-[13px]">
              {[booking.bookingPartyName, lane, vessel, booking.hblNo ? `HBL ${booking.hblNo}` : ''].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <EditButtons />
            <MoreMenu items={more.filter((m) => m.show !== false)} />
          </div>
        </div>
        {(onHold || hold.form || hold.message || reuse.busy || reuse.error) && (
          <div className="mt-2 space-y-2">
            {hold.form}
            {/* the On hold line with its reason; Resume is in More */}
            {onHold && <p className="bk-note bk-note-warn" data-testid="kl-on-hold"><strong>On hold.</strong> {hold.heldFor ?? ''}</p>}
            {hold.message}
            {reuse.busy && <p className="bk-caption">Making the new booking…</p>}
            {reuse.error && <p className="bk-note bk-note-danger">{reuse.error}</p>}
          </div>
        )}
        {/* 1730 (change 5): red banner while Kinetic's KYC block is on and the customer's KYC is short (same as the RKS header) */}
        {!booking.cancelled && <KlKycBanner bookingDbId={booking.dbId} className="mt-2" />}
        {notes}
      </div>
      <div className="mt-3 border-t px-5 pb-3" style={{ borderColor: 'var(--bk-row)' }}>{ship}</div>
    </header>
  )
}

/** Edit, then Save and Cancel, for the whole booking (the old read-only bar, made small like RKS's Edit). */
function EditButtons() {
  const { editing, canEdit, editable, dirtyCount, saving, error, begin, cancel, save } = useBookingEdit()
  if (!canEdit || !editable) return null
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {!editing && <Button size="sm" variant="secondary" onClick={begin}><Pencil size={13} /> Edit</Button>}
        {editing && (
          <>
            <span className="bk-caption">{dirtyCount === 0 ? 'No changes yet' : `${dirtyCount} ${dirtyCount === 1 ? 'field' : 'fields'} changed`}</span>
            <Button size="sm" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : dirtyCount === 0 ? 'Done' : 'Save'}</Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={cancel}>Cancel</Button>
          </>
        )}
      </div>
      {error && <p className="max-w-xs text-right text-[11px] bk-danger">{error}</p>}
    </div>
  )
}
