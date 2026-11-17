import { useEffect, useState } from 'react'
import { Route, AlertTriangle } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'

interface Leg {
  id: string
  seq: number
  mode: string
  origin: string
  destination: string
  carrier: string | null
  vessel_or_flight: string | null
  etd: string | null
  eta: string | null
}

/**
 * The legs of a multimodal shipment, in order (REQ-150), and a note on an older shipment whose
 * typed lane could not be matched to exactly one port when the lanes were moved to the port masters.
 */
export function LegsPanel({ shipmentDbId, mode, laneNeedsReview }: { shipmentDbId: string; mode: string; laneNeedsReview?: boolean }) {
  const [legs, setLegs] = useState<Leg[]>([])
  useEffect(() => {
    if (mode !== 'Multimodal') return
    void (async () => {
      const { data } = await supabase.from('ff_legs').select('id, seq, mode, origin, destination, carrier, vessel_or_flight, etd, eta').eq('ff_shipment_id', shipmentDbId).order('seq')
      setLegs((data as Leg[]) ?? [])
    })()
  }, [shipmentDbId, mode])

  if (mode !== 'Multimodal' && !laneNeedsReview) return null
  return (
    <div className="space-y-2 rounded-card border border-line bg-surface p-4">
      {laneNeedsReview && (
        <p className="flex items-center gap-2 text-xs text-accent-orange">
          <AlertTriangle size={13} /> The lane on this shipment was typed by hand and did not match exactly one port in the master. Please check it.
        </p>
      )}
      {mode === 'Multimodal' && (
        <>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><Route size={13} /> Legs</p>
          {legs.map((l) => (
            <p key={l.id} className="flex flex-wrap items-center gap-x-3 text-xs">
              <span className="w-5 font-mono text-muted">{l.seq}</span>
              <span className="font-medium text-heading">{l.mode}</span>
              <span>{l.origin} → {l.destination}</span>
              <span className="text-muted">{[l.carrier, l.vessel_or_flight].filter(Boolean).join(' · ')}</span>
              <span className="font-mono text-muted">{fmtDate(l.etd) || '—'} → {fmtDate(l.eta) || '—'}</span>
            </p>
          ))}
          {legs.length === 0 && <p className="text-xs text-muted">No legs recorded.</p>}
        </>
      )}
    </div>
  )
}
