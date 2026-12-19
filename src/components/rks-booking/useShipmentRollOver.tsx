import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { bumpLifecycle, useLifecycleVersion } from '../../lib/lifecycleProgress'
import { useDataStore } from '../../store/useDataStore'
import { loadRollovers, type Rollover } from '../../lib/rollovers'
import type { TranshipData } from './useTranshipVessels'
import { useIsAdmin } from './ui'
import { RollMarkers, RollOverForm } from './RollOver'

/** Whether "On board / sailed" is ticked (then a roll-over can only be at a transhipment port). Re-read after any lifecycle save. */
function useSailed(ffId: string | undefined): boolean {
  const version = useLifecycleVersion(ffId)
  const [sailed, setSailed] = useState(false)
  useEffect(() => {
    if (!ffId) { setSailed(false); return }
    let live = true
    void Promise.all([
      supabase.rpc('ff_steps_for', { p_ff: ffId }),
      supabase.from('ff_lifecycle_ticks').select('step_id, skipped').eq('ff_shipment_id', ffId).is('unticked_at', null),
    ]).then(([st, tk]) => {
      if (!live) return
      const ids = new Set(((st.data as { id: string; code?: string | null }[] | null) ?? []).filter((x) => x.code === 'imp_on_board' || x.code === 'exp_sailed').map((x) => x.id))
      setSailed(((tk.data as { step_id: string; skipped: boolean | null }[] | null) ?? []).some((t) => ids.has(t.step_id) && !t.skipped))
    })
    return () => { live = false }
  }, [ffId, version])
  return sailed
}

/**
 * 1997 (Ameya 19 Dec): Roll over in Shipment details, beside Add transhipment vessel. The same form and the same saved list as the
 * lifecycle's "On board / sailed" step. Gives the button (for the row with Add transhipment vessel) and the form and roll-over lines
 * (under the vessel list). RKS only, like the lifecycle's; not while the booking's header Edit is open (its Save would put the old
 * vessel back).
 */
export function useShipmentRollOver(f: FfShipment, legs: TranshipData, editing: boolean): { button: ReactNode; panel: ReactNode } {
  const access = useAccess()
  const admin = useIsAdmin()
  const rksCo = useCompanyKind() !== 'kinetic'
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const version = useLifecycleVersion(f.dbId)
  const sailed = useSailed(f.dbId)
  const [rolls, setRolls] = useState<Rollover[]>([])
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const canRoll = rksCo && !!f.dbId && (admin || access.can('rb.shipment.use')) && !f.lcClosed && f.workflowStatus !== 'Cancelled'

  const load = useCallback(async () => { setRolls(f.dbId ? await loadRollovers(f.dbId) : []) }, [f.dbId])
  useEffect(() => { void load() }, [load, version])

  const button = canRoll && !open ? (
    <button type="button" className="bk-link text-[12px]" data-testid="shipment-rollover-open" disabled={editing}
      title={editing ? 'Save or cancel the booking edit first' : sailed ? 'Record a roll-over at a transhipment port' : 'Record a roll-over at POL or at a transhipment port'}
      onClick={() => { setMsg(null); setOpen(true) }}>
      <RotateCcw size={12} aria-hidden="true" className="inline align-[-2px]" /> Roll over
    </button>
  ) : null

  const panel = (rolls.length > 0 || open || msg) ? (
    <div data-testid="shipment-rollover">
      {rolls.length > 0 && <><p className="bk-label mt-3">Roll-overs</p><RollMarkers rows={rolls} /></>}
      {open && (
        <RollOverForm shipment={f} sailed={sailed} legs={legs.rows ?? []} onCancel={() => setOpen(false)}
          onSaved={(text) => {
            setOpen(false); setMsg(text)
            void legs.reload(); void load(); bumpLifecycle(f.dbId ?? ''); void fetchFfShipments()
          }} />
      )}
      {msg && <p className="bk-note bk-note-ok mt-3" role="status">{msg}</p>}
    </div>
  ) : null

  return { button, panel }
}
