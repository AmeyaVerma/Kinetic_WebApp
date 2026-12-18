import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

export interface TranshipRow {
  id: string; seq: number; vessel_name: string; voyage: string | null; port_name: string | null
  eta: string | null; etd: string | null; pod_eta?: string | null; fpod_eta?: string | null
}
const BASE_COLS = 'id, seq, vessel_name, voyage, port_name, eta, etd'

export interface TranshipData {
  rows: TranshipRow[] | null
  /** table ff_tranship_vessels (0733) is not there yet */
  missing: boolean
  /** pod_eta / fpod_eta (0920) are there */
  hasEtas: boolean
  reload: () => Promise<void>
}

/**
 * Loads a booking's transhipment vessels once, for the vessel list in Routing (vessels in voyage order, 15 Dec: shown once only).
 * Before 0920 is applied the two new ETA columns are missing: fall back to the old columns once and remember it (no retry loop).
 * Before 0733 is applied the table is missing: the list shows nothing.
 */
export function useTranshipVessels(dbId: string | undefined | null): TranshipData {
  const [rows, setRows] = useState<TranshipRow[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [hasEtas, setHasEtas] = useState(true)

  const reload = useCallback(async () => {
    if (!dbId) return
    if (hasEtas) {
      const { data, error } = await supabase.from('ff_tranship_vessels').select(`${BASE_COLS}, pod_eta, fpod_eta`).eq('ff_shipment_id', dbId).order('seq')
      if (!error) { setRows((data as TranshipRow[]) ?? []); return }
    }
    const { data, error } = await supabase.from('ff_tranship_vessels').select(BASE_COLS).eq('ff_shipment_id', dbId).order('seq')
    if (error) { setMissing(true); setRows([]); return }
    setHasEtas(false)
    setRows((data as TranshipRow[]) ?? [])
  }, [dbId, hasEtas])

  // load once per booking; a fallback to the old columns changes `reload` but must not load again
  useEffect(() => { void reload() }, [dbId]) // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => ({ rows, missing, hasEtas, reload }), [rows, missing, hasEtas, reload])
}
