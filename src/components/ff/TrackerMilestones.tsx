import { useEffect, useState } from 'react'
import { CheckCircle2, Circle } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { deriveVesselStatus } from '../../lib/lifecycleVessel'
import { LifecycleVesselLine } from './LifecycleVesselLine'
import type { FfShipment } from '../../lib/types'

/**
 * 7 Dec (Phase 19A): the plain, customer-style view of one shipment on the Tracker: the moving ship (Phase 34) and a short milestone
 * timeline with planned and actual dates. No document steps. Planned dates come from the voyage (POL ETD, POD ETA, Phase 6); actual
 * dates come from the container activities (Phase 14) and the lifecycle ticks that describe a physical event.
 */
interface Milestone { key: string; label: string; planned?: string | null; actual?: string | null }

const firstTick = (ticks: { step_name: string; done_on: string | null }[], re: RegExp) =>
  ticks.filter((t) => re.test(t.step_name) && t.done_on).map((t) => t.done_on as string).sort()[0] ?? null
const firstMark = (marks: { step_key: string; done_on: string | null }[], key: string) =>
  marks.filter((m) => m.step_key === key && m.done_on).map((m) => m.done_on as string).sort()[0] ?? null
const lastMark = (marks: { step_key: string; done_on: string | null }[], key: string, need: number) => {
  const d = marks.filter((m) => m.step_key === key && m.done_on).map((m) => m.done_on as string).sort()
  return need > 0 && d.length >= need ? d[d.length - 1] : null   // "returned" only when every container is back
}

export function TrackerMilestones({ shipment }: { shipment: FfShipment }) {
  const [ticks, setTicks] = useState<{ step_name: string; done_on: string | null }[]>([])
  const [marks, setMarks] = useState<{ container_no: string; step_key: string; done_on: string | null }[]>([])
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!shipment.dbId) return
    let live = true
    void Promise.all([
      supabase.from('ff_lifecycle_ticks').select('step_name, done_on').eq('ff_shipment_id', shipment.dbId).is('unticked_at', null),
      supabase.from('ff_containers').select('container_no, empty_pickup_on, stuffed_on, gate_in_on, port_in_on, empty_dropoff_on, empty_return_on').eq('ff_shipment_id', shipment.dbId),
    ]).then(([t, m]) => {
      if (!live) return
      setTicks((t.data as typeof ticks) ?? [])
      // the container dates (R5d) read as the same kind of marks this screen always used
      const keyed: [string, string][] = [['empty_pickup', 'empty_pickup_on'], ['loaded', 'stuffed_on'], ['port_in', 'port_in_on'], ['port_in', 'gate_in_on'], ['empty_return', 'empty_dropoff_on'], ['empty_return', 'empty_return_on']]
      const cs = (m.data as Record<string, string | null>[] | null) ?? []
      setMarks(cs.flatMap((c) => keyed.filter(([, col]) => c[col]).map(([k, col]) => ({ container_no: String(c.container_no), step_key: k, done_on: c[col] }))))
      setLoaded(true)
    })
    return () => { live = false }
  }, [shipment.dbId])

  const imp = shipment.bookingType === 'Import'
  const air = shipment.mode === 'Air'
  const containers = new Set(marks.map((m) => m.container_no)).size
  const ms: Milestone[] = [
    { key: 'booked', label: 'Booking confirmed', actual: shipment.createdAt?.slice(0, 10) },
    ...(!imp && !air ? [
      { key: 'empty', label: 'Empty picked up', actual: firstMark(marks, 'empty_pickup') ?? firstTick(ticks, /empty container picked up/i) },
      { key: 'gate', label: 'Gate-in / Loaded', actual: firstMark(marks, 'loaded') ?? firstMark(marks, 'port_in') ?? firstTick(ticks, /gate-in/i) },
    ] : []),
    { key: 'sailed', label: air ? 'Flight departed (POL ETD)' : 'Sailed (POL ETD)', planned: shipment.polEtd, actual: firstTick(ticks, /sailed|flight departed|on board/i) },
    ...((shipment.transhipmentLegs ?? 0) > 0 ? [{ key: 'tranship', label: `Transhipment (${shipment.transhipmentLegs})` }] : []),
    { key: 'arrived', label: air ? 'Flight arrived (POD ETA)' : 'Arrived POD (POD ETA)', planned: shipment.podEta, actual: firstTick(ticks, /vessel arrived|flight arrived|arrived at|arrived and delivered/i) ?? (imp ? firstMark(marks, 'port_in') : null) },
    ...(imp && !air ? [{ key: 'discharged', label: 'Discharged', actual: firstTick(ticks, /discharged/i) ?? firstMark(marks, 'port_in') }] : []),
    { key: 'delivered', label: imp && !air ? 'Delivered / Empty returned' : 'Delivered', actual: (imp && !air ? lastMark(marks, 'empty_return', containers) : null) ?? firstTick(ticks, /delivered|empty (container )?returned/i) },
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
