import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { FfShipment } from '../../lib/types'
import { checkCutoff, cutoffTime, cutoffWarning, type CutoffCheck } from '../../lib/rksCutoff'
import { bkDate, todayIst } from './ui'
import { motionOn } from '../../lib/motionKit'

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
  // RKS motion 62: when the booking opens and the cut-off is within 24 hours, the warning flashes amber once (a fading overlay)
  const [flash, setFlash] = useState(false)
  const flashed = useRef(false)
  const cutoffAt = shipment.plannedCyCutoff ? Date.parse(shipment.plannedCyCutoff) : NaN
  const soon = check?.state === 'soon' && Number.isFinite(cutoffAt) && cutoffAt - Date.now() <= 24 * 3600 * 1000 && cutoffAt > Date.now()
  useEffect(() => {
    if (!soon || flashed.current) return
    flashed.current = true
    if (!motionOn()) return
    setFlash(true)
    const t = window.setTimeout(() => setFlash(false), 1250)
    return () => { window.clearTimeout(t); setFlash(false) }
  }, [soon])
  if (!check) return null
  const late = check.state === 'soon' && Number.isFinite(cutoffAt) && cutoffAt < Date.now() // past its hour today
  const text = cutoffWarning(late ? { ...check, state: 'passed' } : check, (d) => `${bkDate(d)}${cutoffTime(shipment.plannedCyCutoff) ? `, ${cutoffTime(shipment.plannedCyCutoff)}` : ''}`)
  if (!text) return null
  return <p className={`bk-note ${check.state === 'passed' || late ? 'bk-note-danger' : 'bk-note-warn'} ${flash ? 'm-cutoff-host' : ''} ${className}`} role="alert">{text}{flash && <span className="m-cutoff-flash" aria-hidden="true" />}</p>
}
