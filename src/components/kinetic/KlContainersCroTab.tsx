import { loadSeals, sealLine, type SealDepot } from '../../lib/klSeals'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, CardHeader } from '../ui/Card'
import { Chip, type ChipVariant } from '../ui/Chip'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { MasterPicker } from '../masters/MasterPicker'
import { DateInput } from '../ui/DateInput'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { fmtDate } from '../../lib/dates'
import { supabase } from '../../lib/supabaseClient'
import { displayContainerNo } from '../../lib/klDomain'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import { loadFleet, type KlBox } from '../../pages/kinetic/klFleet'
import { bookingSizeGroup, klRpc, loadBookingBoxes, type KlBookingBox, type KlCro } from '../../pages/kinetic/klBookings'
import type { Booking } from '../../lib/types'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import { KycBlockedLine } from '../kyc/KycBlock'
import { groupOfType } from '../../lib/klFreeDays'
import { useKlFreeDays } from './KlFreeDaysPanel'
import { boxCountOf, boxesOut, boxPickerFilter, byPortFirst, croIssueProblem, croQtyNote, croState, croValidNote, otherPort, currentCro, nextCroVersion, isoContainerProblem, sizeGroupOf, todayIstDay, type CroState } from './klBookingRules'
import { useBackState } from '../../lib/backState'
import { readAll } from '../../lib/readAll'
import { useBookingEdit } from '../booking/BookingEditContext'
import { portShown } from '../../lib/portDisplay'

/**
 * K05 CRO and box allocation on a Kinetic NVOCC booking (inside Container info since 17 Dec). Allocation, CRO versions and pick-up all go through the 1004 functions,
 * which hold every check (one live booking per box, available and sound, CSC, reefer PTI, CRO quantity and validity).
 * Nothing on this tab is money, so staff see it as Admin does.
 */
const cls = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none'

export function boxState(b: KlBookingBox): { label: string; tone: ChipVariant } {
  if (b.releaseReason === 'swapped') return { label: 'Swapped', tone: 'hold' }
  if (b.releaseReason === 'unallocated') return { label: 'Taken off', tone: 'booked' }
  if (b.releaseReason === 'handed_to_import') return { label: 'Handed to import', tone: 'booked' }
  if (b.releasedAt) return { label: 'Returned', tone: 'delivered' }
  if (!b.pickedAt) return { label: 'Allocated', tone: 'booked' }
  switch (b.fleetStatus) {
    case 'full_in': return { label: 'Gated in', tone: 'arrived' }
    case 'on_vessel': case 'in_transshipment': return { label: 'On board', tone: 'transit' }
    case 'discharged': return { label: 'At POD', tone: 'arrived' }
    case 'full_out': return { label: 'With consignee', tone: 'transit' }
    default: return { label: 'Empty out', tone: 'transit' }
  }
}
const GATED = new Set(['full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out'])

export function KlContainersCroTab({ booking, onCount, editing, facts, onChanged, hideBoxTable = false }: {
  booking: Booking
  /** Part 3 (18 Dec): the booking page shows the boxes in its one Containers table (KlContainerInfo), so this keeps only the CRO and the buttons */
  hideBoxTable?: boolean
  onCount?: (n: number) => void
  /** K-F35: every control stays locked until Edit is pressed */
  editing: boolean
  /** The page's shared facts (surveyor, pickup depot), so the CRO rule reads the same as the header */
  facts: { surveyorId: string | null; emptyYardId: string | null }
  onChanged?: () => void
}) {
  const admin = useIsAdminView()
  const { can, loaded } = useAccess()
  const mayWrite = admin || can('kb.shipment.use') || can('kbookings.nvocc_new.use') || can('kb.overview.use') || can('kl.equipment.use')
  const live = mayWrite && editing
  const id = booking.dbId
  const [data, setData] = useState<Awaited<ReturnType<typeof loadBookingBoxes>> | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => { setTick((n) => n + 1); onChanged?.() }, [onChanged])
  useEffect(() => {
    if (!id) return
    let on = true
    void loadBookingBoxes(id).then((r) => { if (on) setData(r) })
    return () => { on = false }
  }, [id, tick])
  const open = useMemo(() => (data?.boxes ?? []).filter((b) => !b.releasedAt || b.releaseReason === 'returned'), [data])
  useEffect(() => { onCount?.(open.length) }, [open.length, onCount])
  const today = todayIstDay()
  const cro = useMemo(() => currentCro(data?.cros ?? []), [data])
  const state = cro && data ? croState(cro, data.boxes, today) : null
  const oldCros = useMemo(() => (data?.cros ?? []).filter((c) => c.id !== cro?.id), [data, cro])
  const [modal, setModal] = useState<'' | 'cro' | 'allocate' | 'attach'>('')
  const [msg, setMsg] = useState<string | null>(null)
  const [issued, setIssued] = useState(false)
  // a button elsewhere ("Issue CRO", "Allocate") names the form in the address (?do=cro): editing starts and the form opens at once
  const [params, setParams] = useSearchParams(), asked = params.get('do'), edit = useBookingEdit()
  const mayBegin = edit.canEdit && edit.editable
  useEffect(() => {
    if (!data || !edit.ready || !(admin || loaded) || (asked !== 'cro' && asked !== 'allocate')) return
    const next = new URLSearchParams(window.location.search); next.delete('do'); setParams(next, { replace: true })
    if (!mayWrite || booking.direction === 'Import' || !(editing || mayBegin)) return
    if (!editing) edit.begin()
    setModal(asked)
  }, [data, asked, edit.ready, loaded, admin]) // eslint-disable-line react-hooks/exhaustive-deps
  // 1730 (change 5): while Kinetic's KYC block is on and the customer is short, Issue CRO is grey with the reason (running bookings carry on)
  const kyc = useKlBookingGate(id)
  const kycBlocked = !!kyc?.blocked

  if (!id) return <p className="text-fs-body text-text-muted">Save the booking first.</p>
  if (data?.missing) return <NotSwitchedOn what="Containers and CRO" file="1004_kl_booking_boxes_cro_status.sql" />
  if (!data) return <p className="text-fs-body text-text-muted">Loading…</p>
  const isImport = booking.direction === 'Import'
  const qty = boxCountOf(booking.numberOfContainers, booking.containerQty)
  const allocated = data.boxes.filter((b) => !b.releasedAt).length

  const saveField = async (b: KlBookingBox, patch: Record<string, unknown>) => {
    const { error } = await supabase.from('booking_containers').update(patch).eq('id', b.id)
    setMsg(error ? error.message : null); if (!error) reload()
  }

  return (
    <div className="space-y-4">
      {mayWrite && !editing && <p className="text-fs-caption text-text-muted">Press Edit to issue the CRO, allocate boxes or change a seal.</p>}
      {live && (
        <div className="flex flex-wrap justify-end gap-2">
          {isImport ? <Button onClick={() => setModal('attach')}>Attach box from manifest</Button> : <>
            <Button variant="secondary" onClick={() => setModal('allocate')}>Allocate boxes</Button>
            <Button onClick={() => setModal('cro')} disabled={kycBlocked} why={kycBlocked && kyc ? `Blocked: ${blockReason(kyc)}` : undefined}>{cro ? 'Re-issue CRO' : 'Issue CRO'}</Button>
          </>}
        </div>
      )}
      {live && !isImport && kycBlocked && kyc && (
        <KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="Issuing the CRO is" />
      )}
      {msg && <p role="alert" className="rounded-card bg-chip-hold-bg px-3 py-2 text-fs-body text-chip-hold-fg">{msg}</p>}
      {issued && <p role="status" className="rounded-card bg-chip-delivered-bg px-3 py-2 text-fs-body text-chip-delivered-fg">CRO issued. <Link className="font-semibold underline" to={{ search: '?tab=lifecycle' }}>Make its PDF on the Lifecycle</Link></p>}
      {data.error && <p role="alert" className="text-fs-body text-chip-hold-fg">{data.error}</p>}

      {!isImport && (
        <Card>
          <CardHeader title="CRO" tag={state ? <Chip variant={CRO_TONE[state]}>{CRO_LABEL[state]}</Chip> : undefined} />
          <p className="-mt-2 px-5 pb-3 text-fs-caption text-text-muted">One CRO for the booking. Re-issuing makes the next version and voids the old one.</p>
          {!cro ? <p className="px-5 pb-5 text-fs-body text-text-2">No CRO issued yet.</p> : <CroBlock c={cro} />}
          {state === 'Expired' && <p className="mx-5 mb-4 rounded-card bg-chip-hold-bg px-3 py-2 text-fs-body text-chip-hold-fg">The valid-till date has passed and no box was picked up on it. Re-issue the CRO.</p>}
          {oldCros.length > 0 && (
            <details className="border-t border-border px-5 py-3 text-fs-caption text-text-muted">
              <summary className="cursor-pointer">Earlier versions ({oldCros.length})</summary>
              <ul className="mt-2 space-y-1">{oldCros.map((c) => <li key={c.id}>{c.croNo} · version {c.version}{c.voidedAt ? ` · void ${fmtDate(c.voidedAt)}` : ''}{c.voidReason ? ` · ${c.voidReason}` : ''}</li>)}</ul>
            </details>
          )}
        </Card>
      )}

      {!hideBoxTable && <Card className="overflow-hidden">
        <CardHeader title={isImport ? 'Boxes on this booking' : 'Box allocation'} tag={<span className="text-fs-caption text-text-muted">{allocated} of {qty || '—'}</span>} />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-fs-body">
            <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
              <tr><th className="px-4 py-2.5">Container</th><th className="px-3 py-2.5">Type</th><th className="px-3 py-2.5">{isImport ? 'Attached' : 'Empty out (EIR)'}</th>
                <th className="px-3 py-2.5">Gate in full</th><th className="px-3 py-2.5">Seal</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5" /></tr>
            </thead>
            <tbody>
              {data.boxes.map((b) => {
                const s = boxState(b)
                const bad = isoContainerProblem(b.containerNo)
                return (
                  <tr key={b.id} className="border-t border-border text-text">
                    <td className="px-4 py-2"><Link className="text-accent" to={`/fleet/${encodeURIComponent(b.containerNo)}`}>{displayContainerNo(b.containerNo)}</Link>
                      {bad && <span className="block text-fs-caption text-chip-hold-fg">{bad}</span>}</td>
                    <td className="px-3 py-2">{b.sizeGroup}</td>
                    <td className="px-3 py-2">{b.pickedAt ? fmtDate(b.pickedAt) : <span className="text-text-muted">Not yet</span>}</td>
                    <td className="px-3 py-2">{b.fleetStatus && GATED.has(b.fleetStatus) && !b.releasedAt ? 'Yes' : <span className="text-text-muted">Not yet</span>}</td>
                    <td className="px-3 py-2">{live && !b.releasedAt
                      ? <input className={`${cls} w-28 py-1`} defaultValue={b.sealNo ?? ''} aria-label={`Seal for ${b.containerNo}`}
                          onBlur={(e) => { const v = e.target.value.trim(); if ((b.sealNo ?? '') !== v) void saveField(b, { seal_no: v || null }) }} />
                      : b.sealNo ?? '—'}</td>
                    <td className="px-3 py-2"><Chip variant={s.tone}>{s.label}</Chip></td>
                    <td className="px-3 py-2 text-right">{live && !b.pickedAt && !b.releasedAt &&
                      <button type="button" className="text-fs-caption text-accent" onClick={async () => { setMsg(await klRpc('kl_unallocate_box', { p_booking_container: b.id })); reload() }}>Take off</button>}</td>
                  </tr>
                )
              })}
              {!data.boxes.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-text-muted">{isImport ? 'No boxes attached yet.' : 'No boxes allocated yet.'}</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
          {isImport ? 'Import boxes are attached from the manifest or arrival notice; discharge and the other box dates are set in Box activity dates below or on the Lifecycle.'
            : 'Box dates (empty pickup, gate-in and the rest) are set in Box activity dates below or on the Lifecycle. The VGM is declared once, in the VGM section below.'}
        </p>
      </Card>}

      <Modal open={modal === 'cro' && !kycBlocked} onClose={() => setModal('')} title={cro ? 'Re-issue CRO' : 'Issue CRO'} subtitle={booking.bookingRef}>
        <CroForm booking={booking} existing={cro ?? undefined} made={data?.cros ?? []} boxes={data?.boxes ?? []} facts={facts} onDone={(e) => { setMsg(e); setIssued(!e); setModal(''); reload() }} />
      </Modal>
      <Modal open={modal === 'allocate'} onClose={() => setModal('')} title="Allocate boxes" subtitle={booking.bookingRef} wide>
        <AllocateForm booking={booking} depotId={cro?.depotNow ?? booking.depotId ?? null} room={Math.max(0, qty - allocated)} onDone={(e) => { setMsg(e); setModal(''); reload() }} />
      </Modal>
      <Modal open={modal === 'attach'} onClose={() => setModal('')} title="Attach box from manifest" subtitle={booking.bookingRef}>
        <AttachForm booking={booking} onDone={(e) => { setMsg(e); setModal(''); reload() }} />
      </Modal>
    </div>
  )
}

const CRO_LABEL: Record<CroState, string> = { Live: 'Issued', Expired: 'Expired', Used: 'Box picked up', Void: 'Void' }
const CRO_TONE: Record<CroState, ChipVariant> = { Live: 'arrived', Expired: 'hold', Used: 'delivered', Void: 'booked' }

function CroBlock({ c }: { c: KlCro }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 border-t border-border px-5 py-4 text-fs-body sm:grid-cols-2">
      <div className="flex gap-3"><dt className="w-28 text-text-muted">CRO number</dt><dd className="text-text">{c.croNo ?? '—'}{c.version > 1 ? ` (version ${c.version})` : ''}</dd></div>
      <div className="flex gap-3"><dt className="w-28 text-text-muted">Valid till</dt><dd className="text-text">{c.validUntil ? fmtDate(c.validUntil) : '—'}</dd></div>
      <div className="flex gap-3"><dt className="w-28 text-text-muted">Depot</dt><dd className="text-text">{c.depotName ?? '—'}</dd></div>
      <div className="flex gap-3"><dt className="w-28 text-text-muted">Free days to gate-in</dt><dd className="text-text">{c.freeDays ?? '—'}</dd></div>
      <div className="flex gap-3"><dt className="w-28 text-text-muted">Released to</dt><dd className="text-text">{c.releasedTo ?? '—'}</dd></div>
      <div className="flex gap-3"><dt className="w-28 text-text-muted">Boxes</dt><dd className="text-text">{c.sizeGroup ? `${c.qty} x ${c.sizeGroup}` : `${c.qty} · size not recorded on this older CRO`}</dd></div>
    </dl>
  )
}

function CroForm({ booking, existing, made, boxes, facts, onDone }: { booking: Booking; existing?: KlCro; /** every CRO of the booking, voided ones too */ made: KlCro[]; boxes: KlBookingBox[]; facts: { surveyorId: string | null; emptyYardId: string | null }; onDone: (err: string | null) => void }) {
  const access = useAccess(), admin = useIsAdminView(), mayShipment = access.can('kbookings.nvocc_new.use') // the containers person has no Shipment tab to add the surveyor on
  const [depots, setDepots] = useState<{ id: string; name: string }[]>([])
  const [depotsTick, setDepotsTick] = useState(0) // a depot added from the picker is read back
  useEffect(() => { void supabase.from('empty_depots').select('id, name').order('name').then(({ data }) => setDepots((data as { id: string; name: string }[] | null) ?? [])) }, [depotsTick])
  const defSize = existing?.sizeGroup ?? (sizeGroupOf(null, booking.containerType) || bookingSizeGroup(booking.sizeOfContainer ?? null, booking.containerType))
  const [size, setSize] = useState(defSize)
  const [qty, setQty] = useState(String(existing?.qty ?? (boxCountOf(booking.numberOfContainers, booking.containerQty) || '')))
  // The CRO goes out from the booking's empty pickup depot unless another is picked here
  const [depot, setDepot] = useState(existing?.depotNow ?? booking.depotId ?? '')
  // No made-up default date: the gate close or cut-off when the vessel has one, otherwise staff type it
  const [valid, setValid] = useState(existing?.validUntil ?? (booking.plannedGateClose || booking.plannedCyCutoff || '').slice(0, 10))
  const [to, setTo] = useState(existing?.releasedTo ?? '')
  // the booking's own number for this container type (standard or typed), empty pick-up to gate-in. Another number typed here becomes the booking's
  const { f: own } = useKlFreeDays(booking.dbId)
  const mine = own?.rows.find((r) => r.key === groupOfType(size)) ?? (own?.rows.length === 1 ? own.rows[0] : undefined)
  const [freeTyped, setFree] = useState<string | null>(null)
  const free = freeTyped ?? (mine?.p?.d === null || mine?.p?.d === undefined ? '' : String(mine.p.d))
  // 28 Dec: no seals of ours at the depot, no CRO on it (the database refuses it too)
  const [seals, setSeals] = useState<SealDepot[]>([])
  useEffect(() => { loadSeals().then((s) => setSeals(s.depots), () => {}) }, [])
  const seal = sealLine(seals.find((d) => d.id === depot), Math.max(0, (Number(qty) || 0) - boxesOut(boxes, size, new Set(made.filter((c) => c.depotNow && c.depotNow !== depot).map((c) => c.id)))))
  // 4075: staff change the booking first, an Admin says why. The CRO this one replaces (same size, or the one being re-issued) does not count
  const others = made.filter((c) => !c.voidedAt && !(c.sizeGroup === size.toUpperCase() && c.depotNow === depot) && !(c.id === existing?.id && existing.depotId && existing.depotId !== depot)).reduce((a, c) => a + (c.qty ?? 0), 0)
  const [why, setWhy] = useState('')
  const qtyNote = croQtyNote(Number(qty), boxCountOf(booking.numberOfContainers, booking.containerQty), others), validNote = croValidNote(valid, booking.etd)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const overStop = qtyNote ? (admin ? (why.trim().length < 5 ? 'Type why more boxes go out than booked.' : null) : `${qtyNote} Change the number on the booking first, or ask an Admin.`) : null
  const problem = (seal?.stop ? seal.text : null) ?? (admin ? null : overStop) ?? croIssueProblem({ depotId: depot || null, validUntil: valid || null, qty: Number(qty), surveyorId: facts.surveyorId, emptyYardId: facts.emptyYardId ?? (depot || null), today: todayIstDay() }) ?? overStop
  const ver = nextCroVersion(made, size)
  const preview = `${booking.bookingRef}_CRO_${Number(qty) || 'n'}X${(size.match(/\d+/)?.[0]) ?? ''}${ver > 1 ? `_V${ver}` : ''}`
  const go = async () => {
    if (problem) { setErr(problem); return }
    if (free.trim() && (!/^\d{1,3}$/.test(free.trim()) || Number(free) > 120)) { setErr('Free days are a whole number from 0 to 120.'); return }
    setBusy(true); setErr(null)
    // The server voids the old version when size and depot stay the same (1330 widens that to any depot).
    // Before 1330, a new depot voids the old version here first, so there is still only one CRO.
    if (existing && existing.depotId && existing.depotId !== depot) {
      const v = await klRpc('kl_void_cro', { p_cro: existing.id, p_reason: 'Replaced: depot changed' })
      if (v) { setBusy(false); setErr(v); return }
    }
    const e = await klRpc('kl_issue_cro', { p_booking: booking.dbId, p_size_group: size.toUpperCase(), p_qty: Number(qty), p_depot: depot || null,
      p_valid_until: valid || null, p_released_to: to || null, p_free_days: /^\d{1,3}$/.test(free.trim()) ? Number(free) : null, ...(qtyNote ? { p_over_reason: why.trim() } : {}) })
    setBusy(false)
    if (e) { setErr(e); return }
    onDone(null)
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div className="block"><span className="mb-1 block text-fs-caption text-text-2">Size *</span><MasterPicker master="container_type" value={size} placeholder="20GP, 40HC" onPick={(p) => setSize(p.name)} onClear={() => setSize('')} /></div>
        <label className="block"><span className="mb-1 block text-fs-caption text-text-2">How many *</span><input className={cls} value={qty} inputMode="numeric" onChange={(e) => setQty(e.target.value)} aria-label="How many boxes" />{qtyNote && <span role="status" className="mt-1 block text-fs-caption text-warning">{qtyNote}</span>}</label>
      </div>
      {qtyNote && admin && <label className="block"><span className="mb-1 block text-fs-caption text-text-2">Why more than booked *</span><input className={cls} value={why} onChange={(e) => setWhy(e.target.value)} aria-label="Why more than booked" /></label>}
      {/* Siddharth, 21 Dec (match RKS): the yard picker with "Add to master" */}
      <div className="block"><span className="mb-1 block text-fs-caption text-text-2">Depot *</span>
        <MasterPicker master="empty_yard" value={depots.find((d) => d.id === depot)?.name ?? ''} placeholder="Search or add a depot"
          onPick={(p) => { if (p.id) { setErr(null); setDepot(p.id) } else setErr(`${p.name} waits for an Admin's approval in the master. Pick it once it is approved.`) }}
          onClear={() => setDepot('')} onAdded={() => setDepotsTick((n) => n + 1)} />
        {seal && !seal.stop && <p className={`mt-1 text-fs-caption ${seal.warn ? 'text-chip-hold-fg' : 'text-text-muted'}`}>{seal.text}</p>}</div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="mb-1 block text-fs-caption text-text-2">Valid till *</span><DateInput value={valid} onChange={setValid} aria-label="Valid till" />{validNote && !problem && <span role="status" className="mt-1 block text-fs-caption text-warning">{validNote}</span>}</label>
        <label className="block"><span className="mb-1 block text-fs-caption text-text-2">Free days, empty pick-up to gate-in</span><input className={cls} value={free} inputMode="numeric" onChange={(e) => setFree(e.target.value)} aria-label="Free days, empty pick-up to gate-in" /></label>
      </div>
      <label className="block"><span className="mb-1 block text-fs-caption text-text-2">Released to (transporter)</span><input className={cls} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Released to" /></label>
      <p className="text-fs-caption text-text-muted">CRO number: {preview} (made from the booking number when it is issued).</p>
      {existing && <p className="text-fs-caption text-text-muted">This voids {existing.croNo} and issues version {ver}.</p>}
      {(!facts.surveyorId) && <p className="text-fs-caption text-chip-hold-fg">The surveyor is not set. {mayShipment ? 'Add it on Shipment (Edit) before the CRO goes out.' : 'Ask Documents to add it on the booking, then issue the CRO.'}</p>}
      {(err || problem) && <p role="alert" className="text-fs-body text-chip-hold-fg">{err ?? problem}</p>}
      <div className="flex justify-end"><Button onClick={go} disabled={busy || !!problem}>{existing ? 'Re-issue CRO' : 'Issue CRO'}</Button></div>
    </div>
  )
}

function AllocateForm({ booking, depotId, room, onDone }: { booking: Booking; depotId: string | null; room: number; onDone: (err: string | null) => void }) {
  const want = sizeGroupOf(null, booking.containerType) || bookingSizeGroup(booking.sizeOfContainer ?? null, booking.containerType)
  const [boxes, setBoxes] = useState<KlBox[] | null>(null)
  const [mnr, setMnr] = useState<Set<string>>(new Set())
  const [taken, setTaken] = useState<Set<string>>(new Set())
  const [q, setQ] = useBackState('kl-cro.q', '')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void Promise.all([
      loadFleet(),
      supabase.from('mnr_estimates').select('container_id').is('closed_at', null),
      readAll<{ container_id: string | null }>((from, to) => supabase.from('booking_containers').select('container_id').is('released_at', null).order('id').range(from, to)),
    ]).then(([f, m, a]) => {
      const on = new Set(a.data.map((x) => x.container_id))
      setTaken(new Set(f.boxes.filter((b) => on.has(b.id)).map((b) => b.containerNo)))
      const ids = new Set(((m.data ?? []) as { container_id: string | null }[]).map((x) => x.container_id).filter(Boolean) as string[])
      setMnr(new Set(f.boxes.filter((b) => ids.has(b.id)).map((b) => b.containerNo)))
      setBoxes(f.boxes)
    })
  }, [])
  const list = useMemo(() => {
    const s = q.trim().toUpperCase().replace(/\s+/g, '')
    return boxPickerFilter(boxes ?? [], { depotId, sizeGroup: want, inMnr: mnr, allocated: taken })
      .filter((b) => !s || b.containerNo.includes(s))
  }, [boxes, q, want, depotId, mnr, taken])
  const rows = useMemo(() => byPortFirst(list, booking.pol), [list, booking.pol])
  const away = (boxes ?? []).filter((b) => picked.has(b.containerNo) && otherPort(b.port, booking.pol))
  const go = async () => {
    setBusy(true)
    const errs: string[] = []
    for (const no of picked) { const e = await klRpc('kl_allocate_box', { p_booking: booking.dbId, p_container_no: no }); if (e) errs.push(e) }
    setBusy(false); onDone(errs.length ? errs.join(' · ') : null)
  }
  const fleetEmpty = boxes !== null && boxes.length === 0
  return (
    <div className="space-y-3">
      <p className="text-fs-caption text-text-muted">Kinetic's own {want || ''} boxes that are free at {depotId ? 'the pickup depot' : 'any depot (set the pickup depot to narrow this)'} and not in repair. {room > 0 ? `${room} more can be allocated.` : 'Every box on this booking is already allocated.'}</p>
      <input className={cls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search container" aria-label="Search container" />
      <div className="max-h-80 overflow-y-auto rounded-card border border-border">
        {boxes === null ? <p className="p-3 text-fs-body text-text-muted">Loading…</p>
          : fleetEmpty ? <p className="p-3 text-fs-body text-text-muted">The fleet list is empty. Boxes appear here once the fleet sheet is loaded.</p>
          : !list.length ? <p className="p-3 text-fs-body text-text-muted">No free {want} box at this depot.</p>
          : rows.slice(0, 200).map((b) => (
            <label key={b.id} className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-fs-body last:border-0">
              <input type="checkbox" checked={picked.has(b.containerNo)} disabled={!picked.has(b.containerNo) && picked.size >= room}
                onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(b.containerNo); else n.delete(b.containerNo); return n })} />
              <span className="text-text">{displayContainerNo(b.containerNo)}</span><span className="text-text-muted">{b.sizeGroup} · {[b.depot, b.port].filter(Boolean).join(', ') || '—'}</span>{otherPort(b.port, booking.pol) && <span className="ml-auto shrink-0 text-fs-caption font-medium text-warning">Not at {portShown(booking.pol)}</span>}
            </label>))}
      </div>
      {away.length > 0 && <p role="status" className="text-fs-caption text-warning">{away.length === 1 ? `Fleet has ${displayContainerNo(away[0].containerNo)} at ${portShown(away[0].port)}` : `Fleet has ${away.length} of these boxes at another port`}, but this booking loads at {portShown(booking.pol)}. Check where {away.length === 1 ? 'it stands' : 'they stand'} before you allocate.</p>}
      <div className="flex items-center justify-between"><span className="text-fs-caption text-text-muted">{picked.size} picked</span>
        <Button onClick={go} disabled={busy || !picked.size}>Allocate {picked.size || ''}</Button></div>
    </div>
  )
}

function AttachForm({ booking, onDone }: { booking: Booking; onDone: (err: string | null) => void }) {
  const [no, setNo] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-3">
      <label className="block"><span className="mb-1 block text-fs-caption text-text-2">Container *</span><input className={`${cls} uppercase`} value={no} onChange={(e) => setNo(e.target.value)} aria-label="Container" /></label>
      <p className="text-fs-caption text-text-muted">The box must be on board (loaded abroad under the agent's export).</p>
      {no.trim() && isoContainerProblem(no) && <p className="text-fs-caption text-chip-hold-fg">{isoContainerProblem(no)}</p>}
      <div className="flex justify-end"><Button disabled={busy || !no.trim() || !!isoContainerProblem(no)} onClick={async () => { setBusy(true); const e = await klRpc('kl_attach_import_box', { p_booking: booking.dbId, p_container_no: no }); setBusy(false); onDone(e) }}>Attach</Button></div>
    </div>
  )
}
