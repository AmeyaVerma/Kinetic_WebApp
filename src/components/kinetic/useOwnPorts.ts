import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { ownPortAt, type OwnPort } from '../../lib/klOwnPorts'
import { todayIst } from '../../pages/kinetic/klHomeData'

export async function loadOwnPorts(): Promise<{ rows: OwnPort[]; error: string | null }> {
  const { data, error } = await supabase.rpc('kl_own_port_list')
  return { rows: (data as OwnPort[] | null) ?? [], error: error?.message ?? null }
}
/** The ports where we are the agent ourselves (SQL 3545). Empty while loading, and for a company without such a list. */
export function useOwnPorts(on = true): OwnPort[] {
  const [rows, setRows] = useState<OwnPort[]>([])
  useEffect(() => {
    if (!on) return
    let live = true
    void loadOwnPorts().then((r) => { if (live) setRows(r.rows) })
    return () => { live = false }
  }, [on])
  return rows
}
/** For one booking: at which end are we the agent ourselves? Goes by the booking date, as the agent SOA does. */
export function useOwnEnds(b: { pol?: string | null; pod?: string | null; bookingDate?: string | null }): { pol: boolean; pod: boolean } {
  const list = useOwnPorts()
  const day = b.bookingDate?.slice(0, 10) || todayIst()
  return { pol: !!ownPortAt(list, b.pol, day), pod: !!ownPortAt(list, b.pod, day) }
}
