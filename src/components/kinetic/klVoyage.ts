import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { VesselLeg } from '../../lib/types'

/**
 * Siddharth, 21 Dec 2026: Kinetic's voyage master. A voyage (vessel_voyages) holds POL ETA, POL ETD, POD ETA, the cut-offs (VGM, SI,
 * gate open, gate close, CY), berthing and sailing, and the terminal. Each vessel leg of a booking carries voyageId, and the database
 * (SQL 2480) keeps the leg and the voyage in sync both ways: a change on a booking goes to the voyage and from there to every other open
 * booking on it, and a change on the voyage goes to every open booking on it.
 *
 * Times are India time, kept as the wall-clock text "YYYY-MM-DDTHH:MM" (or "YYYY-MM-DD" when no time is set), on the leg and in the forms.
 */
export interface KlVoyage {
  id: string
  vessel_id: string
  voyage: string | null
  pol: string | null
  pod: string | null
  pol_eta: string | null
  pol_etd: string | null
  pod_eta: string | null
  terminal: string | null
  gate_open: string | null
  gate_close: string | null
  si_cutoff: string | null
  vgm_cutoff: string | null
  cy_cutoff: string | null
  berthing_at: string | null
  sailing_at: string | null
  pending_by: string | null
}
export const KL_VOYAGE_COLS =
  'id, vessel_id, voyage, pol, pod, pol_eta, pol_etd, pod_eta, terminal, gate_open, gate_close, si_cutoff, vgm_cutoff, cy_cutoff, berthing_at, sailing_at, pending_by'

/** The voyage's date-and-time columns, in the order the screens show them. */
export const KL_VOYAGE_TIMES = [
  ['vgm_cutoff', 'VGM cut-off', 'plannedVgmCutoff'],
  ['si_cutoff', 'SI cut-off', 'plannedSiCutoff'],
  ['gate_open', 'Gate open', 'plannedGateOpen'],
  ['gate_close', 'Gate close', 'plannedGateClose'],
  ['cy_cutoff', 'CY cut-off', 'plannedCyCutoff'],
  ['berthing_at', 'Berthing', 'berthingAt'],
  ['sailing_at', 'Sailing', 'sailingAt'],
] as const
export type KlTimeCol = (typeof KL_VOYAGE_TIMES)[number][0]

const pad = (n: number) => String(n).padStart(2, '0')

/** A stored time (timestamptz from the database) as India wall-clock text for a datetime-local box. */
export function istWall(v: string | null | undefined): string {
  if (!v) return ''
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v)) return v.length === 10 ? `${v}T00:00` : v
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  const ist = new Date(d.getTime() + 330 * 60000)
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`
}
/** India wall-clock text to a value the database reads as India time. */
export function istToDb(wall: string): string | null {
  if (!wall) return null
  const w = wall.length === 10 ? `${wall}T00:00` : wall.slice(0, 16)
  return `${w}:00+05:30`
}
/** "26 Dec, 14:00" (or "26 Dec" at midnight) from wall-clock text or a stored time. */
export function istShort(v: string | null | undefined): string {
  const w = istWall(v)
  if (!w) return ''
  const [d, t] = w.split('T')
  const dt = new Date(`${d}T00:00:00Z`)
  const day = dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
  return t && t !== '00:00' ? `${day}, ${t}` : day
}
const d10 = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null)

/** The leg's values from a voyage (blanks on the voyage keep the leg's own values). */
export function legFromVoyage(v: KlVoyage, vesselName: string): Partial<VesselLeg> {
  const out: Partial<VesselLeg> = { voyageId: v.id, vesselId: v.vessel_id, vesselName, voyageNo: v.voyage ?? '' }
  if (v.pol_eta) out.etaOrigin = d10(v.pol_eta)
  if (v.pol_etd) out.etdOrigin = d10(v.pol_etd)
  if (v.pod_eta) out.etaDestination = d10(v.pod_eta)
  if (v.terminal) out.terminal = v.terminal
  for (const [col, , key] of KL_VOYAGE_TIMES) {
    const w = istWall(v[col])
    if (w) (out as Record<string, string>)[key] = w.endsWith('T00:00') ? w.slice(0, 10) : w
  }
  return out
}

/** A vessel's voyages, newest sailing first. */
export function useKlVoyages(vesselId: string | null | undefined) {
  const [rows, setRows] = useState<KlVoyage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!vesselId || !/^[0-9a-f-]{36}$/i.test(vesselId)) { setRows([]); setLoaded(true); return }
    let live = true
    setLoaded(false)
    void supabase.from('vessel_voyages').select(KL_VOYAGE_COLS).eq('vessel_id', vesselId)
      .order('pol_etd', { ascending: false, nullsFirst: false }).limit(200)
      .then(({ data }) => { if (live) { setRows((data as KlVoyage[] | null) ?? []); setLoaded(true) } })
    return () => { live = false }
  }, [vesselId, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { rows, loaded, reload }
}

/** "V1 · Nhava Sheva to Jebel Ali · ETD 28 Dec" */
export function klVoyageLabel(v: KlVoyage): string {
  const route = v.pol || v.pod ? `${v.pol || '?'} to ${v.pod || '?'}` : ''
  const etd = v.pol_etd ? `ETD ${istShort(v.pol_etd)}` : ''
  return [v.voyage || 'Voyage', route, etd].filter(Boolean).join(' · ') + (v.pending_by ? ' (waiting for approval)' : '')
}
