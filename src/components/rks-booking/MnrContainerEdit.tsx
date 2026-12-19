import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { canSetContainerDates } from '../../lib/rbac'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import { cleanContainerNo, containerNoFormatProblem } from '../../lib/entryRules'
import { clearContainerNo, shownNo } from '../../lib/containerSlots'
import { leftText, leftTone, type MnrBooking, type MnrBox, type Tone } from '../../lib/rksMnr'
import { samePlace } from '../../lib/rksPendency'
import { useCompanyKind } from '../../lib/company'
import { DateInput } from '../ui/DateInput'
import { bkDate } from './ui'

/**
 * MNR page (16 Dec, Siddharth: "i want it to be edited in mnr and sync in lifecycle"): the container dates and numbers of one booking,
 * editable right on MNR. Nothing is copied: dates save through set_ff_container_dates, the same call the booking's Container info tab
 * and the Lifecycle container steps use, so the step ticks and the free-days clock move the same way. Numbers save to ff_containers
 * like the Containers card does (the server still checks the format, duplicates and the Container info tab tick).
 * MNR names -> the stored column: Port in = discharged_on, Empty return = empty_dropoff_on (imports), Loaded = sailed_on (exports).
 */
interface Col { key: keyof MnrBox; field: string; label: string }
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
const TONE: Record<Tone, string> = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', grey: 'text-muted' }
const val = (x: MnrBox, c: Col) => (x[c.key] as string | null) ?? null

/** 18 Dec: each container's own info under its number on the MNR booking page (seal, packages, weight, depot, transporter, EIR). No amounts. */
function infoLine(x: MnrBox, imp: boolean): string {
  const kg = x.gross_weight_kg === null || x.gross_weight_kg === undefined || x.gross_weight_kg === '' ? null : Number(x.gross_weight_kg)
  return [
    x.seal_no ? `Seal ${x.seal_no}` : '', x.custom_seal_no ? `Custom seal ${x.custom_seal_no}` : '',
    x.packages ? `${x.packages} pkgs` : '', kg !== null && Number.isFinite(kg) ? `${kg.toLocaleString('en-IN')} kg` : '',
    x.return_depot ? `${imp ? 'Return depot' : 'Depot'} ${x.return_depot}` : '', x.transporter ? `Transporter ${x.transporter}` : '',
    imp && x.empty_return_on ? (x.has_eir ? 'EIR in' : 'EIR missing') : '',
  ].filter(Boolean).join(' · ')
}

export function MnrContainerEdit({ b, onSaved, info = false }: { b: MnrBooking; onSaved: () => Promise<void>; info?: boolean }) {
  const user = useCurrentUser()
  const canEdit = canSetContainerDates(user?.role)
  const imp = b.type === 'Import'
  const h = b.head
  const isRks = useCompanyKind() === 'rks' // Kinetic's screens stay as they were
  const onward = isRks && imp && b.boxes.length > 0 && 'fpod_in_on' in b.boxes[0] && !samePlace(h.pod, h.fpod, h.pod_port_id, h.fpod_port_id)
  const cols = imp ? (onward ? importColsFor((h.fpod ?? '').trim()) : IMPORT) : EXPORT
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [nos, setNos] = useState<Record<string, string>>({})

  const saveDates = async (c: Col, changes: { id: string; d: string | null; old: string | null }[]) => {
    if (!changes.length) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('set_ff_container_dates', { p_ff: b.ff_id, p_field: c.field, p_rows: changes })
    setMsg(error ? error.message : changes.length > 1 ? `${c.label} set on ${changes.length} containers.` : '')
    await onSaved()
    bumpLifecycle(b.ff_id)
    setBusy(false)
  }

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
    const err = typed ? (await supabase.from('ff_containers').update({ container_no: typed }).eq('id', id)).error?.message ?? null : await clearContainerNo(id)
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

  return (
    <div data-testid="mnr-edit">
      <table className="bk-table w-full">
        <thead><tr><th>Container</th>{cols.map((c) => <th key={c.field}>{c.label}<span className="bk-caption block font-normal normal-case">{b.boxes.filter((x) => val(x, c)).length} of {b.boxes.length}</span></th>)}{imp && <th>Left</th>}</tr></thead>
        <tbody>
          {canEdit && b.boxes.length > 1 && (
            <tr className="bg-surface-2/60">
              <td className="whitespace-nowrap text-[12px] font-semibold">Apply to all</td>
              {cols.map((c) => {
                const same = b.boxes.every((x) => val(x, c) && val(x, c) === val(b.boxes[0], c)) ? (val(b.boxes[0], c) ?? '') : ''
                return <td key={c.field} className="py-1.5"><DateInput aria-label={`${c.label} for every container`} value={same} className="w-32" disabled={busy}
                  onChange={(v) => { if (v) void saveDates(c, b.boxes.filter((x) => val(x, c) !== v).map((x) => ({ id: x.container_id as string, d: v, old: val(x, c) }))) }} /></td>
              })}
              {imp && <td />}
            </tr>
          )}
          {b.boxes.map((x) => {
            const id = x.container_id as string
            const shown = shownNo(x.container_no)
            return (
              <tr key={id}>
                <td className="whitespace-nowrap py-1.5">
                  {canEdit ? (
                    <span className="flex items-center gap-1.5">
                      <input aria-label={`Container number, ${shown ?? 'no number yet'}`} className="bk-input bk-mono !w-36 uppercase" maxLength={11} disabled={busy}
                        placeholder="No number yet" value={nos[id] ?? shown ?? ''}
                        onChange={(e) => setNos({ ...nos, [id]: cleanContainerNo(e.target.value) })}
                        onKeyDown={(e) => { if (e.key === 'Enter') void saveNo(x); if (e.key === 'Escape') setNos(({ [id]: _, ...rest }) => rest) }}
                        onBlur={() => { if (nos[id] !== undefined) void saveNo(x) }} />
                      <span className="bk-caption">{x.size_type}</span>
                    </span>
                  ) : <span className="bk-mono">{shown ?? 'No number yet'} <span className="bk-caption">{x.size_type}</span></span>}
                  {x.damage ? <span className="ml-2 text-[11px] font-semibold text-red-700">Damage</span> : null}
                  {info && infoLine(x, imp) && <div className={`bk-caption mt-0.5 max-w-[22rem] whitespace-normal ${imp && x.empty_return_on && !x.has_eir ? 'text-amber-700' : ''}`}>{infoLine(x, imp)}</div>}
                </td>
                {cols.map((c) => (
                  <td key={c.field} className="py-1.5">
                    {canEdit
                      ? <DateInput aria-label={`${c.label}, ${shown ?? 'container'}`} value={val(x, c) ?? ''} className="w-32" disabled={busy}
                          onChange={(v) => void saveDates(c, [{ id, d: v || null, old: val(x, c) }])} />
                      : <span className="bk-mono">{bkDate(val(x, c), true) || '–'}</span>}
                  </td>
                ))}
                {imp && <td className={TONE[leftTone(x)]}>{x.empty_return_on ? '' : leftText(x)}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
      {warnings.map((w) => <p key={w} className="bk-note bk-note-warn mt-2">Check: {w} It does not stop the save.</p>)}
      {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
      <p className="bk-caption mt-1">{canEdit ? 'Dates and numbers saved here are the booking\'s own: the Container info tab and the Lifecycle steps show the same. A future date is a plan; the step ticks once every container date has come.' : 'Company staff change container dates.'}</p>
    </div>
  )
}
