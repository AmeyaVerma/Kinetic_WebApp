import { useEffect, useState } from 'react'
import { CalendarClock, Flag } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { loadKlCutoffAlerts } from '../../pages/kinetic/klCutoffs'
import { useBoxesChanged } from './klBoxesChanged'
import { useLcVersionOf } from './klLcVersion'
import { whenText, type KlCutoffAlert } from '../../pages/kinetic/klCutoffRules'

/**
 * 21 Dec: the SI, VGM and gate cut-offs of one Kinetic NVOCC export booking that need someone: red once missed, amber within 3 days.
 * It replaces the old red flag here, which read RKS step keys and so could call the SI cut-off missed after the SI was ticked.
 * `version` reloads it after a save elsewhere on the page; a saved container date or step does too.
 */
export function KlCutoffStrip({ bookingId, version = 0 }: { bookingId: string | undefined; version?: string | number }) {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [alerts, setAlerts] = useState<KlCutoffAlert[]>([])
  const boxes = useBoxesChanged((x) => x.v), steps = useLcVersionOf(bookingId)
  useEffect(() => {
    if (!bookingId) { setAlerts([]); return }
    let live = true
    void loadKlCutoffAlerts(company ?? null, bookingId).then((r) => { if (live) setAlerts(r.alerts) }, () => undefined)
    return () => { live = false }
  }, [bookingId, company, version, boxes, steps])
  if (!alerts.length) return null
  const missed = alerts.filter((a) => a.stage === 'missed')
  const soon = alerts.filter((a) => a.stage !== 'missed')
  return (
    <div data-testid="kl-cutoff-strip" className="mt-2 space-y-1.5">
      {missed.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <Flag size={14} /> Cut-off missed:
          {missed.map((a) => <span key={a.key} className="rounded-badge bg-white/80 px-2 py-0.5 font-medium dark:bg-black/20">{a.label} {whenText(a).replace(/^missed /, '')} · {a.missing}</span>)}
        </div>
      )}
      {soon.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <CalendarClock size={14} /> Cut-off coming up:
          {soon.map((a) => <span key={a.key} className="rounded-badge bg-white/80 px-2 py-0.5 font-medium dark:bg-black/20">{a.label} {whenText(a)} · {a.missing}</span>)}
        </div>
      )}
    </div>
  )
}
