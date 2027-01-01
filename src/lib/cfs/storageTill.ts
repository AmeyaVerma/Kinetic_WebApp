// "Storage paid till" per container (Siddharth, 1 Jan 2027). The database works it out from the invoices and payments each time (3926); nothing is typed or stored.
import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { addDays } from './core'

export interface StorageTill { container_id: string; /** last free day; null while the free days are not set */ free_till: string | null; billed_till: string | null; paid_till: string | null; /** the storage invoice that is not paid in full */ open_id: string | null; open_no: string | null; open_till: string | null }

/** one job order, or every job order that is not closed (jo = null); undefined = not asked yet */
export function useStorageTill(jo: string | null | undefined, again: unknown = 0) {
  const [r, setR] = useState<{ jo: string | null; map: Map<string, StorageTill> } | null>(null)
  useEffect(() => {
    if (jo === undefined) return
    let on = true
    // a failed read shows nothing, never a wrong date; the database checks a save by itself
    void supabase.rpc('cfs_storage_till', { p_jo: jo }).then(({ data, error }) => { if (on) setR({ jo, map: new Map(error ? [] : ((data as StorageTill[]) ?? []).map((x) => [x.container_id, x])) }) })
    return () => { on = false }
  }, [jo, again])
  const mine = r && r.jo === jo ? r : null
  return { map: mine?.map ?? new Map<string, StorageTill>(), ready: !!mine }
}

/** red once today is past it, amber on the last day */
export const tillTone = (till: string, today: string): 'red' | 'amber' | 'green' => (till < today ? 'red' : till === today ? 'amber' : 'green')
/** the dates of several containers as one line: earliest first, each once */
export const tillDates = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort()
/** where an extension starts: today, or the first day that is not billed yet if that is later */
export const extensionDate = (ts: StorageTill[], today: string) => { const next = tillDates(ts.map((t) => t.billed_till)).map((d) => addDays(d, 1))[0]; return next && next > today ? next : today }

/** The storage line was taken off the invoice: its days are not billed, so the container goes back to the last day before them (the end of an earlier invoice or of the free days). Otherwise nobody would ever charge them. */
export function unbilledTo(c: { gate_in: string | null; storage_from: string | null; storage_to: string | null; free_days?: number | null }): string | null {
  if (!c.gate_in || !c.storage_from || !c.storage_to) return c.storage_to
  const before = [addDays(c.storage_from, -1), addDays(c.gate_in, (c.free_days ?? 0) - 1)].sort().pop()!
  return before < c.storage_to ? before : c.storage_to
}
