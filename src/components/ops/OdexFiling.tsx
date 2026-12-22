import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { isoDay, todayIso } from './format'
import { ODEX_DONE_CODES, odexChecked, odexToFile, type OdexDueRow, type OdexShip } from '../../lib/odexFiling'

/**
 * "Shipments to be filed on Odex" (Ameya, 21 Dec: now one line in Home's Needs you today and a number in the Bookings header, both
 * opening Bookings > To be filed on Odex). RKS sea imports from 11 days before the ETA at POD until "Filed on Odex" is ticked in Lifecycle; each row opens the
 * booking's Lifecycle tab. The rules are in lib/odexFiling.ts. Reads only ids, names, dates and step ticks, never an amount.
 */
export type OdexDue = { rows: OdexDueRow[]; noEta: number }

const s = (v: unknown): string => (v == null ? '' : String(v).trim())

async function loadOdexDue(): Promise<OdexDue | null> {
  const ships = await readAll((from, to) => supabase.from('ff_shipments')
    .select('id, ref, booking_type, mode, customer_name, vessel_name, voyage_no, destination, pod_eta, eta, on_hold, workflow_status, lc_closed, closed_at')
    .eq('is_test', false).is('deleted_at', null).is('parent_id', null).is('closed_at', null).eq('booking_type', 'Import')
    .order('created_at', { ascending: false }).order('id').range(from, to))
  if (ships.error) return null
  const all: OdexShip[] = ships.data.map((r) => ({
    id: s(r.id), ref: s(r.ref), type: s(r.booking_type), mode: s(r.mode), customer: s(r.customer_name), vessel: s(r.vessel_name), voyage: s(r.voyage_no),
    pod: s(r.destination), eta: isoDay((r.pod_eta ?? r.eta ?? null) as string | null),
    onHold: !!r.on_hold, cancelled: r.workflow_status === 'Cancelled', closed: !!r.lc_closed || !!r.closed_at,
  }))
  const today = todayIso()
  // only the bookings that would show (due by today, or no ETA) need their ticks read
  const first = odexToFile(all, new Set(), today)
  const due = new Set(first.rows.map((r) => r.id))
  const ask = all.filter((x) => due.has(x.id) || (!x.eta && odexChecked(x))).map((x) => x.id)
  const filed = new Set<string>()
  const steps = await supabase.from('lifecycle_steps').select('id').in('code', ODEX_DONE_CODES)
  if (steps.error) return null
  const stepIds = ((steps.data as { id: string }[] | null) ?? []).map((x) => x.id)
  for (let i = 0; stepIds.length && i < ask.length; i += 150) {
    // a ticked or skipped step counts, as on the freight card
    const tk = await supabase.from('ff_lifecycle_ticks').select('ff_shipment_id').in('step_id', stepIds).in('ff_shipment_id', ask.slice(i, i + 150)).is('unticked_at', null)
    if (tk.error) return null
    for (const t of (tk.data as { ff_shipment_id: string }[] | null) ?? []) filed.add(t.ff_shipment_id)
  }
  return odexToFile(all, filed, today)
}

/** undefined while loading, null when the read failed (the card then hides). */
export function useOdexFiling(enabled = true): OdexDue | null | undefined {
  const [data, setData] = useState<OdexDue | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setData(null); return }
    let live = true
    void loadOdexDue().then((d) => { if (live) setData(d) }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? data : null
}
