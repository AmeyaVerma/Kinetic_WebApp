import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, SkipForward, X } from 'lucide-react'
import { MarkMilestoneButton } from '../ui/MarkMilestoneButton'
import { supabase } from '../../lib/supabaseClient'
import { loadContainers } from '../../lib/ffDocs'
import { fmtDate } from '../../lib/dates'
import { CONTAINER_ACTIVITY_DEFS } from '../../mocks/seed'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import type { FfShipment } from '../../lib/types'

/**
 * Container activities of an RKS booking, one date per container per step (table ff_container_activity_marks).
 * A step is done for the booking only when every listed container has a date or a skip; until then it reads "3/5", and once done it shows the
 * latest date. "Mark for all" puts one date on every container that has none yet. A booking with one container (or none listed yet) keeps the
 * single Mark button. Un-marking and skipping work per container. The database audits every change (container, step, date, who).
 * CFS in and CFS out show only when the cargo goes through a CFS (LCL, or CFS Nomination marked) and can be skipped.
 */
interface Mark { container_no: string; step_key: string; done_on: string | null; skipped: boolean; marked_by_name: string | null }
const SKIPPABLE = new Set(['cfs_in', 'cfs_out'])
const CFS_ONLY = new Set(['cfs_in', 'cfs_out']) // shown only when the cargo goes through a CFS
const WHOLE = '' // used while no container is listed yet

export function FfContainerActivities({ shipment }: { shipment: FfShipment }) {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const role = String(viewAsRole ?? user?.role)
  const canWrite = ['admin', 'ops', 'sales', 'documentation'].includes(role)
  const isAdmin = role === 'admin'
  const [containers, setContainers] = useState<string[]>([])
  const [marks, setMarks] = useState<Mark[]>([])
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    if (!shipment.dbId) return
    const [rows, m] = await Promise.all([
      loadContainers(shipment.dbId),
      supabase.from('ff_container_activity_marks').select('container_no, step_key, done_on, skipped, marked_by_name').eq('ff_shipment_id', shipment.dbId),
    ])
    setContainers(rows.map((r) => r.container_no.trim()).filter(Boolean))
    setMarks((m.data as Mark[] | null) ?? [])
    setLoaded(true)
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])

  // the rows a step is judged on: each listed container, or the whole booking while none is listed
  const nos = useMemo(() => (containers.length > 0 ? containers : [WHOLE]), [containers])
  const markOf = (key: string, no: string) => marks.find((m) => m.step_key === key && m.container_no === no)

  const write = async (key: string, targets: string[], fields: { done_on: string | null; skipped: boolean }) => {
    if (!shipment.dbId || targets.length === 0) return
    setMsg('')
    const { error } = await supabase.from('ff_container_activity_marks').upsert(
      targets.map((no) => ({ ff_shipment_id: shipment.dbId, container_no: no, step_key: key, ...fields, marked_by_name: user?.name ?? null, marked_at: new Date().toISOString() })),
      { onConflict: 'ff_shipment_id,container_no,step_key' },
    )
    if (error) setMsg(error.message.includes('row-level security') ? 'Your role may not change container activities.' : error.message)
    await load()
  }
  const clear = async (key: string, no: string) => {
    if (!shipment.dbId) return
    setMsg('')
    const { error } = await supabase.from('ff_container_activity_marks').delete().eq('ff_shipment_id', shipment.dbId).eq('container_no', no).eq('step_key', key)
    if (error) setMsg(error.message)
    await load()
  }

  const sections = [
    { key: 'origin' as const, label: 'Origin activities' },
    { key: 'destination' as const, label: 'Destination activities' },
  ]
  const many = nos.length > 1
  // CFS in and CFS out apply when the booking is LCL, or a CFS has been nominated (any container marked on that step); a mark already made keeps them visible
  const viaCfs = shipment.mode === 'Sea LCL' || marks.some((m) => m.step_key === 'cfs_nomination' || CFS_ONLY.has(m.step_key))
  const labelOf = (no: string) => (no === WHOLE ? 'Whole booking' : no)

  return (
    <div className="space-y-4">
      {!shipment.dbId && <p className="text-xs text-muted">Save the booking first.</p>}
      {msg && <p role="alert" className="rounded-btn bg-accent-coral/10 px-3 py-2 text-xs text-accent-coral">{msg}</p>}
      {loaded && containers.length === 0 && <p className="text-xs text-muted">No containers are listed yet (Containers, in Shipment details). Dates are kept for the whole booking until they are.</p>}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {sections.map((sec) => (
          <div key={sec.key}>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{sec.label}</p>
            <div className="space-y-1.5">
              {CONTAINER_ACTIVITY_DEFS.filter((d) => d.section === sec.key && (viaCfs || !CFS_ONLY.has(d.key))).map((d) => {
                const rows = nos.map((no) => markOf(d.key, no))
                const marked = rows.filter(Boolean) as Mark[]
                const allDone = marked.length === nos.length
                const dates = marked.map((m) => m.done_on).filter((x): x is string => !!x).sort()
                const latest = dates.at(-1) ?? null
                const allSkipped = allDone && dates.length === 0
                const isOpen = openKey === d.key
                const skippable = SKIPPABLE.has(d.key)
                const missing = nos.filter((no) => !markOf(d.key, no))
                return (
                  <div key={d.key}>
                    <div
                      role={many ? 'button' : undefined}
                      tabIndex={many ? 0 : undefined}
                      onClick={many ? () => setOpenKey(isOpen ? null : d.key) : undefined}
                      onKeyDown={many ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenKey(isOpen ? null : d.key) } } : undefined}
                      className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-btn border px-4 py-2.5 ${allDone ? 'border-primary/30 bg-primary/5' : 'border-line bg-surface'} ${many ? 'cursor-pointer' : ''}`}
                    >
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${allDone ? 'bg-primary text-white' : 'border border-line text-transparent'}`}><Check size={12} /></span>
                      <span className={`min-w-0 flex-1 text-[13px] ${allDone ? 'font-medium text-heading' : 'text-body'}`}>{d.label}</span>
                      {many && !allDone && <span className="font-mono text-[11px] text-muted">{marked.length}/{nos.length}</span>}
                      {allDone && <span className="font-mono text-[11px] text-muted">{allSkipped ? 'Skipped' : fmtDate(latest)}</span>}
                      {many ? (
                        isOpen ? <ChevronDown size={15} className="text-muted" /> : <ChevronRight size={15} className="text-muted" />
                      ) : (
                        canWrite && (
                          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            {!allDone && <MarkMilestoneButton onConfirm={(date) => void write(d.key, nos, { done_on: date, skipped: false })} />}
                            {!allDone && skippable && (
                              <button type="button" onClick={() => void write(d.key, nos, { done_on: null, skipped: true })} className="flex items-center gap-1 rounded-btn px-2 py-1 text-[11px] text-muted hover:bg-surface-2" title="This step does not apply to this booking"><SkipForward size={12} /> Skip</button>
                            )}
                            {allDone && !allSkipped && isAdmin && <MarkMilestoneButton initialDate={latest ?? undefined} onConfirm={(date) => void write(d.key, nos, { done_on: date, skipped: false })} />}
                            {allDone && <button type="button" onClick={() => void clear(d.key, nos[0])} title="Un-mark" aria-label={`Un-mark ${d.label}`} className="flex h-6 w-6 items-center justify-center rounded-btn text-muted hover:bg-surface-2"><X size={13} /></button>}
                          </div>
                        )
                      )}
                    </div>

                    {many && isOpen && (
                      <div className="ml-4 mt-1.5 space-y-1 rounded-btn border border-line bg-surface-2/40 p-2">
                        {canWrite && missing.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-btn bg-surface px-2.5 py-1.5 text-[12px]">
                            <span className="font-medium text-heading">Mark for all ({missing.length} left)</span>
                            <div className="flex items-center gap-1.5">
                              <MarkMilestoneButton onConfirm={(date) => void write(d.key, missing, { done_on: date, skipped: false })} />
                              {skippable && <button type="button" onClick={() => void write(d.key, missing, { done_on: null, skipped: true })} className="flex items-center gap-1 rounded-btn px-2 py-1 text-[11px] text-muted hover:bg-surface-2"><SkipForward size={12} /> Skip all</button>}
                            </div>
                          </div>
                        )}
                        {nos.map((no) => {
                          const m = markOf(d.key, no)
                          return (
                            <div key={no} className="flex flex-wrap items-center justify-between gap-2 rounded-btn px-2.5 py-1.5 text-[12px]">
                              <span className="font-mono text-body">{labelOf(no)}</span>
                              {m ? (
                                <div className="flex items-center gap-1.5">
                                  <Check size={12} className="text-primary" />
                                  <span className="font-mono text-[11px] text-muted" title={m.marked_by_name ? `Marked by ${m.marked_by_name}` : undefined}>{m.skipped ? 'Skipped' : fmtDate(m.done_on)}</span>
                                  {canWrite && !m.skipped && isAdmin && <MarkMilestoneButton initialDate={m.done_on ?? undefined} onConfirm={(date) => void write(d.key, [no], { done_on: date, skipped: false })} />}
                                  {canWrite && <button type="button" onClick={() => void clear(d.key, no)} title="Un-mark" aria-label={`Un-mark ${labelOf(no)}`} className="flex h-6 w-6 items-center justify-center rounded-btn text-muted hover:bg-surface-2"><X size={13} /></button>}
                                </div>
                              ) : canWrite ? (
                                <div className="flex items-center gap-1.5">
                                  <MarkMilestoneButton onConfirm={(date) => void write(d.key, [no], { done_on: date, skipped: false })} />
                                  {skippable && <button type="button" onClick={() => void write(d.key, [no], { done_on: null, skipped: true })} className="flex items-center gap-1 rounded-btn px-2 py-1 text-[11px] text-muted hover:bg-surface-2"><SkipForward size={12} /> Skip</button>}
                                </div>
                              ) : <span className="text-[11px] text-muted">Not yet</span>}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
