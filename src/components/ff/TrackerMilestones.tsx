import { useEffect, useState } from 'react'
import { CheckCircle2, Circle } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, istDay } from '../../lib/dates'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { LifecycleVesselLine } from './LifecycleVesselLine'
import type { FfShipment } from '../../lib/types'

/**
 * 7 Dec (Phase 19A): the plain, customer-style view of one shipment on the Tracker: the moving ship (Phase 34) and a short milestone
 * timeline with planned and actual dates. No document steps. Planned dates come from the voyage (POL ETD, POD ETA, Phase 6); actual
 * dates come from the container activities (Phase 14) and the lifecycle ticks that describe a physical event.
 */
interface Milestone { key: string; label: string; planned?: string | null; actual?: string | null }

/** R5f: the date a lifecycle step holds (by step code): the earliest container date, else the booking-level date, ticked or not. */
const stepOn = (dates: Map<string, string>, ...codes: string[]) => codes.map((c) => dates.get(c)).find(Boolean) ?? null
const firstMark = (marks: { step_key: string; done_on: string | null }[], key: string) =>
  marks.filter((m) => m.step_key === key && m.done_on).map((m) => m.done_on as string).sort()[0] ?? null
const lastMark = (marks: { step_key: string; done_on: string | null }[], key: string, need: number) => {
  const d = marks.filter((m) => m.step_key === key && m.done_on).map((m) => m.done_on as string).sort()
  return need > 0 && d.length >= need ? d[d.length - 1] : null   // "returned" only when every container is back
}

export function TrackerMilestones({ shipment }: { shipment: FfShipment }) {
  const [dates, setDates] = useState<Map<string, string>>(new Map())
  const [marks, setMarks] = useState<{ container_no: string; step_key: string; done_on: string | null }[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!shipment.dbId) return
    let live = true
    void Promise.all([
      supabase.rpc('ff_step_eff', { p_ff: shipment.dbId }),
      supabase.from('ff_containers').select('id, container_no, empty_pickup_on, stuffed_on, gate_in_on, port_in_on, empty_dropoff_on, empty_return_on').eq('ff_shipment_id', shipment.dbId),
    ]).then(([t, m]) => {
      if (!live) return
      setDates(new Map(((t.data as { step_code: string; eff: string | null }[]) ?? []).filter((x) => x.eff).map((x) => [x.step_code, x.eff as string])))
      // the container dates (R5d) read as the same kind of marks this screen always used; keyed by the row, since a container may have no number yet
      const keyed: [string, string][] = [['empty_pickup', 'empty_pickup_on'], ['loaded', 'stuffed_on'], ['port_in', 'port_in_on'], ['port_in', 'gate_in_on'], ['empty_return', 'empty_dropoff_on'], ['empty_return', 'empty_return_on']]
      const cs = (m.data as Record<string, string | null>[] | null) ?? []
      setMarks(cs.flatMap((c) => keyed.filter(([, col]) => c[col]).map(([k, col]) => ({ container_no: String(c.id ?? c.container_no), step_key: k, done_on: c[col] }))))
      setLoaded(true)
    })
    return () => { live = false }
  }, [shipment.dbId])

  const imp = shipment.bookingType === 'Import'
  const air = shipment.mode === 'Air'
  const containers = new Set(marks.map((m) => m.container_no)).size
  const ms: Milestone[] = [
    { key: 'booked', label: 'Booking confirmed', actual: istDay(shipment.createdAt) || undefined },
    ...(!imp && !air ? [
      { key: 'empty', label: 'Empty picked up', actual: firstMark(marks, 'empty_pickup') ?? stepOn(dates, 'exp_empty_pickup') },
      { key: 'gate', label: 'Gate-in / Loaded', actual: firstMark(marks, 'loaded') ?? firstMark(marks, 'port_in') ?? stepOn(dates, 'exp_gate_in') },
    ] : []),
    { key: 'sailed', label: air ? 'Flight departed (POL ETD)' : 'Sailed (POL ETD)', planned: shipment.polEtd, actual: stepOn(dates, 'exp_sailed', 'imp_on_board') },
    ...((shipment.transhipmentLegs ?? 0) > 0 ? [{ key: 'tranship', label: `Transhipment (${shipment.transhipmentLegs})` }] : []),
    { key: 'arrived', label: air ? 'Flight arrived (POD ETA)' : 'Arrived POD (POD ETA)', planned: shipment.podEta, actual: (imp ? stepOn(dates, 'imp_discharged') ?? firstMark(marks, 'port_in') : null) },
    ...(imp && !air ? [{ key: 'discharged', label: 'Discharged', actual: stepOn(dates, 'imp_discharged') ?? firstMark(marks, 'port_in') }] : []),
    { key: 'delivered', label: imp && !air ? 'Delivered / Empty returned' : 'Delivered', actual: (imp && !air ? lastMark(marks, 'empty_return', containers) : null) ?? stepOn(dates, imp ? 'imp_empty_drop' : 'exp_empty_return') },
  ]
  const reached = ms.filter((m) => m.actual).length
  const { status, overdueDays } = deriveVesselStatus(shipment)

  return (
    <div className="space-y-4 px-4 py-4" data-testid="tracker-milestones">
      <LifecycleVesselLine
        stepsDone={Math.max(0, reached - 1)}
        totalSteps={ms.length - 1}
        mode={air ? 'air' : 'sea'}
        status={status}
        originLabel={shipment.portOfLoading || shipment.origin}
        destinationLabel={shipment.destination}
        currentStepName={[...ms].reverse().find((m) => m.actual)?.label ?? null}
        nextStepName={ms.find((m) => !m.actual)?.label ?? null}
        lastDate={[...ms].reverse().find((m) => m.actual)?.actual ?? null}
        holdReason={shipment.holdReason}
        cancelledReason={shipment.cancelledReason}
        overdueDays={overdueDays}
        compact
      />
      {!loaded ? <p className="text-xs text-muted">Loading…</p> : (
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {ms.map((m) => (
            <li key={m.key} className={`flex items-start gap-2 rounded-btn border px-3 py-2 ${m.actual ? 'border-primary/40 bg-primary/5' : 'border-line'}`}>
              {m.actual ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-primary" /> : <Circle size={15} className="mt-0.5 shrink-0 text-muted" />}
              <span className="min-w-0">
                <span className="block text-[12.5px] font-semibold text-heading">{m.label}</span>
                <span className="block text-[11px] text-muted">
                  {m.planned ? `Planned ${fmtDate(m.planned)}` : ''}{m.planned && m.actual ? ' · ' : ''}{m.actual ? `Done ${fmtDate(m.actual)}` : m.planned ? '' : 'Not yet'}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
