import { useSailingDates, voyageNow } from '../rks-booking/SailingDates'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '../ui/Button'
import { askText } from '../ui/askText'
import { FieldPill, Select, TextInput } from '../ui/Field'
import { MasterPicker } from '../masters/MasterPicker'
import { VoyageModal, VoyageSelect, draftFromBooking, useVesselVoyages, type RouteHint, type VoyageRow } from '../masters/VoyagePick'
import { PartySearchField } from '../nvocc/PartySearchField'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate } from '../../lib/dates'
import { useLeaveGuard } from '../../lib/leaveGuard'
import { bookingLocked, bookingLockedFor } from '../../lib/bookingLock'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { clashes } from '../../lib/bookingClash'
import { useAccess } from '../../lib/access'
import { bigMoves, countProblem, dateProblem } from '../../lib/bookingDates'
import { BAD_DATE, badDateLeft, packagesProblem, transitProblem } from '../../lib/bookingChecks'
import { todayIst } from '../rks-booking/ui'
import { packageLabel } from '../../lib/packageTypes'
import { laneKindOf } from './LanePortField'
import type { MasterKey } from '../../lib/masterPickers'
import type { FfShipment } from '../../lib/types'
import { upperRef, netOverGross, netWeightProblem, netWeightWarning, containerCount } from '../../lib/entryRules'
import { HsCodesField } from './HsCodesField'
import { useIncoterms } from '../../lib/useMasterCodes'
import { sectorOf } from '../../lib/dsr'
import { MailsSent, SendJobOrderButton, useBookingMails } from './JobOrderDialog'
import { needsJobOrder } from '../../lib/jobOrders'
import { toastError } from '../ui/Toast'

/** POL ETA, POL ETD and POD ETA typed on a booking whose voyage is from the vessel master: they are saved on the voyage. */
export interface VoyageDates { polEta: string; polEtd: string; podEta: string }

/**
 * RKS booking edit mode (Phase 3). The booking's details are read-only until Documentation or an Admin presses Edit; every
 * field then opens at once, Save writes ONE change (one audit row with old and new values) and Cancel discards. Everyone else
 * sees the booking read-only, and the database refuses their change even by a direct request.
 */
interface Ctx {
  shipment: FfShipment
  editing: boolean
  canEdit: boolean
  /** 1016: RKS, where only an Admin changes a closed booking (the read-only note says so). */
  rksClosedNote: boolean
  /** The value shown: the draft's while editing, the saved one otherwise. */
  val: <K extends keyof FfShipment>(k: K) => FfShipment[K]
  set: (patch: Partial<FfShipment>) => void
  busy: boolean
  msg: string
  /** Key fields with an open Booking change request: column -> requested value. */
  pending: Record<string, unknown>
  /** Ameya 21 Dec: dates typed for a master voyage, or null when untouched. The main Save writes them to the voyage too. */
  voyageDates: VoyageDates | null
  setVoyageDates: (d: VoyageDates | null) => void
  startEdit: () => void
  cancel: () => void
  save: () => void
}
const EditCtx = createContext<Ctx | null>(null)
export const useRksEdit = () => {
  const c = useContext(EditCtx)
  if (!c) throw new Error('useRksEdit outside RksEditProvider')
  return c
}

/** What has already been issued on this job (a Tax Invoice or a released BL), or '' when nothing has. */
async function issuedDocuments(ffId: string): Promise<string> {
  const parts: string[] = []
  const { data: inv } = await supabase.from('invoices').select('doc_kind, status, locked_at').eq('ff_shipment_id', ffId)
  const issued = ((inv as { doc_kind: string | null; status: string; locked_at: string | null }[] | null) ?? []).filter((r) => r.locked_at || !['Draft', 'Cancelled', 'Rejected'].includes(r.status))
  const tax = issued.filter((r) => (r.doc_kind ?? '').toLowerCase().includes('tax')).length
  if (tax) parts.push(`${tax} Tax Invoice${tax === 1 ? ' is' : 's are'} issued`)
  else if (issued.length) parts.push(`${issued.length} invoice document${issued.length === 1 ? ' is' : 's are'} issued`)
  const { data: gate } = await supabase.rpc('ff_edit_gate', { p_ff: ffId })
  if (gate === 'released') parts.push('the BL is released')
  return parts.length ? `On this booking ${parts.join(' and ')}.` : ''
}

/** Why Mode can no longer change ('' when it still can): a Tax Invoice issued, or the BL released (Siddharth, 7 Dec). */
async function modeLock(ffId: string): Promise<string> {
  const { data: inv } = await supabase.from('invoices').select('doc_kind, status, locked_at').eq('ff_shipment_id', ffId)
  const tax = ((inv as { doc_kind: string | null; status: string; locked_at: string | null }[] | null) ?? [])
    .some((r) => (r.doc_kind ?? '').toLowerCase().includes('tax') && (r.locked_at || !['Draft', 'Cancelled', 'Rejected'].includes(r.status)))
  if (tax) return 'a Tax Invoice is issued on this booking.'
  const { data: gate } = await supabase.rpc('ff_edit_gate', { p_ff: ffId })
  return gate === 'released' ? 'the BL is released.' : ''
}

const MODES = ['Sea FCL', 'Sea LCL', 'Air'] // what the server allows on RKS (0185)

const toColumn = (k: string) => k.replace(/([A-Z])/g, '_$1').toLowerCase()
const DATE_FIELDS = new Set(['polEta', 'polEtd', 'podEta'])

export function RksEditProvider({ shipment, children }: { shipment: FfShipment; children: ReactNode }) {
  const user = useCurrentUser()
  // 7 Dec (Phase 35): a closed booking is read-only for everyone until an Admin opens it (the server refuses too).
  // 1016 (Ameya, 14 Dec): on RKS an Admin can change a closed booking without opening it; staff cannot.
  const rksCo = useFfKind() === 'rks' // 1020: Kinetic freight follows the RKS booking rules
  const rks1 = useFfKind() === 'rks'
  // F145: what the booking and its voyage said when Edit was pressed, so a change somebody else saved meanwhile is noticed
  const opened = useRef<{ version: number | null; seen: FfShipment; voyage: { id: string; dates: Record<string, string | null> } | null } | null>(null)
  const noteOpened = async () => {
    opened.current = null
    if (!rks1 || !shipment.dbId) return
    const [{ data: s }, { data: v }] = await Promise.all([
      supabase.from('ff_shipments').select('version').eq('id', shipment.dbId).maybeSingle(),
      shipment.voyageId ? supabase.from('vessel_voyages').select('id, pol_eta, pol_etd, pod_eta').eq('id', shipment.voyageId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const day = (x: unknown) => (x ? String(x).slice(0, 10) : null)
    // the page was older than the database when Edit was pressed: show today's values first, so nobody edits over a change he never saw
    let seen = shipment
    if (s && seen.rowVersion != null && Number((s as { version?: number }).version) !== seen.rowVersion) {
      await refreshFfShipment(shipment.dbId)
      seen = useDataStore.getState().ffShipments.find((x) => x.dbId === shipment.dbId) ?? shipment
    }
    opened.current = { version: seen.rowVersion ?? null, seen, voyage: v ? { id: v.id, dates: { pol_eta: day(v.pol_eta), pol_etd: day(v.pol_etd), pod_eta: day(v.pod_eta) } } : null }
  }
  const rksAdmin = rksCo && String(user?.role) === 'admin'
  const sailing = useSailingDates() // F171: a sailing's dates are changed in one place, for this booking or for all bookings with the vessel
  const access = useAccess()
  // F73: Edit shows only to someone who may change the booking (the database refused the rest after they had typed)
  const canEdit = ['admin', 'staff', 'documentation', 'ops', 'sales'].includes(String(user?.role)) && (!rksCo || access.can('rb.shipment.use')) && !bookingLockedFor(shipment, rksAdmin)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Partial<FfShipment>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [voyageDates, setVoyageDates] = useState<VoyageDates | null>(null)
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments), refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [pending, setPending] = useState<Record<string, unknown>>({})
  useEffect(() => {
    if (!shipment.dbId) return
    let live = true
    void supabase.from('approvals').select('payload').eq('entity_type', 'booking_change').eq('entity_id', shipment.dbId).eq('status', 'Pending').then(({ data }) => {
      if (!live) return
      const m: Record<string, unknown> = {}
      for (const r of (data as { payload: { new?: Record<string, unknown> } | null }[] | null) ?? []) Object.assign(m, r.payload?.new ?? {})
      setPending(m)
    })
    return () => { live = false }
  }, [shipment.dbId, editing])

  const val = <K extends keyof FfShipment>(k: K): FfShipment[K] => (editing && k in draft ? (draft[k] as FfShipment[K]) : shipment[k])
  const set = (patch: Partial<FfShipment>) => setDraft((d) => ({ ...d, ...patch }))

  // a menu item, a link or Back asks before what was typed goes (lib/leaveGuard); a value typed back to what it was is no change
  const same = (a: unknown, b: unknown) => (a ?? '') === (b ?? '')
  useLeaveGuard(editing && (!!voyageDates || Object.entries(draft).some(([k, v]) => !same(typeof v === 'string' ? v.trim() : v, (shipment as unknown as Record<string, unknown>)[k]))), 'You have unsaved changes on this booking. Leave and discard them?')

  const save = async () => {
    if (!shipment.dbId) return
    if (badDateLeft()) { setMsg(BAD_DATE); return }
    const patch: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(draft)) {
      const before = (shipment as unknown as Record<string, unknown>)[k] ?? null
      // 153: every text value is saved without spaces at the start or end (a value of only spaces is saved as empty)
      const trimmed = typeof v === 'string' ? v.trim() : v
      const after = trimmed === '' ? null : trimmed
      if ((before ?? null) === (after ?? null)) continue
      patch[toColumn(k)] = DATE_FIELDS.has(k) && after ? after : after
    }
    // Ameya 21 Dec: "when i press save above it should also save dates with this voyage". Dates typed for a master voyage go to
    // the voyage with set_voyage_dates, the same call as the "Save dates to the voyage" button (every booking on it follows, logged).
    const saveVoyageId = (val('voyageId') ?? null) as string | null
    const day = (x: unknown) => String(x ?? '').slice(0, 10)
    const dateChange = saveVoyageId && voyageDates
      && (day(voyageDates.polEta) !== day(val('polEta')) || day(voyageDates.polEtd) !== day(val('polEtd')) || day(voyageDates.podEta) !== day(val('podEta')))
      ? voyageDates : null
    if (Object.keys(patch).length === 0 && !dateChange) { setEditing(false); setDraft({}); setVoyageDates(null); return }
    // Switching Import/Export changes which lifecycle list the booking follows: ask first. Ticks that do not exist in the other list
    // stay as history and no longer count.
    if ('booking_type' in patch && shipment.bookingType && patch.booking_type !== shipment.bookingType) {
      const ok = window.confirm(`Change this booking from ${shipment.bookingType} to ${String(patch.booking_type ?? 'nothing')}?

It will follow the ${String(patch.booking_type ?? '')} lifecycle list. Steps already ticked on the ${shipment.bookingType} list are kept as history but no longer count.`)
      if (!ok) return
    }
    // 7 Dec (Phase 5): Mode can be changed only until a Tax Invoice is issued or the BL is released; the server refuses it too.
    if ('mode' in patch && patch.mode !== shipment.mode) {
      if (!patch.mode) { setMsg('Mode cannot be empty.'); return }
      const lock = await modeLock(shipment.dbId)
      if (lock) { setMsg(`Mode is locked: ${lock}`); return }
      const fromSea = laneKindOf(shipment.mode) === 'sea'
      const toSea = laneKindOf(String(patch.mode)) === 'sea'
      const ok = window.confirm(`Change Mode from ${shipment.mode || 'not set'} to ${String(patch.mode)}?${fromSea && !toSea ? '\n\nThe container rows and vessel details belong to a sea booking and stop applying.' : ''}

The change is kept in the booking history.`)
      if (!ok) return
    }
    // F119: dates that cannot be true are refused here in the same words as the database (SQL 3323), and a date that moves more than 21 days is asked once,
    // naming the other bookings on the voyage that take it too.
    {
      const before = { polEta: shipment.polEta, polEtd: shipment.polEtd, podEta: shipment.podEta }
      const after = dateChange ?? { polEta: val('polEta') as string | null, polEtd: val('polEtd') as string | null, podEta: val('podEta') as string | null }
      const sailMoved = String(before.polEtd ?? '').slice(0, 10) !== String(after.polEtd ?? '').slice(0, 10) || String(before.podEta ?? '').slice(0, 10) !== String(after.podEta ?? '').slice(0, 10)
      const wrong = dateProblem(before, after, todayIst()) ?? (rks1 && sailMoved ? transitProblem(after.polEtd, after.podEta) : null) ?? ('number_of_containers' in patch ? countProblem(patch.number_of_containers as string) : null)
      if (wrong) { setMsg(`Not saved: ${wrong}`); return }
      const moved = rks1 && dateChange ? [] : bigMoves(before, after) // at RKS the sailing dates window says it, with the bookings
      if (moved.length) {
        const { data: others } = dateChange && saveVoyageId
          ? await supabase.from('ff_shipments').select('ref').eq('voyage_id', saveVoyageId).is('deleted_at', null).is('closed_at', null).neq('id', shipment.dbId).order('ref')
          : { data: [] }
        const refs = ((others as { ref: string }[] | null) ?? []).map((x) => x.ref)
        if (!window.confirm(`Are you sure? ${moved.join(', ')}.${refs.length ? `\n\nThe same voyage is on ${refs.length === 1 ? 'one more booking' : `${refs.length} more bookings`}, which will change too: ${refs.join(', ')}.` : ''}`)) return
      }
    }
    // Redesign rule: POD can never equal POL.
    {
      const polId = 'port_of_loading_id' in patch ? patch.port_of_loading_id : shipment.portOfLoadingId
      const podId = 'destination_port_id' in patch ? patch.destination_port_id : shipment.destinationPortId
      const polName = String(('port_of_loading' in patch ? patch.port_of_loading : shipment.portOfLoading) ?? '').trim().toLowerCase()
      const podName = String(('destination' in patch ? patch.destination : shipment.destination) ?? '').trim().toLowerCase()
      if ((polId && podId && polId === podId) || (polName && podName && polName === podName)) { setMsg('Not saved: POD cannot be the same as POL. Pick another POD.'); return }
      // 44: POL must match the origin (port of receipt). A POL change (Admin or, since 0837, RKS staff) takes the origin with it when the two were the same;
      // an origin set by hand to another port than the POL is refused.
      const oldOrigin = String(shipment.origin ?? '').trim().toLowerCase()
      const oldPol = String(shipment.portOfLoading ?? '').trim().toLowerCase()
      if ('port_of_loading' in patch && !('origin' in patch) && (!oldOrigin || oldOrigin === oldPol)) {
        patch.origin = patch.port_of_loading
        if ('port_of_loading_id' in patch) patch.origin_port_id = patch.port_of_loading_id
      }
      if ('origin' in patch) {
        const originName = String(patch.origin ?? '').trim().toLowerCase()
        const originId = 'origin_port_id' in patch ? patch.origin_port_id : shipment.originPortId
        const sameAsPol = (originId && polId && originId === polId) || originName === polName
        if (originName && polName && !sameAsPol) { setMsg('Not saved: POL must match the origin (port of receipt). Set both to the same port.'); return }
      }
    }
    // F145: the values the database refuses too (SQL 3317), said before anything is saved
    if (rks1 && ('fpod' in patch || 'port_of_loading' in patch)) {
      const fpod = String(('fpod' in patch ? patch.fpod : shipment.fpod) ?? '').trim().toLowerCase(), pol = String(('port_of_loading' in patch ? patch.port_of_loading : shipment.portOfLoading) ?? '').trim().toLowerCase()
      if (fpod && fpod === pol) { setMsg('Not saved: FPOD cannot be the same as POL. Pick another FPOD.'); return }
    }
    // F64: the net weight is inside the gross weight (SQL 3390 refuses the same)
    if (rks1 && ('net_weight_kg' in patch || 'gross_weight_kg' in patch)) {
      const over = netOverGross('net_weight_kg' in patch ? patch.net_weight_kg : shipment.netWeightKg, 'gross_weight_kg' in patch ? patch.gross_weight_kg : shipment.grossWeightKg)
      if (over) { setMsg(`Not saved: ${over}`); return }
    }
    if (rks1 && patch.packages) { const p = packagesProblem(patch.packages as string, true); if (p) { setMsg(`Not saved: ${p}`); return } }
    if (rks1 && patch.volume_m3 != null && Number(patch.volume_m3) < 0) { setMsg('Not saved: the volume cannot be less than zero.'); return }
    if (rks1 && patch.free_days != null && !(Number(patch.free_days) >= 0 && Number(patch.free_days) <= 120)) { setMsg('Not saved: free days must be from 0 to 120.'); return }
    // Spec A5: only the commodity is required.
    if ('commodity' in patch && !patch.commodity && !shipment.isConsolParent) { setMsg('Required: commodity.'); return }
    if ('net_weight_kg' in patch && patch.net_weight_kg != null) {
      const problem = netWeightProblem(Number(patch.net_weight_kg))
      if (problem) { setMsg(problem); return }
    }
    // A10: MBL and HBL are upper case with no spaces; the server refuses a duplicate and names the other booking.
    for (const k of ['mbl_no', 'hbl_no', 'agent_booking_no'] as const) if (typeof patch[k] === 'string') patch[k] = upperRef(patch[k] as string)
    // D2: after the HBL draft is approved a printed field needs a reason; after it is released, an Admin's approval as well
    const PRINT = ['consignee', 'notify_party', 'origin', 'port_of_loading', 'destination', 'vessel_name', 'voyage_no']
    if (PRINT.some((k) => k in patch)) {
      const { data: gate } = await supabase.rpc('ff_edit_gate', { p_ff: shipment.dbId })
      if (gate === 'released' || gate === 'draft approved') {
        const why = await askText(gate === 'released' ? 'The HBL is released. The change and its reason are logged.' : 'The HBL draft is approved.', { label: gate === 'released' ? 'Reason for the change' : 'Reason for changing what prints on it', okLabel: 'Save' })
        if (!why) { setMsg('Not saved: a reason is required.'); return }
        patch.edit_reason = why
      }
    }
    // Days of credit is whole days 0 to 60 and is never empty (the column is not null).
    if ('days_of_credit' in patch) {
      const d = Number(patch.days_of_credit ?? 0)
      if (!Number.isInteger(d) || d < 0 || d > 60) { setMsg('Days of credit must be a whole number from 0 to 60.'); return }
      patch.days_of_credit = d
    }
    // Issued documents are snapshots: changing the booking does not change them. Say so before saving (Ameya, 6 Dec 2026).
    const issued = await issuedDocuments(shipment.dbId)
    if (issued) {
      const ok = window.confirm(`${issued}

Issued invoices/BLs are not changed. Raise a credit/debit note or re-issue if needed.

Save these changes?`)
      if (!ok) return
    }
    // A financially closed booking can still be corrected by an Admin, but the reason goes in the audit trail.
    if (shipment.lcClosed && !('edit_reason' in patch)) {
      const why = await askText('This booking is financially closed.', { label: 'Reason for changing it (kept in the audit trail)', okLabel: 'Save' })
      if (!why) { setMsg('Not saved: a reason is required for a closed booking.'); return }
      patch.edit_reason = why
    }
    // F145: somebody else saved this booking since Edit was pressed. Only the fields being changed here matter; the person sees the other value and decides.
    if (rks1 && Object.keys(patch).length && opened.current?.version != null) {
      const keys = Object.keys(patch).filter((k) => k !== 'edit_reason')
      const { data: cur } = await supabase.from('ff_shipments').select(['version', ...keys].join(', ')).eq('id', shipment.dbId).maybeSingle()
      const row = cur as Record<string, unknown> | null
      if (row && Number(row.version) !== opened.current.version) {
        const clash = clashes(keys, (k) => (opened.current!.seen as unknown as Record<string, unknown>)[k.replace(/_([a-z0-9])/g, (_, x: string) => x.toUpperCase())], row, patch)
        if (clash.length && !window.confirm(`Somebody else changed this booking while you were editing:\n\n${clash.map((c) => `${c.label}: now ${c.now}, you have ${c.mine}`).join('\n')}\n\nSave yours over it?`)) { setMsg('Not saved. Press Cancel to see the new values.'); return }
      }
    }
    // M5 (Siddharth 184, 129): RKS staff change booking party, POL, POD, Import/Export, Incoterm and line directly; no approval (0837).
    setBusy(true)
    setMsg('')
    let error: { message: string } | null = null
    // F171: no voyage from the vessel list, so it is asked against the bookings with the same vessel and voyage typed
    if (rks1 && !saveVoyageId && !('voyage_id' in patch) && (['pol_eta', 'pol_etd', 'pod_eta'] as const).some((k) => k in patch && day({ pol_eta: shipment.polEta, pol_etd: shipment.polEtd, pod_eta: shipment.podEta }[k]))) {
      const at = (k: 'pol_eta' | 'pol_etd' | 'pod_eta', was: unknown) => (k in patch ? day(patch[k]) : day(was))
      setBusy(false)
      const moved = await sailing.askSailing({
        voyageId: null, voyageName: '', ff: { id: shipment.dbId, ref: shipment.ref }, now: { polEta: day(shipment.polEta), polEtd: day(shipment.polEtd), podEta: day(shipment.podEta) },
        typed: { polEta: at('pol_eta', shipment.polEta), polEtd: at('pol_etd', shipment.polEtd), podEta: at('pod_eta', shipment.podEta) },
      })
      if (moved === null) { setMsg('Not saved.'); return }
      for (const k of ['pol_eta', 'pol_etd', 'pod_eta']) delete patch[k]
      setBusy(true)
    }
    if (Object.keys(patch).filter((k) => k !== 'edit_reason').length) {
      let res = await supabase.from('ff_shipments').update(patch).eq('id', shipment.dbId).select('id')
      if (res.error && /has an invoice.*reason/i.test(res.error.message)) {
        const why = await askText('This booking has an invoice.', { label: 'Reason for changing a key field', okLabel: 'Save' })
        if (why) res = await supabase.from('ff_shipments').update({ ...patch, edit_reason: why }).eq('id', shipment.dbId).select('id')
      }
      error = res.error ?? (res.data?.length ? null : { message: 'You may not have access to change this booking.' }) // no row written is not a save
    }
    if (error) { setBusy(false); setMsg(`Nothing was saved. ${error.message}`); return }
    // The voyage dates go straight after the booking's change, so the save confirmation counts both writes as one Save.
    let datesProblem = '', movedTo = 0
    if (dateChange && saveVoyageId && rks1) {
      setBusy(false)
      const was = opened.current?.voyage?.id === saveVoyageId ? opened.current.voyage.dates : null
      const moved = await sailing.askSailing({
        voyageId: saveVoyageId, voyageName: [val('vesselName'), val('voyageNo')].filter(Boolean).join(' '), ff: { id: shipment.dbId, ref: shipment.ref },
        now: { polEta: day(val('polEta')), polEtd: day(val('polEtd')), podEta: day(val('podEta')) },
        onVoyage: was ? { polEta: was.pol_eta ?? '', polEtd: was.pol_etd ?? '', podEta: was.pod_eta ?? '' } : await voyageNow(saveVoyageId), typed: dateChange,
      })
      movedTo = moved ?? 0
      if (moved === null) datesProblem = `${Object.keys(patch).length ? 'The booking is saved. ' : ''}The sailing dates were not changed.`
    } else if (dateChange && saveVoyageId) {
      const bookingSaved = Object.keys(patch).length > 0
      const dates = { p_voyage: saveVoyageId, p_pol_eta: dateChange.polEta || null, p_pol_etd: dateChange.polEtd || null, p_pod_eta: dateChange.podEta || null }
      const seen = rks1 && opened.current?.voyage?.id === saveVoyageId ? opened.current.voyage.dates : null
      const { error: dErr } = seen ? await supabase.rpc('set_voyage_dates_seen', { ...dates, p_seen: seen }) : await supabase.rpc('set_voyage_dates', dates)
      if (dErr) {
        // the confirmation shows the red "Not saved: reason" for this refused write
        datesProblem = `${bookingSaved ? 'The booking is saved, but the' : 'The'} voyage dates were not saved: ${dErr.message}`
      } else {
        // bug 39: a pending voyage may only queue the change for approval, so read it back before saying Saved
        const { data: back } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', saveVoyageId).maybeSingle()
        if (back && !(day(back.pol_eta) === day(dateChange.polEta) && day(back.pol_etd) === day(dateChange.polEtd) && day(back.pod_eta) === day(dateChange.podEta))) {
          datesProblem = `${bookingSaved ? 'The booking is saved, but the new voyage dates are' : 'The new voyage dates are'} not saved yet: this voyage is waiting for an Admin, so they need approval first. Ask an Admin to approve it in Approvals.`
          toastError(`Not saved: ${datesProblem}`) // its own message, so the confirmation does not also say Saved
        }
      }
    }
    setBusy(false)
    await (dateChange ? fetchFfShipments() : refreshFfShipment(shipment.dbId)) // new voyage dates reach every booking on it
    setDraft({})
    if (datesProblem) { setMsg(datesProblem); return } // stays in edit with the typed dates, so Save can be pressed again
    setEditing(false)
    setVoyageDates(null)
    setMsg(!dateChange ? 'Saved.' : rks1 ? (movedTo > 1 ? `Saved. ${movedTo} bookings with this vessel show the new dates.` : 'Saved.') : 'Saved. The new dates are on the voyage, and every booking on it now shows them.')
  }

  const value: Ctx = {
    shipment, editing, canEdit, rksClosedNote: rksCo, val, set, busy, msg, pending, voyageDates, setVoyageDates,
    startEdit: () => { void noteOpened(); setDraft({}); setVoyageDates(null); setMsg(''); setEditing(true) },
    cancel: () => { setEditing(false); setDraft({}); setVoyageDates(null); setMsg('') },
    save: () => void save(),
  }
  return <EditCtx.Provider value={value}>{children}{sailing.node}</EditCtx.Provider>
}

/** The Edit / Save / Cancel controls, drawn in the page header. A booking is never deleted: it is put on hold or cancelled instead. */
export function RksEditBar(_props: { shipment: FfShipment }) {
  const c = useRksEdit()
  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {c.canEdit && !c.editing && <Button size="sm" variant="secondary" onClick={c.startEdit}><Pencil size={13} /> Edit</Button>}
        {c.editing && (
          <>
            <Button size="sm" disabled={c.busy} onClick={c.save}>{c.busy ? 'Saving…' : 'Save'}</Button>
            <Button size="sm" variant="ghost" onClick={c.cancel}>Cancel</Button>
          </>
        )}
      </div>
      {!c.canEdit && (!c.rksClosedNote || bookingLocked(c.shipment)) && <p className="text-[11px] text-muted">{bookingLocked(c.shipment) ? (c.rksClosedNote ? 'Closed. Only an Admin can change it.' : 'Closed: read-only.') : 'Read-only for your role.'}</p>}
      {c.msg && <p className="max-w-xs text-right text-[11px] text-muted">{c.msg}</p>}
    </div>
  )
}

/* ── field helpers: read-only pill, or an input while editing ── */

function Box({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
      <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
      {children}
    </div>
  )
}

/** Shows "Change pending" beside the old value while a Booking change request for this column is open. */
function Pend({ col, children }: { col: string; children: ReactNode }) {
  const c = useRksEdit()
  const has = !c.editing && col in c.pending
  if (!has) return <>{children}</>
  const to = c.pending[col]
  return (
    <div className="rounded-btn ring-1 ring-wa/50">
      {children}
      <p className="px-3 pb-1.5 text-[11px] font-medium text-wa">Change pending Admin approval{typeof to === 'string' && to ? ` → ${to}` : ''}</p>
    </div>
  )
}

export function TextF({ label, k, type, upper, max, dup }: { label: string; k: keyof FfShipment; type?: 'text' | 'date' | 'number'; /** Upper case with no spaces (MBL, HBL, agent booking no.) */ upper?: boolean; max?: number; /** Warn when another booking has the same number */ dup?: 'mbl' | 'hbl' }) {
  const c = useRksEdit()
  const [other, setOther] = useState('')
  const raw = c.val(k)
  const value = raw == null ? '' : String(raw)
  if (!c.editing) return <Pend col={toColumn(String(k))}><FieldPill label={label} value={type === 'date' ? fmtDate(value) : value} /></Pend>
  return (
    <Box label={label}>
      <TextInput
        type={type ?? 'text'}
        maxLength={max}
        value={type === 'date' ? value.slice(0, 10) : value}
        onChange={(e) => { setOther(''); c.set({ [k]: upper ? upperRef(e.target.value) : e.target.value } as Partial<FfShipment>) }}
        onBlur={() => { if (dup && value) void supabase.rpc('ff_duplicate_ref', { p_kind: dup, p_value: value, p_exclude: c.shipment.dbId }).then(({ data }) => setOther(typeof data === 'string' ? data : '')) }}
      />
      {/* N7: the same words as the container number warning; Save is refused on an ongoing booking once 0901 is applied */}
      {other && <p className="mt-0.5 text-[11px] font-medium text-wa" role="status">{dup === 'mbl' ? 'MBL' : 'HBL'} no. {value} is also on the booking {other}.</p>}
      {max ? <p className="mt-0.5 text-right text-[10px] text-muted">{value.length}/{max}</p> : null}
    </Box>
  )
}

/** Incoterm: a pick from the Incoterms master, never typed freely. */
export function IncotermF() {
  const options = useIncoterms()
  const c = useRksEdit()
  const cur = String(c.val('incoterm') ?? '')
  return <SelectF label="Incoterm" k="incoterm" options={cur && !options.includes(cur) ? [cur, ...options] : options} blank="" />
}

export function SelectF({ label, k, options, blank, noBlank }: { label: string; k: keyof FfShipment; options: string[]; blank?: string; /** a field the booking can never be without (Mode: sea or air decides the whole form) */ noBlank?: boolean }) {
  const c = useRksEdit()
  const value = String(c.val(k) ?? '')
  if (!c.editing) return <Pend col={toColumn(String(k))}><FieldPill label={label} value={value} /></Pend>
  return (
    <Box label={label}>
      <Select value={value} onChange={(e) => c.set({ [k]: e.target.value || null } as Partial<FfShipment>)}>
        {/* 15 Dec (Siddharth): every dropdown can go back to blank (saved as empty); a field the save needs is flagged by the save check */}
        {!noBlank && <option value="">{blank || 'Not set'}</option>}
        {options.map((o) => <option key={o}>{o}</option>)}
      </Select>
    </Box>
  )
}

/** 7 Dec (Phase 6): the vessel is picked from the vessel master and the voyage from that vessel's voyages. Each voyage holds one POL and one POD
 *  with their dates, so POL ETA, POL ETD and POD ETA come from the voyage and are not typed on the booking; a change in the master reaches the
 *  booking (0232).
 *  Ameya 20 Dec: the voyage is never typed freely. It is picked from the vessel's voyages or added in a pop-up (VoyagePick), and a vessel
 *  added to master from here opens that pop-up next. Bookings on the same voyage share its dates ("match the dates for eta and etds"). */
export function VesselVoyageF() {
  const c = useRksEdit()
  const rksOnly = useFfKind() === 'rks'
  const vesselId = (c.val('vesselId') ?? null) as string | null
  const voyageId = (c.val('voyageId') ?? null) as string | null
  const vesselName = String(c.val('vesselName') ?? '')
  const { rows: voyages, loaded, reload } = useVesselVoyages(vesselId)
  const route: RouteHint = { pol: String(c.val('portOfLoading') ?? ''), polId: (c.val('portOfLoadingId') ?? null) as string | null, pod: String(c.val('destination') ?? ''), podId: (c.val('destinationPortId') ?? null) as string | null }
  const [modal, setModal] = useState<{ vesselId: string; vesselName: string } | null>(null)
  const [msg, setMsg] = useState('')
  const pickVoyage = (v: VoyageRow | null) => {
    c.set({ voyageId: v?.id ?? null, voyageNo: v?.voyage ?? '', polEta: v?.pol_eta ?? '', polEtd: v?.pol_etd ?? '', podEta: v?.pod_eta ?? '' } as Partial<FfShipment>)
    c.setVoyageDates(null) // the picked voyage's own dates show; nothing typed is carried over
    setMsg(v && v.bookings ? `This booking now shows the dates of voyage ${v.voyage}, the same as the other ${v.bookings} booking${v.bookings === 1 ? '' : 's'} on it.` : '')
  }
  const openModal = (id: string | null = vesselId, name = vesselName) => { if (id) setModal({ vesselId: id, vesselName: name }) }
  const start = draftFromBooking({
    voyage: voyageId ? '' : String(c.val('voyageNo') ?? ''), pol: route.pol, polId: route.polId, pod: route.pod, podId: route.podId,
    polEta: String(c.val('polEta') ?? ''), polEtd: String(c.val('polEtd') ?? ''), podEta: String(c.val('podEta') ?? ''),
  })
  const fromMaster = !!voyageId
  // Editing the three dates on a booking that uses a master voyage changes that voyage (every booking on it follows) and is logged on the voyage and on each booking.
  // Ameya 21 Dec: the typed dates are kept on the edit (c.voyageDates), so the main Save at the top saves them to the voyage as well.
  const [dateBusy, setDateBusy] = useState(false)
  const curDates = { polEta: String(c.val('polEta') ?? '').slice(0, 10), polEtd: String(c.val('polEtd') ?? '').slice(0, 10), podEta: String(c.val('podEta') ?? '').slice(0, 10) }
  const dateDraft = c.voyageDates ?? curDates
  const setDateDraft = (f: (d: VoyageDates) => VoyageDates) => c.setVoyageDates(f(dateDraft))
  const datesChanged = dateDraft.polEta !== curDates.polEta || dateDraft.polEtd !== curDates.polEtd || dateDraft.podEta !== curDates.podEta
  const saveDates = async () => {
    if (!voyageId) return
    const wrong = dateProblem(curDates, dateDraft, todayIst()), moved = bigMoves(curDates, dateDraft)
    if (wrong) { setMsg(`Not saved: ${wrong}`); return }
    if (moved.length && !window.confirm(`Are you sure? ${moved.join(', ')}. Every booking on this voyage takes the new dates.`)) return
    setDateBusy(true)
    const { error } = await supabase.rpc('set_voyage_dates', { p_voyage: voyageId, p_pol_eta: dateDraft.polEta || null, p_pol_etd: dateDraft.polEtd || null, p_pod_eta: dateDraft.podEta || null })
    setDateBusy(false)
    if (error) { setMsg(error.message); return }
    // bug 39: a pending voyage may only queue the change for approval, so read it back before saying Saved
    const { data: back } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', voyageId).maybeSingle()
    const same = (x: string | null | undefined, y: string) => String(x ?? '').slice(0, 10) === String(y ?? '').slice(0, 10)
    if (back && !(same(back.pol_eta as string | null, dateDraft.polEta) && same(back.pol_etd as string | null, dateDraft.polEtd) && same(back.pod_eta as string | null, dateDraft.podEta))) {
      setMsg('Not saved yet: this voyage is waiting for an Admin, so the new dates need approval first. Ask an Admin to approve it in Approvals.')
      return
    }
    setMsg('Dates saved on the voyage. Every booking on this voyage now shows them.')
    c.set({ polEta: dateDraft.polEta, polEtd: dateDraft.polEtd, podEta: dateDraft.podEta } as Partial<FfShipment>)
    c.setVoyageDates(null)
    reload()
  }
  const picked = voyages.find((v) => v.id === voyageId)
  const others = picked?.bookings ? picked.bookings - 1 : 0
  const note = fromMaster
    ? rksOnly ? (others > 0 ? <p className="col-span-full -mt-1 text-[11px] text-muted">{others === 1 ? 'One other booking is' : `${others} other bookings are`} on this vessel and voyage.{c.editing ? ' Save asks whether new dates are for this booking or for all of them.' : ''}</p> : null)
    : <p className="col-span-full -mt-1 text-[11px] text-muted">POL ETA, POL ETD and POD ETA belong to the voyage in the vessel master{others > 0 ? `, and ${others} other booking${others === 1 ? '' : 's'} on it show${others === 1 ? 's' : ''} the same dates` : ''}. {c.editing ? 'Change them here and press Save at the top (or Save dates to the voyage): every booking on this voyage shows the new dates, and the change is logged on the voyage and on each booking.' : 'Edit the booking to change them.'}</p>
    : c.editing && vesselId ? <p className="col-span-full -mt-1 text-[11px] text-muted">Pick or add the voyage so these dates are kept on the voyage and shared with every booking on it.</p> : null
  if (!c.editing) {
    return (
      <>
        <Pend col="vessel_name"><FieldPill label="Vessel name" value={vesselName} /></Pend>
        <FieldPill label="Voyage" value={String(c.val('voyageNo') ?? '')} />
        <span />
        <FieldPill label="POL ETA" value={fmtDate(String(c.val('polEta') ?? ''))} />
        <FieldPill label="POL ETD" value={fmtDate(String(c.val('polEtd') ?? ''))} />
        <FieldPill label="POD ETA" value={fmtDate(String(c.val('podEta') ?? ''))} />
        {note}
      </>
    )
  }
  return (
    <>
      <Box label="Vessel name">
        <MasterPicker
          master="vessel"
          value={vesselName}
          onPick={(p) => { c.set({ vesselName: p.name, vesselId: p.id, voyageId: null, voyageNo: '' } as Partial<FfShipment>); setMsg('') }}
          onClear={() => c.set({ vesselName: null, vesselId: null, voyageId: null, voyageNo: '' } as unknown as Partial<FfShipment>)}
          // a vessel just added to master: add its voyage next, in the same pop-up
          onAdded={(p) => openModal(p.id, p.name)}
        />
      </Box>
      <Box label="Voyage">
        <VoyageSelect vesselId={vesselId} voyageId={voyageId} typed={String(c.val('voyageNo') ?? '')} route={route} rows={voyages} loaded={loaded} onPick={pickVoyage} onAdd={() => openModal()} />
      </Box>
      <span />
      {fromMaster ? (
        <>
          <Box label="POL ETA"><TextInput type="date" value={dateDraft.polEta} onChange={(e) => setDateDraft((d) => ({ ...d, polEta: e.target.value }))} /></Box>
          <Box label="POL ETD"><TextInput type="date" value={dateDraft.polEtd} onChange={(e) => setDateDraft((d) => ({ ...d, polEtd: e.target.value }))} /></Box>
          <Box label="POD ETA"><TextInput type="date" value={dateDraft.podEta} onChange={(e) => setDateDraft((d) => ({ ...d, podEta: e.target.value }))} /></Box>
          {datesChanged && !rksOnly && <div className="col-span-full"><Button size="sm" disabled={dateBusy} onClick={() => void saveDates()}>{dateBusy ? 'Saving…' : 'Save dates to the voyage'}</Button></div>}
        </>
      ) : (
        <>
          <TextF label="POL ETA" k="polEta" type="date" />
          <TextF label="POL ETD" k="polEtd" type="date" />
          <TextF label="POD ETA" k="podEta" type="date" />
        </>
      )}
      {note}
      {msg && <p className="col-span-full text-[11px] text-heading">{msg}</p>}
      <VoyageModal
        open={!!modal}
        vesselId={modal?.vesselId ?? null}
        vesselName={modal?.vesselName ?? ''}
        start={start}
        existing={modal?.vesselId === vesselId ? voyages : []}
        onClose={() => setModal(null)}
        onSaved={(v) => { setModal(null); reload(); pickVoyage(v); setMsg(`Voyage ${v.voyage} is saved to ${modal?.vesselName || 'the vessel'} in master data and picked.`) }}
      />
    </>
  )
}

/** A master-backed field. `nameKey` holds the name, `idKey` the master row's id (null while pending approval). */
export function MasterF({ label, master, nameKey, idKey, error, clearOnChange }: { label: string; master: MasterKey; nameKey: keyof FfShipment; idKey?: keyof FfShipment; /** A problem shown under the box while editing (Save refuses it too) */ error?: string; /** A field emptied when another master row is picked (the POD's terminal) */ clearOnChange?: keyof FfShipment }) {
  const c = useRksEdit()
  const name = String(c.val(nameKey) ?? '')
  // 18 Dec tidy-up (Kinetic): a package type shows its name beside the code ("PX – Pallets"); RKS keeps the code alone
  const kl = useCompanyKind() === 'kinetic'
  if (!c.editing) return <Pend col={toColumn(String(nameKey))}><FieldPill label={label} value={kl && master === 'package_type' ? packageLabel(name) : name} /></Pend>
  return (
    <Box label={label}>
      <MasterPicker
        master={master}
        value={name}
        onPick={(p) => c.set({ [nameKey]: p.name, ...(idKey ? { [idKey]: p.id } : {}), ...(clearOnChange && idKey && p.id !== c.val(idKey) ? { [clearOnChange]: '' } : {}) } as Partial<FfShipment>)}
        onClear={() => c.set({ [nameKey]: null, ...(idKey ? { [idKey]: null } : {}), ...(clearOnChange ? { [clearOnChange]: '' } : {}) } as unknown as Partial<FfShipment>)}
      />
      {error && <p className="mt-1 text-[11px] font-medium text-er" role="alert">{error}</p>}
    </Box>
  )
}

/** January change 12 (SQL 4095): a CFS is chosen only where the final port is Nhava Sheva, and only when the customer wants it. At another port it is not ours to decide, so there is no box. */
export function CfsF() {
  const c = useRksEdit()
  if (!needsJobOrder(c.val('fpod') as string | null, c.val('destination') as string | null)) return null
  return (
    <div>
      <MasterF label="CFS" master="cfs" nameKey="cfsName" idKey="cfsId" />
      {c.editing && <p className="mt-1 text-[11px] text-muted">Only when the customer wants it.</p>}
    </div>
  )
}

// 12 Dec (Siddharth 26): the role a party is picked or added as on a booking is tagged on it in the one Parties = Customers list
const PARTY_TAG: Record<string, string[] | undefined> = { Shipper: ['Shipper'], Consignee: ['Consignee'], 'Notify party': ['Notify'] }
export function PartyF({ label, nameKey, idKey, roles }: { label: string; nameKey: keyof FfShipment; idKey: keyof FfShipment; roles: string[] }) {
  const c = useRksEdit()
  const name = String(c.val(nameKey) ?? '')
  if (!c.editing) return <Pend col={toColumn(String(nameKey))}><FieldPill label={label} value={name} /></Pend>
  return (
    <Box label={label}>
      <PartySearchField allowAdd value={name} roles={roles as never} commercialRole="Customer" tagAs={PARTY_TAG[label]} placeholder={`Search ${label.toLowerCase()}...`} onSelect={(p) => c.set({ [nameKey]: p.name, [idKey]: p.id } as Partial<FfShipment>)} onClear={() => c.set({ [nameKey]: null, [idKey]: null } as unknown as Partial<FfShipment>)} />
    </Box>
  )
}

/** DSR sector: the country of the port of loading, shown upper case. Derived from the port master, never typed or stored. */
export function SectorPill() {
  const c = useRksEdit()
  const portId = String(c.val('portOfLoadingId') ?? '')
  const portName = String(c.val('portOfLoading') ?? '')
  const [country, setCountry] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const q = portId
      ? supabase.from('sea_ports').select('country').eq('id', portId).maybeSingle()
      : portName
        ? supabase.from('sea_ports').select('country').ilike('name', portName).limit(1).maybeSingle()
        : null
    if (!q) { setCountry(undefined); return }
    void q.then(({ data }) => { if (live) setCountry((data as { country: string | null } | null)?.country ?? null) })
    return () => { live = false }
  }, [portId, portName])
  const sector = sectorOf(country)
  return <FieldPill label="Sector (from the port's country)" value={sector || (portId || portName ? 'No country on this port: tell an Admin' : '')} />
}


/** R6: Send job order (Import) and the mails already sent, inside the Destination block. */
export function JobOrderRow() {
  const c = useRksEdit()
  const user = useCurrentUser()
  const refreshFfShipment = useDataStore((st) => st.refreshFfShipment)
  const [tick, setTick] = useState(0)
  const mails = useBookingMails(c.shipment.dbId, tick, c.shipment.reusedAt)
  if (!['admin', 'staff', 'ops', 'documentation'].includes(String(user?.role)) || !c.shipment.dbId) return null
  return (
    <div className="sm:col-span-3">
      <SendJobOrderButton shipment={c.shipment} onSent={() => { setTick((t) => t + 1); void refreshFfShipment(c.shipment.dbId) }} />
      <MailsSent mails={mails} />
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{children}</div>
    </div>
  )
}

const warn = (net: unknown, boxes = 1) => { const w = netWeightWarning(Number(net ?? 0), boxes); return w ? <p key="w" className="col-span-full text-[11px] text-wa">{w}</p> : null }

/** Product info: the cargo block. Freight terms are NOT here any more; they sit in Shipment details. */
export function RksCargoSection() {
  const c = useRksEdit()
  return (
    <Group title="Cargo">
      <TextF label="Commodity" k="commodity" />
      {c.editing
        ? <div className="sm:col-span-2"><p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-muted">HS codes</p><HsCodesField value={String(c.val('hsCode') ?? '')} onChange={(v) => c.set({ hsCode: v })} /></div>
        : <TextF label="HS codes" k="hsCode" />}
      <TextF label="Packages" k="packages" />
      <MasterF label="Package type" master="package_type" nameKey="packageType" />
      <TextF label="Net weight (kg)" k="netWeightKg" type="number" />
      <TextF label="Gross weight (kg)" k="grossWeightKg" type="number" />
      <TextF label="Volume (cbm)" k="volumeM3" type="number" />
      {c.editing && <p className="col-span-full text-[11px] text-muted">Required: commodity. Packages, package type and weight are optional; a document that needs them shows a warning.</p>}
      {warn(c.val('netWeightKg'), containerCount({ numberOfContainers: c.val('numberOfContainers') as string | undefined, containerTypes: c.val('containerTypes') as { n: number }[] | undefined }))}
    </Group>
  )
}

/** Shipment details: everything about the move itself. */
export function RksShipmentSections() {
  const c = useRksEdit()
  const isAdminRole = useCurrentUser()?.role === 'admin' // credit days are Admin only
  const kind = laneKindOf(c.shipment.mode)
  const portMaster: MasterKey = kind === 'air' ? 'air_port' : 'sea_port'
  const isSea = kind === 'sea'
  return (
    <div className="space-y-6">
      <Group title="Booking">
        <SelectF label="Import / Export" k="bookingType" options={['Import', 'Export']} blank="Not set" />
        <SelectF label="Mode" k="mode" noBlank options={MODES.includes(String(c.shipment.mode ?? '')) || !c.shipment.mode ? MODES : [String(c.shipment.mode), ...MODES]} />
        <IncotermF />
        <FieldPill label="Booking no." value={c.shipment.ref} />
        <FieldPill label="Created (never changes)" value={fmtDate(c.shipment.createdAt)} />
      </Group>
      <Group title="Booking numbers">
        <TextF label="Agent booking no." k="agentBookingNo" upper max={40} />
        {isSea && <TextF label="Line booking no." k="lineBookingNo" />}
      </Group>
      <Group title="Parties">
        <PartyF label="Booking party" nameKey="customerName" idKey="bookingPartyId" roles={['Importer', 'Exporter']} />
        <PartyF label="Shipper" nameKey="shipper" idKey="shipperPartyId" roles={['Exporter']} />
        <PartyF label="Consignee" nameKey="consignee" idKey="consigneePartyId" roles={['Importer']} />
        <PartyF label="Notify party" nameKey="notifyParty" idKey="notifyPartyId" roles={['Importer', 'Exporter']} />
      </Group>
      <Group title="Lane">
        <MasterF label="Port of Receipt" master={portMaster} nameKey="origin" idKey="originPortId" />
        <MasterF label="Port of Loading" master={portMaster} nameKey="portOfLoading" idKey="portOfLoadingId" />
        {isSea && <SectorPill />}
        <MasterF label="Port of Destination" master={portMaster} nameKey="destination" idKey="destinationPortId" clearOnChange={isSea ? 'terminal' : undefined} />
        <MasterF label="Final Destination" master={portMaster} nameKey="fpod" idKey="fpodPortId" />
      </Group>
      {isSea && (
        <Group title="Vessel">
          <VesselVoyageF />
        </Group>
      )}
      {isSea && (
        <Group title="Line">
          <MasterF label="Shipping line" master="line" nameKey="lineName" idKey="lineId" />
          <TextF label="MBL no." k="mblNo" upper dup="mbl" />
          <TextF label="MBL date" k="mblDate" type="date" />
        </Group>
      )}
      <Group title="Agent">
        <MasterF label="Agent" master="agent" nameKey="agentName" idKey="agentRef" />
        <TextF label="HBL no." k="hblNo" upper dup="hbl" />
        <TextF label="HBL date" k="hblDate" type="date" />
      </Group>
      {isSea && c.val('bookingType') === 'Import' && (
        <Group title="Arrival (Import)">
          <TextF label="IGM no." k="igmNo" />
          <TextF label="IGM date" k="igmDate" type="date" />
          <TextF label="IGM item no." k="igmItemNo" />
          <TextF label="Free days" k="freeDays" type="number" />
        </Group>
      )}
      {isSea && c.val('bookingType') === 'Import' && (
        <>
          <Group title="Destination (Import)">
            <MasterF label="CHA" master="cha" nameKey="chaName" idKey="chaId" />
            <CfsF />
            <JobOrderRow />
          </Group>
          {/* R5b: the Import key dates now live on the Lifecycle steps (each step holds its own date). */}
        </>
      )}
      {isSea && c.val('bookingType') === 'Export' && (
        <>
          <Group title="Onward (Export)">
            <TextF label="FPOD ETA" k="fpodEta" type="date" />
            <TextF label="Agent / co-loader (not the shipping line)" k="coLoader" />
          </Group>
          {/* R5f: the export key dates now live on the Lifecycle steps and the container dates. Only the two with no step stay here (the export DSR still reads them). */}
          <Group title="Other export dates">
            <TextF label="SI confirmation" k="dsrSiConfirmed" type="date" />
            <TextF label="Documents received" k="dsrDocsReceived" type="date" />
          </Group>
        </>
      )}
      <Group title="Freight terms">
        <SelectF label="HBL freight terms" k="hblFreightTerms" options={['Prepaid', 'Collect']} blank="Not set" />
        <SelectF label="MBL freight terms" k="mblFreightTerms" options={['Prepaid', 'Collect']} blank="Not set" />
      </Group>
      {kind === 'air' && (
        <Group title="Air">
          <TextF label="AWB number" k="awbNo" />
          <TextF label="Airline" k="airline" />
          <TextF label="Flight number" k="flightNo" />
          <TextF label="Chargeable weight (kg)" k="chargeableWeightKg" type="number" />
        </Group>
      )}
      <Group title={isAdminRole ? 'Handling and credit' : 'Handling'}>
        <TextF label="Special handling" k="specialHandling" />
        {isAdminRole && <TextF label="Days of credit (0 to 60)" k="daysOfCredit" type="number" />}
      </Group>
    </div>
  )
}

/** Container info tab: type, size and seals. The number of containers follows the container rows below and is not typed. */
export function RksContainerInfoSection() {
  const c = useRksEdit()
  return (
    <Group title="Container details">
      <MasterF label="Container type" master="container_type" nameKey="containerType" />
      <TextF label="Size of container" k="sizeOfContainer" />
      <FieldPill label="Number of containers (from the rows below)" value={String(c.shipment.numberOfContainers ?? '')} />
      <TextF label="Seal no." k="sealNo" />
      <TextF label="Custom seal no." k="customSealNo" />
    </Group>
  )
}

/** 7 Dec (Phase 9): the CRO section keeps only the CRO validity date (Surveyor and Container yard are gone). The bell warns while the CRO is
 *  within 2 days of expiry and "Empty container picked up" is not ticked. */
/** Wave 3 (idea 2): the delivery order's validity date, so the bell can warn 2 days before it ends. Import only. */
export function RksDoSection() {
  return (
    <Group title="Delivery order">
      <TextF label="DO valid upto" k="doValidUpto" type="date" />
    </Group>
  )
}

export function RksCroSection() {
  return (
    <Group title="CRO">
      <TextF label="CRO valid till" k="croValidTill" type="date" />
    </Group>
  )
}

