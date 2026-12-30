import { Link } from 'react-router-dom'
import { containerCountNote, saidContainers } from '../../lib/bookingClash'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { blankStandIns } from '../../lib/containerSlots'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useContainerRights } from '../../lib/containerRights'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import type { FfShipment } from '../../lib/types'
import { DateInput, type Refused } from '../ui/DateInput'
import { FfContainersEditor } from '../ff/FfContainersEditor'
import { RksCroSection } from '../ff/RksBookingTabs'
import { BkCard, bkDate } from './ui'
import { ContainerPanel } from './ContainerPanel'
import { OneDocFlagFor } from './OneDocFlag'
import { samePlace } from '../../lib/rksPendency'
import { came } from '../../lib/rksMnr'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { CLOSED_DATES_NOTE, bookingLockedFor } from '../../lib/bookingLock'
import { useClosedDateGrant } from '../../lib/closedDateGrant'
import { checkCutoff, cutoffWarning } from '../../lib/rksCutoff'
import { todayIst } from './ui'
import { applyAll } from '../../lib/applyAll'
import { EMPTY_FIELD, playEmpties } from '../../lib/scenes'

type Row = { id: string; container_no: string | null; [k: string]: string | null }
interface Col { field: string; label: string }
/** Import dates (MNR panel, 16 Dec): Port in, Port out, CFS in, CFS out, Empty return. "Port in" is the existing discharged_on column
 *  (free days and the lifecycle step still read it); Picked up is no longer shown (its data stays). Export keeps its own. */
const IMPORT: Col[] = [
  { field: 'discharged_on', label: 'Port in' }, { field: 'port_out_on', label: 'Port out' },
  { field: 'cfs_in_on', label: 'CFS in' }, { field: 'cfs_out_on', label: 'CFS out' }, { field: 'empty_dropoff_on', label: 'Empty return' },
]
const EXPORT: Col[] = [
  { field: 'empty_pickup_on', label: 'Empty pickup' }, { field: 'stuffed_on', label: 'Stuffed' }, { field: 'gate_in_on', label: 'Gate-in' },
  { field: 'sailed_on', label: 'On board / sailed' }, { field: 'empty_return_on', label: 'Empty return' },
]

/**
 * 10 Container info (T3). Containers table (no., type, packages, line seal, custom seal, net and gross weight, VGM), then the
 * dates per container. Final decisions (15 Dec): an "Apply to all" row on top fills one date on every container, and each
 * container stays editable. DO valid upto moved to the Arrival card on the Shipment tab (DoValidNote below warns 2 days before).
 * The dates are the same ones the Lifecycle container steps use (set_ff_container_dates).
 */
export function ContainerInfoView({ shipment: f, noDo = false }: { shipment: FfShipment; /** import: the DO is neither received nor released on the Lifecycle */ noDo?: boolean }) {
  const isRks = useFfKind() === 'rks'
  // F176: once the vessel has sailed the dates are what people come here for, so they stand first
  const datesFirst = isRks && !!f.polEtd && f.polEtd.slice(0, 10) <= todayIst()
  return (
    <div className="space-y-4">
      {datesFirst && <ContainerDates shipment={f} noDo={noDo} />}
      <BkCard title="Containers">
        <div className="space-y-4">
          {isRks && <OneDocFlagFor ffId={f.dbId} />}
          {isRks && <ContainerCountNote shipment={f} />}
          {isRks && <NvoccBoxNote shipment={f} />}
          <FfContainersEditor shipment={f} hideDates />
          {f.bookingType === 'Export' && <RksCroSection />}
        </div>
      </BkCard>
      {!datesFirst && <ContainerDates shipment={f} noDo={noDo} />}
    </div>
  )
}

/** F145: the number of containers on the booking against the rows here. */
function ContainerCountNote({ shipment: f }: { shipment: FfShipment }) {
  const [n, setN] = useState<number | null>(null)
  useEffect(() => {
    if (!f.dbId) return
    let live = true
    const read = () => void Promise.resolve(supabase.from('ff_containers').select('id', { count: 'exact', head: true }).eq('ff_shipment_id', f.dbId)).then(({ count }) => { if (live) setN(count ?? null) }, () => undefined)
    read()
    const t = setInterval(read, 20_000) // rows are added and removed just below
    return () => { live = false; clearInterval(t) }
  }, [f.dbId, f.numberOfContainers])
  const note = n == null ? '' : containerCountNote(saidContainers(f.numberOfContainers), n)
  return note ? <p role="status" data-testid="container-count-note" className="rounded-btn border border-accent-orange px-3 py-2 text-[13px] text-heading">{note}</p> : null
}

/** Kinetic (SQL 4040): a container here that is also on an open NVOCC booking. Said, never blocked. Silent before the SQL is run. */
function NvoccBoxNote({ shipment: f }: { shipment: FfShipment }) {
  const kinetic = useCompanyKind() === 'kinetic'
  const [on, setOn] = useState<{ container_no: string; booking_ref: string }[]>([])
  useEffect(() => {
    if (!kinetic || !f.dbId) return
    let live = true
    const read = () => void Promise.resolve(supabase.rpc('nvocc_boxes_on', { p_ff: f.dbId })).then(({ data }) => { if (live && Array.isArray(data)) setOn(data as { container_no: string; booking_ref: string }[]) }, () => undefined)
    read()
    const t = setInterval(read, 20_000)
    return () => { live = false; clearInterval(t) }
  }, [kinetic, f.dbId])
  if (!on.length) return null
  return <p role="status" data-testid="nvocc-box-note" className="rounded-btn border border-accent-orange px-3 py-2 text-[13px] text-heading">{on.map((x, i) => <span key={x.container_no}>{i ? ', ' : ''}{x.container_no} is on the open NVOCC booking <Link to={`/nvocc/${x.booking_ref}`} className="text-link hover:underline">{x.booking_ref}</Link></span>)}. Check the container number.</p>
}

function ContainerDates({ shipment: f, noDo }: { shipment: FfShipment; noDo: boolean }) {
  const user = useCurrentUser()
  // 19 Dec: a closed booking (closed_at, no edit window) takes dates only from an Admin (guard_closed_booking); show it read-only with why
  const grant = useClosedDateGrant() // SQL 1991
  const locked = bookingLockedFor(f, String(user?.role) === 'admin') && !grant
  const canEdit = useContainerRights().dates && !f.lcClosed && !locked
  const [rows, setRows] = useState<Row[] | null>(null)
  // SQL 1612 (Ameya 19 Dec): a booking whose FPOD is not its POD (Nhava Sheva, then ICD TUMB) records "<FPOD> in" and "<FPOD> out"
  // in place of CFS in and out. Before 1612 is run the containers have no FPOD columns and the CFS columns stay.
  const isRks = useFfKind() === 'rks'
  const cards = useFeature('booking_small') // one card per container on a phone: RKS always, Kinetic by its switch (C13)
  const onward = isRks && f.bookingType === 'Import' && !!rows?.length && 'fpod_in_on' in rows[0] && !samePlace(f.destination, f.fpod, f.destinationPortId, f.fpodPortId)
  const fpodName = (f.fpod ?? '').trim()
  const cols = useMemo(() => (f.bookingType === 'Import'
    ? (onward ? [IMPORT[0], IMPORT[1], { field: 'fpod_in_on', label: `${fpodName} in` }, { field: 'fpod_out_on', label: `${fpodName} out` }, IMPORT[4]] : IMPORT)
    : f.bookingType === 'Export' ? EXPORT : []), [f.bookingType, onward, fpodName])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<string | null>(null) // MNR M2: the One container panel (the container's own id: its place in the list can change)
  const load = useCallback(async () => {
    if (!f.dbId) return
    const { data } = await supabase.from('ff_containers').select('*').eq('ff_shipment_id', f.dbId).order('created_at').order('id')
    setRows(blankStandIns((data as Row[]) ?? []))
  }, [f.dbId])
  // reload when the booking reloads (a container added or removed above refreshes the booking)
  // reload when the container figures on the booking change (not on every new copy of the booking object)
  const conKey = `${f.numberOfContainers ?? ''}|${(f.containerTypes ?? []).map((t) => `${t.t}:${t.n}`).join(',')}`
  useEffect(() => { void load() }, [load, conKey])

  const save = async (field: string, changes: { id: string; d: string | null; old: string | null }[], label: string): Promise<Refused | void> => {
    if (!f.dbId || !changes.length) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('set_ff_container_dates', { p_ff: f.dbId, p_field: field, p_rows: changes })
    setBusy(false)
    if (!error && field === EMPTY_FIELD) playEmpties((rows ?? []).map((r) => ({ id: r.id, back: r[field] ?? null })), changes, todayIst())
    setMsg(changes.length > 1 && !error ? `${label} set on ${changes.length} containers.` : '')
    await load()
    bumpLifecycle(f.dbId)
    if (error) return { refused: error.message }
  }
  const saveAll = (c: Col, v: string) => saveEvery(c, v, rows ?? [], save)

  const warnings: string[] = []
  const order = cols
  for (const r of rows ?? []) {
    const dated = order.filter((c) => r[c.field])
    for (let i = 1; i < dated.length; i++) {
      if ((r[dated[i].field] as string) < (r[dated[i - 1].field] as string)) warnings.push(`${r.container_no ?? 'A container'}: ${dated[i].label} (${bkDate(r[dated[i].field])}) is before ${dated[i - 1].label} (${bkDate(r[dated[i - 1].field])}).`)
    }
    // a blank date before a later one that is filled (MNR 16 Dec): a warning only, it never stops the save; CFS in/out are skipped because direct-delivery (DPD) boxes have none
    const lastIdx = order.reduce((m, c, i) => (r[c.field] ? i : m), -1)
    for (let i = 0; i < lastIdx; i++) if (!r[order[i].field] && !order[i].field.startsWith('cfs_')) warnings.push(`${order[i].label} is blank on ${r.container_no ?? 'a container'}. It does not stop the save.`)
  }

  // a day still to come is a plan (069): the container is not out yet
  const outNoDo = noDo ? (rows ?? []).filter((r) => came(r.cfs_out_on) || came(r.fpod_out_on) || came(r[EMPTY_FIELD])).length : 0

  // Ameya 20 Dec: an export whose containers are not all gated in by the gate-in cut-off shows a warning here (and on Overview)
  const cut = f.bookingType === 'Export' && f.plannedCyCutoff && rows ? checkCutoff(f.plannedCyCutoff, rows.map((r) => r.gate_in_on), todayIst()) : null
  const cutText = cut ? cutoffWarning(cut, (d) => bkDate(d)) : ''

  return (
    <BkCard title={`Container dates${f.bookingType ? ` (${f.bookingType})` : ''}`}>
      {cut && <p className="bk-caption mb-2">Gate-in cut-off: <span className="font-semibold">{bkDate(cut.day)}</span>{cut.state === 'done' ? ', every container is gated in' : ''}</p>}
      {outNoDo > 0 && <p role="status" className="bk-note bk-note-warn mb-3" data-testid="out-no-do">{outNoDo} container{outNoDo === 1 ? ' is' : 's are'} out, but this booking has no DO received and none released. If the dates are right, <Link to={{ search: '?tab=lifecycle' }} className="font-semibold underline">tick the DO on Lifecycle</Link>; if not, correct them here.</p>}
      {cutText && <p className={`bk-note ${cut?.state === 'passed' ? 'bk-note-danger' : 'bk-note-warn'} mb-3`} role="alert">{cutText}</p>}
      {!cols.length ? <p className="bk-muted text-[13px]">Set Import or Export on the booking to record container dates.</p>
        : rows === null ? <p className="bk-caption">Loading</p>
        : !rows.length ? <p className="bk-muted text-[13px]">Add the containers first, then their dates appear here.</p>
        : (
          <>
            {cards && <DateCards rows={rows} cols={cols} canEdit={canEdit} busy={busy} save={save} open={(i) => setPanel(rows[i].id)} />}
            <div className={`overflow-x-auto ${cards ? 'max-md:hidden' : ''}`}>
              <table className="bk-table min-w-[44rem] [&_.w-32]:!w-36">
                <thead>
                  <tr>
                    <th>Container</th>
                    {cols.map((c) => <th key={c.field}>{c.label}<span className="bk-caption block font-normal normal-case">{rows.filter((r) => r[c.field]).length} of {rows.length}</span></th>)}
                    <th>{isRks ? 'More' : 'EIR'}</th>
                  </tr>
                </thead>
                <tbody>
                  {canEdit && rows.length > 1 && (
                    <tr className="bg-surface-2/40">
                      <td className="whitespace-nowrap text-[12px] font-semibold">Apply to all</td>
                      {cols.map((c) => {
                        const all = rows.every((x) => x[c.field] && x[c.field] === rows[0][c.field]) ? (rows[0][c.field] ?? '') : ''
                        return (
                          <td key={c.field} className="py-1.5 align-top">
                            <DateInput aria-label={`${c.label} for every container`} value={all} className="w-32" disabled={busy}
                              onChange={(v) => saveAll(c, v)} />
                          </td>
                        )
                      })}
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="bk-mono whitespace-nowrap">{r.container_no || <span className="bk-muted">No number yet{r.size_type ? ` · ${r.size_type}` : ''}</span>}</td>
                      {cols.map((c) => (
                        <td key={c.field} className="py-1.5 align-top">
                          {canEdit
                            ? <DateInput aria-label={`${c.label}, ${r.container_no ?? 'container'}`} value={r[c.field] ?? ''} className="w-32" onChange={(v) => save(c.field, [{ id: r.id, d: v || null, old: r[c.field] ?? null }], c.label)} />
                            : <span className="bk-mono">{bkDate(r[c.field], true) || '-'}</span>}
                        </td>
                      ))}
                      <td className="whitespace-nowrap py-1.5 !align-middle">
                        <button className="text-[13px] font-medium text-brand underline" onClick={() => setPanel(r.id)}>{isRks ? 'Depot, photos' : r.eir_file ? 'EIR' : 'Add EIR'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="bk-caption mt-2">{canEdit ? <><span className={cards ? 'max-md:hidden' : ''}>A date in Apply to all</span>{cards && <span className="md:hidden">A date under Every container</span>} fills the containers that have none; it asks before it replaces a date. Each container can be changed on its own. A future date is a plan: the step ticks only once every container date has come.</> : locked ? CLOSED_DATES_NOTE : 'You can see the dates here. MNR or an Admin changes them.'}</p>
            {warnings.map((w) => <p key={w} className="bk-note bk-note-warn mt-2">Check: {w}</p>)}
          </>
        )}
      {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
      {panel !== null && rows && f.dbId && rows.some((r) => r.id === panel) && (
        <ContainerPanel ffId={f.dbId} rows={rows} cols={cols} openId={panel} canEdit={canEdit} onOpen={setPanel} onClose={() => setPanel(null)} onChanged={load} />
      )}
    </BkCard>
  )
}

/** One date on every container. The box on top then shows what is really saved: the date when all have it, else nothing. */
async function saveEvery(c: Col, v: string, rows: Row[], save: (field: string, changes: { id: string; d: string | null; old: string | null }[], label: string) => Promise<Refused | void>): Promise<Refused> {
  if (!v) return { refused: '' }
  return (await save(c.field, applyAll(rows.map((x) => ({ id: x.id, no: x.container_no ?? null, old: x[c.field] ?? null })), v, c.label, (t) => window.confirm(t)), c.label)) ?? { refused: '' }
}

/** F176: on a phone, one small card per container with its dates two in a row; "Every container" on top fills one date on all, as the first row of the table does. */
function DateCards({ rows, cols, canEdit, busy, save, open }: {
  rows: Row[]; cols: Col[]; canEdit: boolean; busy: boolean; open: (i: number) => void
  save: (field: string, changes: { id: string; d: string | null; old: string | null }[], label: string) => Promise<Refused | void>
}) {
  const saveAll = (c: Col, v: string) => saveEvery(c, v, rows, save)
  const allSame = (c: Col) => (rows.every((x) => x[c.field] && x[c.field] === rows[0][c.field]) ? rows[0][c.field] ?? '' : '')
  const grid = 'keep-grid grid grid-cols-2 gap-x-3 gap-y-2'
  return (
    <div className="space-y-3 md:hidden" data-testid="date-cards">
      {canEdit && rows.length > 1 && (
        <section className="rounded-card border border-line bg-surface-2/60 p-3" aria-label="Every container">
          <p className="mb-2 text-[13px] font-semibold" style={{ color: 'var(--bk-text)' }}>Every container ({rows.length})</p>
          <div className={grid}>
            {cols.map((c) => (
              <div key={c.field} className="min-w-0"><p className="bk-label mb-0.5">{c.label} · {rows.filter((r) => r[c.field]).length} of {rows.length}</p>
                <DateInput aria-label={`${c.label} for every container`} value={allSame(c)} disabled={busy}
                  onChange={(v) => saveAll(c, v)} /></div>
            ))}
          </div>
        </section>
      )}
      {rows.map((r, i) => (
        <section key={r.id} className="rounded-card border border-line p-3" aria-label={r.container_no ?? `Container ${i + 1}`}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="bk-mono text-[14px] font-semibold" style={{ color: 'var(--bk-text)' }}>{r.container_no || 'No number yet'}{r.size_type ? <span className="bk-muted ml-2 text-[13px] font-normal">{r.size_type}</span> : null}</p>
            <button type="button" className="bk-link min-h-10 text-[13px] font-semibold" onClick={() => open(i)}>Depot, photos</button>
          </div>
          <div className={grid}>
            {cols.map((c) => (
              <div key={c.field} className="min-w-0"><p className="bk-label mb-0.5">{c.label}</p>
                {canEdit ? <DateInput aria-label={`${c.label}, ${r.container_no ?? 'container'}`} value={r[c.field] ?? ''} onChange={(v) => save(c.field, [{ id: r.id, d: v || null, old: r[c.field] ?? null }], c.label)} />
                  : <p className="text-[13px]">{bkDate(r[c.field]) || <span className="bk-muted">Not yet</span>}</p>}</div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/**
 * Final decisions (15 Dec): "DO valid upto" sits on the Arrival card of the Shipment tab, with a warning on the page from 2 days
 * before the delivery order runs out (the bell already warns from 2 days before, SQL 0681).
 */
export function DoValidNote({ value }: { value?: string | null }) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const until = new Date(`${value.slice(0, 10)}T00:00:00`)
  const days = Math.round((until.getTime() - today.getTime()) / 86400000)
  if (days > 2) return null
  const text = days < 0 ? `The delivery order ran out on ${bkDate(value)}.` : days === 0 ? 'The delivery order runs out today.' : `The delivery order runs out in ${days} day${days === 1 ? '' : 's'}, on ${bkDate(value)}.`
  return <p className="bk-note bk-note-warn mt-2" role="alert">{text}</p>
}
