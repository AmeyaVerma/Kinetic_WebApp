import { lazy, Suspense, useEffect, useState } from 'react'
import { useDataStore } from '../../store/useDataStore'
import type { Booking, FfShipment } from '../../lib/types'
import { useKlMoney } from '../../lib/klMoney'
import { KlContainersCroTab } from '../kinetic/KlContainersCroTab'
import { KlReleaseGate } from '../kinetic/KlReleaseGate'
import { KlHazGate } from '../kinetic/KlHazGate'
import { KlStatusStrip, useKlBookingStatus } from '../kinetic/KlBookingStatus'
import { KlDocChecklist } from '../kinetic/KlDocChecklist'
import { KlDetentionToInvoice } from '../kinetic/KlDetentionToInvoice'
import { KlMnrToInvoice } from '../kinetic/KlMnrToInvoice'
import { useKlBookingFacts } from '../kinetic/useKlBookingFacts'
import { TextF, useRksEdit } from '../ff/RksBookingTabs'
import { BkCard, Chip } from './ui'
import type { Prefill } from './slots'

const DocumentMakerTab = lazy(() => import('../booking/DocumentMakerTab').then((m) => ({ default: m.DocumentMakerTab })))

/**
 * 1360 (Dec 18, Ameya: "just like rks but for nvocc"): a Kinetic NVOCC booking is the RKS booking page with these NVOCC
 * parts added. Each part reads the booking's linked NVOCC record (bookings, module nvocc), which keeps the boxes, CRO,
 * D&D, M&R and release lock it always had. Forwarding and RKS bookings never render any of this.
 */
export function useNvoccTwin(f: FfShipment): Booking | undefined {
  const { bookings, fetchBookings } = useDataStore()
  const twin = f.nvocc && f.nvoccBookingId ? bookings.find((b) => b.dbId === f.nvoccBookingId) : undefined
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!f.nvocc || !f.nvoccBookingId || twin || asked) return
    setAsked(true)
    void fetchBookings()
  }, [f.nvocc, f.nvoccBookingId, twin, asked, fetchBookings])
  return twin
}

export function NvoccChip({ shipment: f }: { shipment: FfShipment }) {
  if (!f.nvocc) return null
  return <Chip kind="booked" title={`NVOCC booking on ${f.principal || 'Kinetic Line'} boxes`}>NVOCC · {f.principal || 'Kinetic Line'}</Chip>
}

/** Header note: hazardous cargo keeps reminding about the MSDS, never blocks (Ameya's rule). */
export function NvoccHeaderNotes({ shipment: f }: { shipment: FfShipment }) {
  const twin = useNvoccTwin(f)
  if (!f.nvocc) return null
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2"><NvoccChip shipment={f} /></div>
      {twin?.dbId && twin.hazmatStatus === 'Haz' && <div className="mt-2"><KlHazGate bookingId={twin.dbId} /></div>}
    </>
  )
}

/** Shipment tab: principal and free days, edited with the rest of the booking under Edit. */
export function NvoccDetailsCard({ shipment: f }: { shipment: FfShipment }) {
  const c = useRksEdit()
  if (!f.nvocc) return null
  return (
    <BkCard title="NVOCC details" tag={<NvoccChip shipment={f} />}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <TextF label="Principal" k="principal" />
        <TextF label="Free days at origin" k="freeDaysOrigin" type="number" />
        <TextF label="Free days at destination" k="freeDaysDest" type="number" />
      </div>
      {c.editing && <p className="bk-muted mt-2 text-[12px]">New NVOCC bookings start at 5 days at origin and 14 at destination. Change them here for this booking only.</p>}
    </BkCard>
  )
}

/** Container info tab: boxes come from the Kinetic fleet (allocate, swap, take off) and the CRO is issued here. */
export function NvoccBoxes({ shipment: f }: { shipment: FfShipment }) {
  const twin = useNvoccTwin(f)
  if (!f.nvocc) return null
  if (!twin) return <BkCard title="Boxes and CRO"><p className="bk-muted text-[13px]">Loading the NVOCC boxes…</p></BkCard>
  return <NvoccBoxesWired booking={twin} />
}

function NvoccBoxesWired({ booking }: { booking: Booking }) {
  const c = useRksEdit()
  const facts = useKlBookingFacts(booking, true)
  const { fetchFfShipments } = useDataStore()
  return (
    <BkCard title="Boxes and CRO">
      <KlContainersCroTab booking={booking} editing={c.editing} facts={{ surveyorId: facts.surveyorId, emptyYardId: facts.emptyYardId }}
        onChanged={() => { facts.reload(); void fetchFfShipments() }} />
    </BkCard>
  )
}

/** Documents tab: release lock (paid Tax Invoice or an Admin override), the NVOCC document list and the BL / DO / CRO maker. */
export function NvoccDocuments({ shipment: f }: { shipment: FfShipment }) {
  const twin = useNvoccTwin(f)
  if (!f.nvocc || !twin?.dbId) return null
  return (
    <div className="mb-5 space-y-5">
      <KlReleaseGate bookingId={twin.dbId} bookingRef={f.ref} />
      <NvoccDocChecklist booking={twin} />
      <BkCard title="BL, DO, CRO and other NVOCC documents">
        <Suspense fallback={<p className="bk-muted text-[13px]">Loading the document maker…</p>}>
          <DocumentMakerTab booking={twin} />
        </Suspense>
      </BkCard>
    </div>
  )
}

function NvoccDocChecklist({ booking }: { booking: Booking }) {
  const facts = useKlBookingFacts(booking, true)
  return <KlDocChecklist booking={booking} facts={facts} />
}

/** Lifecycle tab: the box status strip (CRO issued, empty out, gated in, sailed, arrived, empty returned). */
export function NvoccStatus({ shipment: f }: { shipment: FfShipment }) {
  const twin = useNvoccTwin(f)
  const st = useKlBookingStatus(twin?.dbId, !!f.nvocc && !!twin?.dbId)
  if (!f.nvocc || !twin || !st.status) return null
  return <BkCard title="Box status"><KlStatusStrip status={st.status} direction={twin.direction} /></BkCard>
}

/** Invoicing tab: detention bills and M&R repairs waiting to go on an invoice. Both open the invoice editor filled in. */
export function NvoccToInvoice({ shipment: f, onPrefill }: { shipment: FfShipment; onPrefill: (p: Prefill) => void }) {
  const twin = useNvoccTwin(f)
  const { seesAmounts } = useKlMoney()
  if (!f.nvocc || !twin?.dbId || !seesAmounts) return null
  const put = (lines: Prefill['lines']) => onPrefill({ lines, nonce: Date.now() })
  return (
    <div className="mb-5 space-y-4">
      <KlDetentionToInvoice bookingId={twin.dbId} onPrefill={put} />
      <KlMnrToInvoice bookingId={twin.dbId} onPrefill={put} />
    </div>
  )
}
