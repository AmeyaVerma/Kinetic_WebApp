import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { checkCutoff, cutoffWarning, type CutoffCheck } from '../../lib/rksCutoff'
import { bkDate, todayIst } from './ui'

/** The export's cut-off against its containers' gate-in dates (null while loading, or for an import / a booking with no cut-off). */
export function useCutoffCheck(f: FfShipment, refresh = 0): CutoffCheck | null {
  const [check, setCheck] = useState<CutoffCheck | null>(null)
  const on = f.bookingType === 'Export' && !!f.plannedCyCutoff && !!f.dbId
  useEffect(() => {
    if (!on) { setCheck(null); return }
    let live = true
    void supabase.from('ff_containers').select('gate_in_on').eq('ff_shipment_id', f.dbId as string).then(({ data, error }) => {
      if (!live || error) return
      setCheck(checkCutoff(f.plannedCyCutoff, ((data as { gate_in_on: string | null }[]) ?? []).map((r) => r.gate_in_on), todayIst()))
    })
    return () => { live = false }
  }, [on, f.dbId, f.plannedCyCutoff, refresh])
  return check
}

/**
 * Ameya (20 Dec): "if container isnt gated in by the cut off, warning is shown". Shown on the booking from 2 days before the cut-off,
 * and in red once it has passed, while any container is still not gated in. Nothing shows once every container is gated in.
 */
export function CutoffWarning({ shipment, refresh, className = '' }: { shipment: FfShipment; refresh?: number; className?: string }) {
  const check = useCutoffCheck(shipment, refresh)
  if (!check) return null
  const text = cutoffWarning(check, (d) => bkDate(d))
  if (!text) return null
  return <p className={`bk-note ${check.state === 'passed' ? 'bk-note-danger' : 'bk-note-warn'} ${className}`} role="alert">{text}</p>
}
