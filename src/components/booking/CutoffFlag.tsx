import { useEffect, useState } from 'react'
import { Flag } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { missedCutoffs } from '../../lib/cutoffs'
import { fmtDateTime } from '../../lib/dates'
import type { Booking, MilestoneEntry } from '../../lib/types'

/** K9: a red flag at the top of the booking when a cut-off has passed and its step is not done. */
export function CutoffFlag({ booking, entries }: { booking: Booking; entries: MilestoneEntry[] }) {
  const [vgmAll, setVgmAll] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      // bug 18: keyed on the booking's row id (dbId), not its booking number
      if (!booking.dbId) { setVgmAll(false); return }
      const { data } = await supabase.from('booking_vgm').select('container_no').eq('booking_id', booking.dbId)
      if (!live) return
      const have = new Set((data ?? []).map((r) => String((r as { container_no: string }).container_no).replace(/\s/g, '').toUpperCase()))
      const nos = (booking.containerDetails ?? []).map((c) => (c.containerNo ?? '').replace(/\s/g, '').toUpperCase()).filter(Boolean)
      setVgmAll(nos.length > 0 && nos.every((n) => have.has(n)))
    })()
    return () => { live = false }
  }, [booking.dbId, booking.containerDetails])
  const missed = missedCutoffs(booking, entries, vgmAll)
  if (missed.length === 0) return null
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-card border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
      <Flag size={14} />
      Cut-off missed:
      {missed.map((m) => <span key={m.label} className="rounded-badge bg-white px-2 py-0.5 font-medium">{m.label} ({fmtDateTime(m.at)})</span>)}
    </div>
  )
}
