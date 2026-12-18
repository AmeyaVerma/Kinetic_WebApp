import { useEffect, useMemo, useState } from 'react'
import { plainStepName } from '../../lib/stepProgress'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { Skeleton } from '../ui/Skeleton'
import type { FfShipment } from '../../lib/types'

interface Tick { step_name: string; ticked_by_name: string | null; ticked_at: string; skipped: boolean; unticked_at: string | null; source?: string | null; source_file?: string | null }

/** Who did what and when on this booking, newest first: every lifecycle step ticked or skipped, plus the activity the app logged. */
export function BookingActivity({ shipment }: { shipment: FfShipment }) {
  const activities = useDataStore((s) => s.activities)
  const [ticks, setTicks] = useState<Tick[] | null>(null)
  // 11 Dec (C4): plain-word changes ("Chitra changed Voyage from empty to DD648R") from the audit log; ignored if the function is not there yet
  const [changes, setChanges] = useState<{ at: string; who: string; what: string }[]>([])
  useEffect(() => {
    if (!shipment.dbId) return
    let live = true
    void Promise.resolve(supabase.rpc('rks_booking_history', { p_ff: shipment.dbId })).then(({ data, error }) => { if (live && !error) setChanges((data as { at: string; who: string; what: string }[]) ?? []) })
    return () => { live = false }
  }, [shipment.dbId, shipment.lcDone])
  useEffect(() => {
    if (!shipment.dbId) { setTicks([]); return }
    let live = true
    void supabase.from('ff_lifecycle_ticks').select('step_name, ticked_by_name, ticked_at, skipped, unticked_at, source, source_file').eq('ff_shipment_id', shipment.dbId).order('ticked_at', { ascending: false }).limit(50)
      .then(({ data }) => { if (live) setTicks((data as Tick[] | null) ?? []) })
    return () => { live = false }
  }, [shipment.dbId, shipment.lcDone])
  const rows = useMemo(() => {
    const t = (ticks ?? []).map((x) => ({ at: x.ticked_at, who: x.ticked_by_name ?? '—', what: `${x.skipped ? 'Skipped' : 'Done'}: ${plainStepName(x.step_name)}${x.source === 'document' ? ` (ticked by document upload: ${x.source_file ?? ''})` : ''}${x.unticked_at ? ' (later unticked)' : ''}` }))
    const a = activities.filter((x) => x.bookingId === shipment.id).map((x) => ({ at: x.at, who: x.actor, what: x.action }))
    const c = changes.map((x) => ({ at: x.at, who: x.who, what: x.what.replace(/\d{4}-\d{2}-\d{2}T[\d:.+\-Z]+/g, (m) => fmtDate(m)) }))
    return [...t, ...a, ...c].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 12)
  }, [ticks, activities, changes, shipment.id])
  return (
    <div>
      {ticks === null ? <div className="space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>
        : rows.length === 0 ? <p className="text-sm text-mut">Nothing has happened on this booking yet.</p>
        : <ul className="space-y-2.5">{rows.map((r, i) => (
          <li key={i} className="flex gap-3 text-[13px]">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-acc" />
            <span className="min-w-0 flex-1"><span className="text-ink">{r.what.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '').replace(/\b([a-z]+)_([a-z_]+)\b/g, (_m, a, b) => `${a} ${b.replace(/_/g, ' ')}`)}</span><span className="block text-xs text-mut">{r.who} · {fmtDateTime(r.at)}</span></span>
          </li>))}</ul>}
    </div>
  )
}
