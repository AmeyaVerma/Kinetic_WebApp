import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Booking, ContainerLineItem } from '../../lib/types'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { displayContainerNo } from '../../lib/klDomain'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { Chip } from '../ui/Chip'
import { WeightCell } from '../ui/WeightCell'
import { MasterPicker } from '../masters/MasterPicker' // Siddharth, 21 Dec: RKS pickers with Add new
import { EditableSelectPill } from '../ui/EditableSelectPill'
import { EditableTextPill } from '../ui/EditableTextPill'
import { useBookingEdit, useFieldBinding } from '../booking/BookingEditContext'
import { PasteContainers } from '../booking/PasteContainers'
import { VgmPanel } from '../booking/VgmPanel'
import { ContainerNoCell } from '../booking/ContainerNoCell'
import { BkCard, bkDate } from '../rks-booking/ui'
import { klRpc, type KlBookingBox } from '../../pages/kinetic/klBookings'
import { KlContainersCroTab, boxState } from './KlContainersCroTab'
import { KlBoxWork, useKlBooking } from './KlBoxWork'
import { useKlLc } from './KlLifecycle'
import { boxSteps } from '../../lib/klBoxes'
import { useFeature } from '../../lib/features'
import { klBoxNos } from './klLifecycleSteps'
import { useKlBookingFacts } from './useKlBookingFacts'
import { isoContainerProblem, otherPort, sailedOffEtd } from './klBookingRules'
import { portShown } from '../../lib/portDisplay'
import { pasteIntoDetails, type PastedBox } from '../../lib/containerPaste'
import { packagesProblem, sealElsewhere, weightDoubts, weightProblem } from '../../lib/boxChecks'

const EMPTY: ContainerLineItem = {
  containerNo: '', containerType: '', emptyLaden: 'Laden', noOfPkgs: '', pkgUnit: '', grossWeight: '', netWeight: '', cargoWeight: '',
  sealNo: '', customSealNo: '', pickupDate: null, gateIn: null, sob: null,
}
const inCls = 'w-full min-w-[80px] rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'
/** Fleet states of an empty box that stands at a depot */
const FREE_STATE = new Set(['available', 'empty_returned', 'damaged', 'hold'])
const norm = (v: string | null | undefined) => (v ?? '').trim().toUpperCase()

interface Row { idx: number; no: string; d: ContainerLineItem; box?: KlBookingBox }

/**
 * Part 3 (18 Dec): Container info on a Kinetic NVOCC booking, laid out like RKS Container info. One Containers table (one row per box:
 * number, type, seal, custom seal, packages, net and gross weight, status), with the CRO and the allocate / attach buttons above it,
 * then the box dates, the same rows the Lifecycle container steps and MNR tracking read (container_activity_marks), with a bar that
 * sets one date on every box or on the boxes picked. It replaces the three cards (Box allocation, Boxes: numbers, seals and weights,
 * Box activity dates) and the 1440 px table. Allocated boxes and the typed container list are one list: a box allocated from the fleet
 * fills the first row with no number, and anything typed for it is saved on the booking's container list (container_details) as before.
 */
export function KlContainerInfo({ booking, allocated, onCount, locked }: { booking: Booking; allocated: string[]; onCount: (n: number) => void; locked: boolean }) {
  const { updateContainerInfoField, requestBookingFieldChange, updateContainerDetails, approvals, masters, containers, fetchContainers, fetchContainerTypes } = useDataStore()
  const me = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const actor = me?.name ?? 'Ops'
  const facts = useKlBookingFacts(booking, true)
  const admin = useIsAdminView()
  const { can } = useAccess()
  const { editing, canEdit, ready, editable, begin, valueOf, setField } = useBookingEdit()
  // "Attach containers" (?do=attach): editing starts with the paste list open. An allocation or a CRO opens its own form (KlContainersCroTab).
  const [params, setParams] = useSearchParams(), attach = params.get('do') === 'attach', [pasteOpen, setPasteOpen] = useState(0)
  useEffect(() => {
    if (!attach || !ready) return // opened from Home: the rights are read a moment after the page
    const next = new URLSearchParams(window.location.search); next.delete('do'); setParams(next, { replace: true })
    if (locked || !(editing || (canEdit && editable))) return
    if (!editing) begin()
    setPasteOpen((n) => n + 1)
  }, [attach, ready]) // eslint-disable-line react-hooks/exhaustive-deps
  // the same rule as the CRO and allocation buttons: box moves need Edit and a box right
  const mayWrite = admin || can('kb.shipment.use') || can('kbookings.nvocc_new.use') || can('kb.overview.use') || can('kl.equipment.use')
  const liveBoxes = mayWrite && editing && !locked

  useEffect(() => {
    if (containers.length === 0) fetchContainers()
    fetchContainerTypes()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const binding = useFieldBinding(booking, (field, label, value) =>
    canEdit
      ? updateContainerInfoField(booking.id, field as Parameters<typeof updateContainerInfoField>[1], value, actor)
      : requestBookingFieldChange(booking.id, field, label, value, actor),
  )
  const draftEditing = editing && canEdit
  const canType = binding.canType && !locked
  const pendingType = approvals.find((a) => a.bookingId === booking.id && a.status === 'Pending' && a.fieldChange?.field === 'containerType')

  const count = Math.max(0, parseInt(binding.value('numberOfContainers') || '0', 10) || 0)
  const details: ContainerLineItem[] = (draftEditing ? (valueOf('containerDetails' as never) as ContainerLineItem[] | undefined) : booking.containerDetails) ?? []
  const commitDetails = (next: ContainerLineItem[]) => (draftEditing ? setField('containerDetails' as never, next as never) : updateContainerDetails(booking.id, next, actor))

  /** where Fleet has a typed import box, when that is not the port it loads at */
  const elsewhere = (no: string) => {
    const c = booking.direction === 'Import' && no ? containers.find((x) => norm(x.containerNo) === no) : undefined
    return c && FREE_STATE.has(String(c.fleetStatus ?? '')) && otherPort(c.fleetPort, booking.pol) ? portShown(c.fleetPort) : null
  }

  const cards = useFeature('booking_small') // C13: one card per container on a phone
  // one row per box: the typed rows first (as many as "Number of containers"), each allocated box on its own row
  const open = useMemo(() => facts.boxes.filter((b) => !b.releasedAt || b.releaseReason === 'returned'), [facts.boxes])
  const rows: Row[] = useMemo(() => {
    const base: Row[] = Array.from({ length: Math.max(count, details.length) }, (_, i) => ({ idx: i, no: norm(details[i]?.containerNo), d: details[i] ?? EMPTY }))
    const extra: Row[] = []
    for (const b of open) {
      const no = norm(b.containerNo)
      const hit = base.find((r) => r.no === no)
      if (hit) { hit.box = b; continue }
      const blank = base.find((r) => !r.no && !r.box)
      if (blank) { blank.box = b; blank.no = no; continue }
      extra.push({ idx: base.length + extra.length, no, d: EMPTY, box: b })
    }
    return [...base, ...extra]
  }, [count, details, open])

  useEffect(() => { onCount(open.length) }, [open.length, onCount])

  const setCount = (v: string) => {
    const n = Math.max(0, Math.min(999, parseInt(v || '0', 10) || 0))
    binding.commit('numberOfContainers', 'Number of containers', v.trim() === '' ? '' : String(n))
    commitDetails(Array.from({ length: n }, (_, i) => details[i] ?? EMPTY))
  }
  const addPasted = (boxes: PastedBox[]) => {
    const next = pasteIntoDetails(details, boxes, EMPTY)
    binding.commit('numberOfContainers', 'Number of containers', String(next.length))
    commitDetails(next)
  }
  /** Saves one cell. A row shown for an allocated box keeps that box's number on the booking's container list. */
  const setCell = (row: Row, field: keyof ContainerLineItem, v: string) => {
    const next = [...details]
    for (let i = next.length; i <= row.idx; i++) next[i] = { ...EMPTY, containerNo: rows[i]?.box ? rows[i].no : '' }
    const cur = next[row.idx] ?? EMPTY
    next[row.idx] = { ...cur, containerNo: cur.containerNo || (row.box ? row.no : ''), [field]: v }
    if (next.length > count) binding.commit('numberOfContainers', 'Number of containers', String(next.length))
    commitDetails(next)
  }
  // what is usually a slip, said under the container's number; nothing is stopped
  const seals = rows.map((r) => ({ id: String(r.idx), name: r.no || `row ${r.idx + 1}`, seal: r.d.sealNo || r.box?.sealNo, custom: r.d.customSealNo }))
  const plates = useMemo(() => new Map(containers.map((c) => [norm(c.containerNo), c.maxGrossWt])), [containers])
  const doubts = (r: Row): string[] => [sealElsewhere(seals, String(r.idx), 'seal', r.d.sealNo || r.box?.sealNo), sealElsewhere(seals, String(r.idx), 'custom', r.d.customSealNo),
    packagesProblem(r.d.noOfPkgs), ...weightDoubts({ type: r.d.containerType || r.box?.sizeGroup, gross: r.d.grossWeight, plate: plates.get(r.no) })].filter((t): t is string => !!t)
  const takeOff = async (b: KlBookingBox) => { const e = await klRpc('kl_unallocate_box', { p_booking_container: b.id }); if (e) window.alert(e); facts.reload() }

  // the furthest date the team typed says where the container is; the Fleet page's own state only when nothing is typed
  const lc = useKlLc(booking.dbId)
  const typedState = (no: string) => {
    const s = boxSteps(booking.direction, booking.vesselLegs?.length ?? 1).filter((x) => lc.marks.some((m) => m.key === x.key && m.containerNo === no && m.completedAt)).at(-1)
    return s ? { label: s.label, tone: s.seq >= 12 ? 'delivered' as const : s.seq >= 8 ? 'arrived' as const : 'transit' as const } : null
  }
  const text = (v: string | null | undefined) => (v && v.trim() ? v : <span className="bk-muted">—</span>)
  const qty = facts.qty || count

  return (
    <div className="space-y-4">
      {locked && <p className="bk-note">This booking is closed or cancelled, so its boxes are read only.</p>}
      <BkCard title="Containers" tag={<span className="bk-caption">{facts.loaded ? `${booking.direction === 'Import' ? rows.filter((r) => r.no).length : open.length} of ${qty || '—'} on the booking` : 'Loading…'}</span>}>
        <div className="space-y-4">
          <fieldset disabled={locked} className="min-w-0">
            <KlContainersCroTab booking={booking} hideBoxTable editing={editing} facts={{ surveyorId: facts.surveyorId, emptyYardId: facts.emptyYardId }} onChanged={facts.reload} />
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <EditableSelectPill label="Container type" value={binding.value('containerType')} options={masters.containerTypes}
              disabled={!!pendingType || !canType} hint={pendingType ? `Pending Admin approval: ${pendingType.fieldChange!.value}` : undefined}
              onChange={(v) => binding.commit('containerType', 'Container type', v)} />
            <EditableTextPill label="Number of containers" value={binding.value('numberOfContainers')} disabled={!canType} onChange={setCount} />
          </div>
          {canType && <PasteContainers key={pasteOpen} startOpen={pasteOpen > 0} existing={details.map((r) => r.containerNo ?? '').filter(Boolean)} disabled={!canType} onAdd={addPasted} fleet={containers} rows={Math.max(count, details.length)} types={masters.containerTypes} />}

          {rows.length === 0 ? (
            <p className="bk-muted text-[13px]">No containers yet. {booking.direction === 'Import' ? 'Attach a box from the manifest' : 'Allocate boxes'} or set "Number of containers" to add a row per container.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={`bk-table min-w-[52rem] ${cards ? 'kl-cards' : ''}`} data-testid="kl-containers">
                <thead>
                  <tr>
                    <th>Container</th><th>Type</th><th>Seal</th><th>Custom seal</th><th>Packages</th><th>Net wt (kg)</th><th>Gross wt (kg)</th><th>Status</th>
                    {liveBoxes && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const st = r.box ? typedState(r.no) ?? boxState(r.box) : null
                    const bad = r.no ? isoContainerProblem(r.no) : null, away = elsewhere(r.no)
                    return (
                      <tr key={`${r.idx}-${r.no}`}>
                        <td className="kl-head whitespace-nowrap align-top">
                          {r.box
                            ? <Link className="bk-link bk-mono" to={`/fleet/${encodeURIComponent(r.box.containerNo)}`}>{displayContainerNo(r.box.containerNo)}</Link>
                            : canType
                              ? <ContainerNoCell value={r.d.containerNo} placeholder={`Container ${r.idx + 1}`} containers={containers} onChange={(v) => setCell(r, 'containerNo', v)} />
                              : <span className="bk-mono">{r.no || <span className="bk-muted">No number yet</span>}</span>}
                          {bad && <span className="block text-[11px] bk-warning">{bad}</span>}
                          {away && <span role="status" className="block max-w-[15rem] whitespace-normal text-[11px] bk-warning">Fleet has this container empty at {away}, not at {portShown(booking.pol)}. Check the number, or have its place corrected in Fleet.</span>}
                          {doubts(r).map((t) => <span key={t} role="note" className="mt-0.5 block max-w-[15rem] whitespace-normal text-[11px] leading-tight text-amber-700 dark:text-amber-300">{t}</span>)}
                        </td>
                        <td data-label="Type" className="align-top">{canType
                          ? <div className="min-w-[96px]"><MasterPicker master="container_type" value={r.d.containerType} placeholder={r.box ? r.box.sizeGroup : '20GP, 40HC'}
                              onPick={(p) => setCell(r, 'containerType', p.name)} onClear={() => setCell(r, 'containerType', '')} /></div>
                          : text(r.d.containerType || r.box?.sizeGroup)}</td>
                        <td data-label="Seal" className="align-top">{canType
                          ? <input className={inCls} aria-label={`Seal, ${r.no || `row ${r.idx + 1}`}`} value={r.d.sealNo} placeholder={r.box?.sealNo ?? ''} onChange={(e) => setCell(r, 'sealNo', e.target.value)} />
                          : text(r.d.sealNo || r.box?.sealNo)}</td>
                        <td data-label="Custom seal" className="align-top">{canType
                          ? <input className={inCls} aria-label={`Custom seal, ${r.no || `row ${r.idx + 1}`}`} value={r.d.customSealNo} onChange={(e) => setCell(r, 'customSealNo', e.target.value)} />
                          : text(r.d.customSealNo)}</td>
                        <td data-label="Packages" className="align-top">{canType
                          ? <span className="flex gap-1">
                              <input className={`${inCls} min-w-[56px]`} inputMode="numeric" aria-label={`Packages, ${r.no || `row ${r.idx + 1}`}`} value={r.d.noOfPkgs} onChange={(e) => setCell(r, 'noOfPkgs', e.target.value.replace(/[^0-9,]/g, ''))} />
                              <div className="min-w-[96px]"><MasterPicker master="package_type" value={r.d.pkgUnit} placeholder="Unit"
                                onPick={(p) => setCell(r, 'pkgUnit', p.name)} onClear={() => setCell(r, 'pkgUnit', '')} /></div>
                            </span>
                          : text([r.d.noOfPkgs, r.d.pkgUnit].filter((x) => x && x.trim()).join(' '))}</td>
                        <td data-label="Net wt (kg)" className="align-top">{canType ? <WeightCell problem={weightProblem} label={`Net weight in kg, ${r.no || `row ${r.idx + 1}`}`} value={r.d.netWeight} onChange={(v) => setCell(r, 'netWeight', v)} /> : text(r.d.netWeight)}</td>
                        <td data-label="Gross wt (kg)" className="align-top">{canType ? <WeightCell problem={weightProblem} label={`Gross weight in kg, ${r.no || `row ${r.idx + 1}`}`} value={r.d.grossWeight} onChange={(v) => setCell(r, 'grossWeight', v)} /> : text(r.d.grossWeight)}</td>
                        <td data-label="Status" className="align-top">{st ? <Chip variant={st.tone}>{st.label}</Chip> : <span className="bk-muted text-[12px]">Not allocated</span>}</td>
                        {liveBoxes && <td className="text-right align-top">{r.box && !r.box.pickedAt && !r.box.releasedAt &&
                          <button type="button" className="bk-link text-[12px]" onClick={() => void takeOff(r.box!)}>Take off</button>}</td>}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!canType && canEdit && !locked && <p className="bk-caption">Press Edit to change a container's details.</p>}
          <VgmPanel booking={booking} canEdit={!locked && ['admin', 'staff', 'ops', 'documentation'].includes(viewAsRole ?? me?.role ?? '')} actor={actor} />
        </div>
      </BkCard>

      <BoxDates booking={booking} allocated={allocated} locked={locked} doOut={!facts.loaded || !!facts.made.doNo} />
    </div>
  )
}

/** The container dates, free days and Customs holds, the same panel as on MNR. A number typed on the booking that is not in its allocated list is dated here too. */
function BoxDates({ booking, allocated, locked, doOut }: { booking: Booking; allocated: string[]; locked: boolean; /** our DO is issued */ doOut: boolean }) {
  const { b, loading, error } = useKlBooking(booking.dbId)
  const lc = useKlLc(booking.dbId)
  const extra = useMemo(() => {
    const known = new Set(b?.boxes.map((r) => r.no) ?? [])
    return klBoxNos(booking, allocated).filter((no) => !known.has(no)).map((no) => ({ no, size: null, d: Object.fromEntries(lc.marks.filter((m) => m.containerNo === no && m.completedAt).map((m) => [m.key, (m.completedAt as string).slice(0, 10)])) }))
  }, [b, booking, allocated, lc.marks])
  // the TDR goes by the sailed date, the month of the profit by the ETD: when they differ somebody has to know
  const off = sailedOffEtd([...(b?.boxes.map((r) => r.d.vessel_sailed) ?? []), ...extra.map((x) => x.d.vessel_sailed)], booking.etd)
  const dates = useFeature('sailing_dates'), admin = useIsAdminView(), { can } = useAccess(), [, setParams] = useSearchParams()
  const mayDates = dates && !locked && (admin || can('kb.shipment.use'))
  if (!booking.dbId) return <BkCard title="Container dates"><p className="bk-muted text-[13px]">Save the booking first.</p></BkCard>
  if (error) return <p className="bk-note bk-note-danger" role="alert">{error}</p>
  if (loading || !b) return <BkCard title="Container dates"><p className="bk-muted text-[13px]">{loading ? 'Loading…' : 'The container dates could not be read.'}</p></BkCard>
  // delivered without a DO: the date may be right, so it is said and not stopped
  const out = booking.direction === 'Import' && lc.ready && !doOut && !lc.ticks.get('lc_do_released') ? [...b.boxes, ...extra].filter((r) => r.d.cfs_out || r.d.delivery || r.d.empty_return).length : 0
  return (
    <>
      {off && (
        <p role="status" className="bk-note bk-note-warn" data-testid="sailed-off-etd">
          Sailed on {bkDate(off.sailed)}, but the ETD on the booking is {bkDate(off.etd)}. The departure report uses the sailed date{admin ? '; the month of the profit uses the ETD' : ''}.
          {mayDates ? <> <button type="button" className="bk-link font-semibold" onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.set('do', 'dates'); return n }, { replace: true })}>Change the ETD</button></> : ' Ask the documents team to change the ETD if the sailed date is right.'}
        </p>
      )}
      {out > 0 && <p role="status" className="bk-note bk-note-warn" data-testid="out-no-do">{out} container{out === 1 ? ' is' : 's are'} marked out or delivered, but no DO was issued on this booking. If the dates are right, <Link to={{ search: '?tab=documents&step=lc_do_released' }} className="font-semibold underline">see what the DO waits for</Link>; if not, correct them here.</p>}
      <KlBoxWork b={b} extra={extra} locked={locked} />
    </>
  )
}
