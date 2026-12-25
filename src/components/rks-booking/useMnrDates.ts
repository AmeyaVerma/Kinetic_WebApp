import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useContainerRights } from '../../lib/containerRights'
import { dateProblem, LAST_DAY, type DateCol } from '../../lib/containerDates'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import { EMPTY_FIELD, playEmpties } from '../../lib/scenes'
import { cleanContainerNo, containerNoFormatProblem } from '../../lib/entryRules'
import { clearContainerNo, saveContainer, shownNo } from '../../lib/containerSlots'
import type { MnrBooking, MnrBox } from '../../lib/rksMnr'
import { samePlace } from '../../lib/rksPendency'
import { useCompanyKind } from '../../lib/company'
import { bkDate, todayIst } from './ui'
import { closedLockedFor } from '../../lib/bookingLock'
import { useClosedDateGrant } from '../../lib/closedDateGrant'

/**
 * MNR page (16 Dec, Siddharth: "i want it to be edited in mnr and sync in lifecycle"): the container dates and numbers of one booking,
 * editable right on MNR. Nothing is copied: dates save through set_ff_container_dates, the same call the booking's Container info tab
 * and the Lifecycle container steps use, so the step ticks and the free-days clock move the same way. Numbers save to ff_containers
 * like the Containers card does (the server still checks the format, duplicates and the Container info tab tick).
 * MNR names -> the stored column: Port in = discharged_on, Empty return = empty_dropoff_on (imports), Loaded = sailed_on (exports).
 */
export type Col = DateCol
const IMPORT: Col[] = [
  { key: 'port_in_on', field: 'discharged_on', label: 'Port in' }, { key: 'port_out_on', field: 'port_out_on', label: 'Port out' },
  { key: 'cfs_in_on', field: 'cfs_in_on', label: 'CFS in' }, { key: 'cfs_out_on', field: 'cfs_out_on', label: 'CFS out' },
  { key: 'empty_return_on', field: 'empty_dropoff_on', label: 'Empty return' },
]
/** SQL 1612 (Ameya 19 Dec): when the booking's FPOD is not its POD (Nhava Sheva, then ICD TUMB), the dates are Port in, Port out,
 *  "<FPOD> in", "<FPOD> out", Empty return. Before 1612 is run the RPC has no FPOD columns and the CFS columns stay. */
const importColsFor = (fpod: string): Col[] => [
  { key: 'port_in_on', field: 'discharged_on', label: 'Port in' }, { key: 'port_out_on', field: 'port_out_on', label: 'Port out' },
  { key: 'fpod_in_on', field: 'fpod_in_on', label: `${fpod} in` }, { key: 'fpod_out_on', field: 'fpod_out_on', label: `${fpod} out` },
  { key: 'empty_return_on', field: 'empty_dropoff_on', label: 'Empty return' },
]
const EXPORT: Col[] = [
  { key: 'empty_pickup_on', field: 'empty_pickup_on', label: 'Empty picked up' }, { key: 'stuffed_on', field: 'stuffed_on', label: 'Stuffed' },
  { key: 'gate_in_on', field: 'gate_in_on', label: 'Gated in' }, { key: 'loaded_on', field: 'sailed_on', label: 'Loaded' },
]
export const val = (x: MnrBox, c: Col) => (x[c.key] as string | null) ?? null

/** The editing state and saves, shared by MnrContainerEdit (Kinetic) and the RKS layout (MnrContainerDates). Behaviour lives here only. */
export function useMnrDates(b: MnrBooking, onSaved: () => Promise<void>) {
  const user = useCurrentUser()
  // 19 Dec (Ameya: "unable to put dates prior to today"): the dates themselves have no past or future limit. What refused the saves was a
  // closed booking (closed_at set, no edit window), which the server lets only an Admin change (guard_closed_booking, 1016). MNR did not
  // know the booking was closed, so it showed editable boxes that reverted. Now a closed booking shows its dates read-only with the reason.
  const [closed, setClosed] = useState<{ closedAt: string | null; reopenUntil: string | null } | null>(null)
  useEffect(() => {
    let live = true
    void supabase.from('ff_shipments').select('closed_at, reopen_until').eq('id', b.ff_id).maybeSingle()
      .then(({ data }) => { if (live) setClosed({ closedAt: (data?.closed_at as string | null) ?? null, reopenUntil: (data?.reopen_until as string | null) ?? null }) })
    return () => { live = false }
  }, [b.ff_id])
  const grant = useClosedDateGrant() // SQL 1991: a time-limited grant lets a named login set dates on closed bookings
  const locked = !!closed && closedLockedFor(closed, String(user?.role) === 'admin') && !grant
  const rights = useContainerRights()
  const open = !!closed && !locked
  const canEdit = rights.dates && open, canEditNo = rights.edit && open
  const imp = b.type === 'Import'
  const h = b.head
  const isRks = useCompanyKind() === 'rks' // Kinetic's screens stay as they were
  const onward = isRks && imp && b.boxes.length > 0 && 'fpod_in_on' in b.boxes[0] && !samePlace(h.pod, h.fpod, h.pod_port_id, h.fpod_port_id)
  const cols = imp ? (onward ? importColsFor((h.fpod ?? '').trim()) : IMPORT) : EXPORT
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  // what the last save replaced, so one press puts it back (many containers are set at once now)
  const [last, setLast] = useState<{ c: Col; changes: { id: string; d: string | null; old: string | null }[] } | null>(null)
  const [nos, setNos] = useState<Record<string, string>>({})

  /** One date per container; RKS stops a date out of order or years away before it is sent. True when it was saved. */
  const saveDates = async (c: Col, changes: { id: string; d: string | null; old: string | null }[], undoing = false): Promise<boolean> => {
    if (!changes.length) { if (isRks) setMsg('Nothing to change: the date is there already.'); return false }
    const box = new Map(b.boxes.map((x) => [x.container_id as string, x]))
    setLast(null)
    if (isRks && !undoing) {
      const bad = changes.flatMap((h) => { const x = box.get(h.id), p = x && h.d ? dateProblem(x, cols, c, h.d, todayIst()) : null; return p ? [`${shownNo(x!.container_no) ?? 'A container'}: ${p}`] : [] })
      if (bad.length) { setMsg(`Not saved. ${bad.slice(0, 3).join('; ')}${bad.length > 3 ? `; and ${bad.length - 3} more` : ''}.`); return false }
    }
    const isLast = c.field === LAST_DAY.field
    if (isLast && changes.some((h) => !shownNo(box.get(h.id)?.container_no))) { setMsg('Not saved. Type the container number first, then its last day.'); return false }
    setBusy(true); setMsg('')
    // the list shows the last day that counts, which may come from the DO or the free days; undo puts back what the container itself had
    const own = isLast ? new Map(((await supabase.from('ff_containers').select('id, return_by').eq('ff_shipment_id', b.ff_id)).data ?? []).map((r) => [r.id as string, (r.return_by as string | null) ?? null])) : null
    const { error } = isLast ? await supabase.rpc('container_return_dates', { p_ff: b.ff_id, p_dates: changes.map((h) => ({ no: box.get(h.id)?.container_no, valid: h.d, ...(h.d ? {} : { clear: true }) })) })
      : await supabase.rpc('set_ff_container_dates', { p_ff: b.ff_id, p_field: c.field, p_rows: changes })
    if (!error && imp && !undoing && c.field === EMPTY_FIELD) playEmpties(b.boxes.map((x) => ({ id: x.container_id as string, back: val(x, c) })), changes, todayIst())
    if (!error && isRks && !undoing) setLast({ c, changes: changes.map((h) => ({ id: h.id, d: own ? own.get(h.id) ?? null : h.old, old: h.d })) })
    setMsg(error ? `Not saved. ${error.message}` : undoing ? `${c.label} put back on ${changes.length} container${changes.length === 1 ? '' : 's'}.` : isRks || changes.length > 1 ? `${c.label} saved on ${changes.length} container${changes.length === 1 ? '' : 's'}.` : '')
    await onSaved()
    bumpLifecycle(b.ff_id)
    setBusy(false)
    return !error
  }
  const undo = last && (() => saveDates(last.c, last.changes, true))

  const saveNo = async (x: MnrBox) => {
    const id = x.container_id as string
    const typed = cleanContainerNo(nos[id] ?? '')
    const before = shownNo(x.container_no)
    if ((typed || null) === before) { setNos(({ [id]: _, ...rest }) => rest); return }
    if (typed) {
      const p = containerNoFormatProblem(typed); if (p) { setMsg(p); return }
      if (b.boxes.some((o) => o.container_id !== id && o.container_no === typed)) { setMsg(`${typed} is already on ${b.ref}.`); return }
    }
    setBusy(true); setMsg('')
    // the server refuses a number already on another ongoing booking, and checks the Container info tab tick
    const err = typed ? await saveContainer(id, { container_no: typed }) : await clearContainerNo(id)
    if (err) setMsg(err)
    else setNos(({ [id]: _, ...rest }) => rest)
    await onSaved()
    bumpLifecycle(b.ff_id)
    setBusy(false)
  }

  // the same checks the booking shows: a date before an earlier one, and a blank date before a filled later one (warnings only)
  const warnings: string[] = []
  for (const x of b.boxes) {
    const name = shownNo(x.container_no) ?? 'a container'
    const dated = cols.filter((c) => val(x, c))
    for (let i = 1; i < dated.length; i++) if (val(x, dated[i])! < val(x, dated[i - 1])!) warnings.push(`${name}: ${dated[i].label} (${bkDate(val(x, dated[i]))}) is before ${dated[i - 1].label} (${bkDate(val(x, dated[i - 1]))}).`)
    const last = cols.reduce((m, c, i) => (val(x, c) ? i : m), -1)
    for (let i = 0; i < last; i++) if (!val(x, cols[i]) && !cols[i].field.startsWith('cfs_')) warnings.push(`${cols[i].label} is blank on ${name}.`)
  }
  return { canEdit, canEditNo, locked, imp, onward, cols, busy, msg, nos, setNos, saveDates, undo, saveNo, warnings }
}
