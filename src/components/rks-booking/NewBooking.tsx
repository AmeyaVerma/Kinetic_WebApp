import '../rates/rates.css'
import { useStack } from '../ui/useTouches'
import { callMissing } from '../../lib/touches'
import { OldFormNote, checkVersion } from '../../lib/appVersion'
import { groupInOrder, mixSummary } from '../../lib/containerLabel'
import { cloneElement, Fragment, isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toNewLine, useStepFocus } from '../ui/useStepFocus'
import { Link } from 'react-router-dom'
import { Check, Trash2 } from 'lucide-react'
import { replay } from '../../lib/motionKit'
import { RollFigure } from '../ff/RollFigure'
import { supabase } from '../../lib/supabaseClient'
import { awaitFfInsert, useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import type { FfMode } from '../../lib/types'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { stopAtBadDate } from '../../lib/badDate'
import { MasterPicker, type PickedMaster } from '../masters/MasterPicker'
import { VoyageModal, VoyageSelect, draftFromBooking, useVesselVoyages, type VoyageRow } from '../masters/VoyagePick'
import { PartySearchField } from '../nvocc/PartySearchField'
import { BkCard, Chip, AdminOnlyTag, bkDate, inr, todayIst, useIsAdmin, usd } from './ui'
import { agentProfit, agentRebate, finalSell, payableToLine, rebateHead, type RebateDir } from '../../lib/agentRates'
import { profitTone } from '../../lib/profitTone'
import { AMT } from '../../lib/amountTone'
import { missingDetails, missingText, type MissingDetail } from '../../lib/partyMissing'
import { usePartyGate } from '../../lib/kycBlock'
import { PartyKycBlockLine } from '../kyc/KycBlock'
import { cutoffAt } from '../../lib/rksCutoff'
import { cleanContainerNo, containerNoFormatProblem } from '../../lib/entryRules'
import { bigMoves, dateProblem } from '../../lib/bookingDates'
import { MANY, averageDoubt } from '../../lib/boxChecks'
import { freightLane, lossPerBox, packagesProblem, transitNote, transitProblem } from '../../lib/bookingChecks'
import { usePortCountries } from '../../lib/portCountry'
import { CountBox } from '../booking/CountBox'
import { SameJobNote } from '../booking/SameJobNote'
import { useFeature } from '../../lib/features'
import { loadEnquiry } from '../../lib/enquiries'
import { alreadySaved, LOOK_FIRST, newFormKey, notConfirmed } from '../../lib/saveOnce'
import { clearLost } from '../../lib/connectionNote'
import { saveSailing, useSailingDates } from './SailingDates'
import { ContainerNoTick } from '../ui/ContainerNoTick'

/** A picked value: the name is kept, the id only when the master has it. pending = added by someone and waiting for Admin. */
interface Pick { id: string | null; name: string; pending?: boolean }
const NONE: Pick = { id: null, name: '' }
interface ContRow { type: string; no: string }
// 16 Dec: every figure is typed: Sell, Buy, Payable to line, Rebate from agent. Buy should equal Payable to line − Rebate; a row that does not
// is flagged, never blocked (lib/agentRates). rebate is optional so an older draft still opens.
interface RateRow { type: string; /** 1 Jan: the ocean freight per container; the final sell is this plus the incentive (lib/rebate) */ sell: string; buy: string; /** older drafts only: worked out now */ paid: string; rebate?: string; /** 2270: incentive per container */ incentive?: string }
const optNum = (v: string | undefined) => (v === '' || v === undefined ? null : Number(v) || 0)
type Mode = 'Sea FCL' | 'Sea LCL' | 'Air'

interface Form {
  bookingType: 'Import' | 'Export' | null
  mode: Mode
  customer: Pick
  agent: Pick
  receivedOn: string
  /** 30 Dec (Siddharth): no booking without both. The MBL decides the shipment. Optional here only so an older draft still opens. */
  mblTerms?: 'Collect' | 'Prepaid' | ''
  hblTerms?: 'Collect' | 'Prepaid' | ''
  customerRef: string
  /** F158, RKS: the customer is also the consignee (import) or the shipper (export). Optional so an older draft still opens. */
  sameParty?: boolean
  notes: string
  loading: Pick
  destination: Pick
  fpod: Pick
  line: Pick
  vessel: Pick
  voyage: string
  /** Ameya 20 Dec: the voyage picked from the vessel's voyages in master data (or added in the pop-up). Optional so an older draft still opens. */
  voyageId?: string | null
  polEtd: string
  podEta: string
  /** Siddharth, 23 Dec: which of the two dates were typed here over the picked voyage's own; only those are saved to the voyage on Confirm. */
  datesTyped?: { polEtd?: boolean; podEta?: boolean }
  /** Ameya 20 Dec: the gate-in cut-off, exports only, entered with the vessel. Optional so an older draft still opens. */
  cutoff?: string
  cutoffTime?: string
  commodity: string
  packages: string
  grossWeight: string
  cons: ContRow[]
  rates: RateRow[]
  /** 19 Dec (Ameya, SQL 1975): the rebate's direction and party (any party in the master); no party on From = the agent. Optional so an older draft still opens. */
  rebate?: { dir: RebateDir; party: Pick }
  /** RKS change 6 (19 Dec): set when the form was opened by an enquiry's Convert to booking; the booking is linked back on Confirm. */
  enquiryId: string
  /** kr/073: names this form to the database, so a save repeated after a dropped line gives the same booking. Kept in the draft. */
  saveKey?: string
}
const empty = (): Form => ({
  bookingType: null, mode: 'Sea FCL', customer: NONE, agent: NONE, receivedOn: todayIst(), mblTerms: '', hblTerms: '', customerRef: '', notes: '',
  loading: NONE, destination: NONE, fpod: NONE, line: NONE, vessel: NONE, voyage: '', voyageId: null, polEtd: '', podEta: '', datesTyped: {},
  commodity: '', packages: '', grossWeight: '', cons: [], rates: [], enquiryId: '', saveKey: newFormKey(),
})
/** A draft saved by the older form keeps working: its keys are read where they match. */
function fromDraft(p: Record<string, unknown>): Form {
  const f = empty()
  const g = <K extends keyof Form>(k: K, alt?: string) => (p[k] ?? (alt ? p[alt] : undefined)) as Form[K] | undefined
  for (const k of Object.keys(f) as (keyof Form)[]) { const v = g(k); if (v !== undefined && v !== null) (f as unknown as Record<string, unknown>)[k] = v }
  if (Array.isArray(p.cons)) f.cons = (p.cons as { no?: string; size?: string; type?: string }[]).map((c) => ({ type: c.type ?? c.size ?? '', no: c.no ?? '' }))
  if (!['Sea FCL', 'Sea LCL', 'Air'].includes(f.mode)) f.mode = 'Sea FCL'
  return f
}

const same = (a: Pick, b: Pick) => !!a.name && !!b.name && ((a.id && b.id && a.id === b.id) || a.name.trim().toLowerCase() === b.name.trim().toLowerCase())
const STEPS = ['Basics', 'Route and vessel', 'Containers', 'Rates', 'Review'] as const

/**
 * 07 New booking (T3). Steps Basics, Route and vessel, Containers, Rates (Admin only), Review; staff see four. No sales owner.
 * POD can never equal POL: an inline error, and Next and Confirm stay blocked. The draft saves itself every few seconds
 * (rks_booking_drafts: never counted anywhere, no booking number until Confirm). Pickers offer "Add new"; a Pending entry
 * can be used at once and shows Pending. Side panel: Admin sees lane memory and a customer check (no credit limit); staff
 * see the last booking for this customer with Use these details.
 */
export function NewBooking({ open, onClose, onCreated, draft, initialAgentId }: {
  open: boolean; onClose: () => void; onCreated: (ref: string) => void
  draft?: { id: string; step: number; payload: Record<string, unknown> } | null
  initialAgentId?: string | null
}) {
  const admin = useIsAdmin()
  const me = useCurrentUser()
  const createFfShipment = useDataStore((s) => s.createFfShipment)
  const [form, setForm] = useState<Form>(empty)
  const [step, setStep] = useState(0)
  const stepList = useRef<HTMLOListElement>(null)
  useStepFocus(stepList, step)
  // kr/072: the enquiry's own comment, read again here and never kept in the draft
  const [enqComment, setEnqComment] = useState('')
  const enquiryId = open ? form.enquiryId : ''
  useEffect(() => {
    setEnqComment('')
    if (!enquiryId) return
    let on = true
    void loadEnquiry(enquiryId).then((e) => { if (on) setEnqComment((e?.comments ?? '').trim()) }, () => undefined)
    return () => { on = false }
  }, [enquiryId])
  const [draftId, setDraftId] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [saveErr, setSaveErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = useRef(false)
  const steps = useMemo(() => STEPS.filter((s) => s !== 'Rates' || admin), [admin])
  const name = steps[step]
  // RKS motion 36: the step's content slides in sideways when the step changes (replay checks motionOn)
  const stepBody = useRef<HTMLDivElement>(null)
  const shownStep = useRef(step)
  useEffect(() => {
    if (shownStep.current === step) return
    shownStep.current = step
    replay(stepBody.current, 'm-slide-r', 260)
  }, [step])
  const set = useCallback(<K extends keyof Form>(k: K, v: Form[K]) => { dirty.current = true; setForm((f) => ({ ...f, [k]: v })) }, [])

  // open: from a draft, or fresh (with the agent from an agent's page)
  useEffect(() => {
    if (!open) return
    if (draft) { setForm(fromDraft(draft.payload)); setDraftId(draft.id); const f = fromDraft(draft.payload); setStep(f.mblTerms && f.hblTerms ? Math.max(0, Math.min((draft.step || 1) - 1, steps.length - 1)) : 0) } // the freight terms are still to be chosen: they are on the first step
    else { setForm(empty()); setDraftId(null); setStep(0) }
    setSavedAt(null); setError(''); setSaveErr(''); dirty.current = false; sent.current = ''
  }, [open, draft]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !initialAgentId || draft) return
    void supabase.from('agents').select('id, name').eq('id', initialAgentId).maybeSingle().then(({ data }) => { if (data) set('agent', { id: data.id as string, name: data.name as string }) })
  }, [open, initialAgentId, draft, set])

  const sea = form.mode.startsWith('Sea')
  const fcl = form.mode === 'Sea FCL'
  const heavy = averageDoubt(form.grossWeight, form.cons.length, new Set(form.cons.map((x) => x.type.trim())).size === 1 ? form.cons[0].type : null)
  const pile = useRef<HTMLDivElement>(null)
  useStack(pile, form.cons.length, name === 'Containers')
  const portMaster = form.mode === 'Air' ? 'air_port' : 'sea_port'
  const podIsPol = same(form.loading, form.destination)
  // Ameya 20 Dec: the voyage comes from the vessel's voyages in master data, or is added in a pop-up; its dates fill ETD and ETA
  const { rows: voyages, loaded: voyagesLoaded, reload: reloadVoyages } = useVesselVoyages(sea ? form.vessel.id : null)
  const [voyageModal, setVoyageModal] = useState<{ id: string; name: string } | null>(null)
  const pickVoyage = (v: VoyageRow | null) => {
    dirty.current = true
    setForm((f) => ({ ...f, voyageId: v?.id ?? null, voyage: v?.voyage ?? '', datesTyped: {}, ...(v ? { polEtd: String(v.pol_etd ?? '').slice(0, 10), podEta: String(v.pod_eta ?? '').slice(0, 10) } : {}) }))
  }
  const pickedVoyage = voyages.find((v) => v.id === form.voyageId)
  // Siddharth, 23 Dec (Chitra could not enter ETD and ETA once a voyage was picked): the dates can be typed here too. A date not typed here
  // always shows the voyage's own, so a draft opened later never carries an old date; a typed one goes to the voyage on Confirm.
  const voyEtd = String(pickedVoyage?.pol_etd ?? '').slice(0, 10), voyEta = String(pickedVoyage?.pod_eta ?? '').slice(0, 10)
  useEffect(() => {
    if (!pickedVoyage) return
    setForm((f) => {
      if (f.voyageId !== pickedVoyage.id) return f
      const polEtd = f.datesTyped?.polEtd ? f.polEtd : voyEtd, podEta = f.datesTyped?.podEta ? f.podEta : voyEta
      return polEtd === f.polEtd && podEta === f.podEta ? f : { ...f, polEtd, podEta }
    })
  }, [pickedVoyage, voyEtd, voyEta])
  const typeDate = (k: 'polEtd' | 'podEta', v: string) => {
    dirty.current = true
    // cleared or typed back to the voyage's own date: the voyage's date stands
    const own = k === 'polEtd' ? voyEtd : voyEta
    setForm((f) => (f.voyageId && (!v || v === own) ? { ...f, [k]: own, datesTyped: { ...f.datesTyped, [k]: false } } : { ...f, [k]: v, datesTyped: { ...f.datesTyped, [k]: !!f.voyageId } }))
  }
  const datesChanged = !!form.voyageId && !!(form.datesTyped?.polEtd || form.datesTyped?.podEta)
  // 1510 (change 5): a customer with Partial or No KYC cannot get a new booking while the company's KYC block is on
  const kycGate = usePartyGate(form.customer.id)
  const rksCo = useFeature('booking_small') // RKS always, Kinetic by its switch (C10)

  // The draft saves itself every few seconds while something changed (never the money: rates are kept out of a draft for staff)
  const saveDraft = useCallback(async (always?: boolean): Promise<string | null> => {
    if (!dirty.current && (draftId || !always)) return draftId
    dirty.current = false
    const payload: Record<string, unknown> = { ...form, ...(admin ? {} : { rates: [] }), receipt: form.loading }
    const row = {
      title: `${form.customer.name || 'New booking'}${form.loading.name || form.destination.name ? `: ${form.loading.name || '?'} to ${form.destination.name || '?'}` : ''}`.slice(0, 160),
      step: step + 1, payload, created_by_name: me?.name ?? null, updated_at: new Date().toISOString(),
    }
    const res = draftId
      ? await supabase.from('rks_booking_drafts').update(row).eq('id', draftId)
      : await supabase.from('rks_booking_drafts').insert(row).select('id').single()
    if (res.error) { setSaveErr(res.error.message); dirty.current = true; return null }
    const id = draftId || (res.data as { id: string } | null)?.id || null
    if (!draftId && id) setDraftId(id)
    setSaveErr('')
    setSavedAt(new Date().toISOString())
    return id
  }, [form, step, draftId, admin, me?.name])
  useEffect(() => {
    if (!open || busy) return
    const t = setInterval(() => { void saveDraft() }, 4000)
    return () => clearInterval(t)
  }, [open, busy, saveDraft])

  const dateWrong = sea ? dateProblem({}, { polEtd: form.polEtd, podEta: form.podEta }, todayIst()) ?? transitProblem(form.polEtd, form.podEta) : null
  const longWay = sea && !dateWrong ? transitNote(form.polEtd, form.podEta) : null
  // the port rule of the database, said here and not only when Confirm is pressed
  const countries = usePortCountries(sea ? [form.loading.id, form.destination.id] : [])
  const lane = freightLane(form.bookingType, countries[form.loading.id ?? ''], countries[form.destination.id ?? ''])
  const rks = useFeature('sailing_dates') // RKS always, Kinetic by its switch (C6)
  const sailing = useSailingDates()
  // what each step still needs
  const need = (s: string): string[] => {
    const m: string[] = []
    if (s === 'Basics') { if (!form.bookingType) m.push('Import or Export'); if (!form.customer.name) m.push('customer'); else if (kycGate?.blocked) m.push(`full KYC for ${form.customer.name} (KYC ${kycGate.status})`); if (!form.mblTerms) m.push('MBL freight terms'); if (!form.hblTerms) m.push('HBL freight terms') }
    if (s === 'Route and vessel') { if (!form.loading.name) m.push('POL'); if (!form.destination.name) m.push('POD'); if (podIsPol) m.push('a POD that is not the POL'); if (dateWrong) m.push('dates that can be true'); if (lane.pol || lane.pod) m.push(form.bookingType === 'Export' ? 'an Indian POL' : 'an Indian POD') }
    if (s === 'Containers') {
      if (!form.commodity.trim()) m.push('commodity')
      if (packagesProblem(form.packages, true)) m.push('the packages as a whole number')
      // 41 / 73 / 80: an FCL booking needs its containers with a size and type (Quick add: Qty × type)
      if (fcl && form.cons.length === 0) m.push('the containers (quantity × type)')
      else if (fcl && form.cons.some((c) => !c.type.trim())) m.push('a size and type for every container')
      if (fcl && form.cons.some((_, i) => boxProblem(form.cons, i))) m.push('the container numbers in red corrected')
      if (form.cons.length > 99) m.push('99 containers or fewer')
    }
    if (s === 'Rates' && form.rates.some((r) => RATE_KEYS.some((k) => belowZero(r[k])))) m.push('rates that are not below zero')
    return m
  }
  const allNeeded = steps.flatMap((s) => need(s))
  const stepNeeded = need(name)

  const close = () => { void saveDraft(); onClose() }
  // 57: Discard draft throws the unsaved booking away (nothing is booked, no booking number is used) and closes the form
  const discard = async () => {
    if (!window.confirm('Discard this draft? Nothing is booked and no booking number is used.')) return
    dirty.current = false
    if (draftId) {
      const { error: e } = await supabase.from('rks_booking_drafts').delete().eq('id', draftId)
      if (e) { setSaveErr(e.message); return }
    }
    setDraftId(null); setForm(empty()); setStep(0)
    onClose()
  }

  const typed = form
  const sent = useRef('') // what the first press sent, when its answer never came
  const confirm = async () => {
    if (allNeeded.length || busy) return
    setBusy(true); setError('')
    // 153: no spaces at the start or end of any text that is saved (names picked or typed, numbers, notes)
    const form = trimForm(typed)
    let ownDates: { polEta: string; polEtd: string; podEta: string } | null = null
    // dates typed over a picked voyage are saved on the voyage first: the database fills every booking's dates from its voyage
    if (form.mode.startsWith('Sea') && form.voyageId && (form.datesTyped?.polEtd || form.datesTyped?.podEta)) {
      if (rks) {
        // F171: this booking or all bookings with the vessel, asked before the booking is made; for this one alone they are written once it is there
        const { data } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', form.voyageId).maybeSingle()
        const v = data as { pol_eta: string | null; pol_etd: string | null; pod_eta: string | null } | null
        if (!v) { setBusy(false); setError('The booking is not made yet: the voyage could not be read. Try again.'); return }
        const at = { polEta: v.pol_eta ?? '', polEtd: form.datesTyped.polEtd ? form.polEtd : v.pol_etd ?? '', podEta: form.datesTyped.podEta ? form.podEta : v.pod_eta ?? '' }
        if (at.polEtd !== (v.pol_etd ?? '') || at.podEta !== (v.pod_eta ?? '')) {
          setBusy(false)
          const was = { polEta: v.pol_eta ?? '', polEtd: v.pol_etd ?? '', podEta: v.pod_eta ?? '' }
          const how = await sailing.pickSailing({ voyageId: form.voyageId, voyageName: [form.vessel.name, form.voyage].filter(Boolean).join(' '), now: was, typed: at })
          if (how === null) { setError('The booking is not made yet.'); return }
          setBusy(true)
          if (how === 'one') ownDates = at
          else {
            const r = await saveSailing('all', { voyageId: form.voyageId, ffId: null, to: at, now: was })
            if (r.error) { setBusy(false); setError(`The booking is not made yet: ${r.error}`); return }
          }
        }
      } else {
      const now = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', form.voyageId).maybeSingle()
      const at = now.data as { pol_eta: string | null; pol_etd: string | null; pod_eta: string | null } | null
      // F119: a date moving more than 21 days on a voyage other bookings share is asked once
      const moved = at ? bigMoves({ polEtd: at.pol_etd, podEta: at.pod_eta }, { polEtd: form.datesTyped.polEtd ? form.polEtd : at.pol_etd, podEta: form.datesTyped.podEta ? form.podEta : at.pod_eta }) : []
      if (moved.length && !window.confirm(`Are you sure? On voyage ${form.voyage}: ${moved.join(', ')}.${pickedVoyage?.bookings ? ` ${pickedVoyage.bookings === 1 ? 'One other booking' : `${pickedVoyage.bookings} other bookings`} on it will change too.` : ''}`)) { setBusy(false); return }
      const res = now.error || !at ? { error: now.error ?? { message: 'the voyage could not be read' } } : await supabase.rpc('set_voyage_dates', {
        p_voyage: form.voyageId, p_pol_eta: at.pol_eta, p_pol_etd: form.datesTyped.polEtd ? form.polEtd : at.pol_etd, p_pod_eta: form.datesTyped.podEta ? form.podEta : at.pod_eta,
      })
      if (res.error) { setBusy(false); setError(`The booking is not made yet: the ETD and ETA could not be saved on voyage ${form.voyage}. ${res.error.message}`); return }
      }
    }
    // F70: everything typed here goes in one save (SQL 3326). A number the database refuses stops the whole save, so nothing typed is lost
    const rows = fcl ? form.cons.filter((x) => x.type.trim() || x.no.trim()) : []
    const rates = admin ? form.rates.filter((r) => r.type && (Number(r.sell) || Number(r.buy) || Number(r.paid) || Number(r.rebate) || Number(r.incentive))) : []
    const rb = form.rebate ?? { dir: 'from' as RebateDir, party: NONE }
    const more = {
      containers: rows.map((x) => ({ type: x.type.trim(), no: cleanContainerNo(x.no) })),
      received_on: form.receivedOn || null, // step 1 of this booking's own lifecycle
      cutoff: form.mode.startsWith('Sea') && form.bookingType === 'Export' ? cutoffAt(form.cutoff ?? '', form.cutoffTime ?? '') : null, // India time; without an hour, the end of that day
      customer_reference: form.customerRef.trim() || null, note: form.notes.trim() || null,
      rates: rates.map((x) => ({ container_type: x.type, currency: 'USD', sell_rate: finalSell(optNum(x.sell), optNum(x.incentive)) ?? 0, buy_rate: Number(x.buy) || 0, rebate_rate: agentRebate(optNum(x.rebate), false), line_paid_rate: payableToLine(optNum(x.buy), optNum(x.rebate)), incentive_rate: Math.max(Number(x.incentive) || 0, 0), rebate_direction: rb.dir, rebate_party_id: rb.party.id })),
    }
    const ref = createFfShipment({
      mode: form.mode as FfMode, bookingType: form.bookingType,
      customerId: form.customer.id ?? undefined, customerName: form.customer.name, bookingPartyId: form.customer.id,
      ...(rksCo && form.sameParty !== false ? form.bookingType === 'Import' ? { consignee: form.customer.name, consigneePartyId: form.customer.id } : { shipper: form.customer.name, shipperPartyId: form.customer.id } : {}),
      origin: form.loading.name, originPortId: form.loading.id, portOfLoading: form.loading.name, portOfLoadingId: form.loading.id,
      destination: form.destination.name, destinationPortId: form.destination.id, fpod: form.fpod.name || undefined, fpodPortId: form.fpod.id,
      commodity: form.commodity.trim(), packages: form.packages.trim(),
      grossWeightKg: form.grossWeight.trim() && Number.isFinite(Number(form.grossWeight)) ? form.grossWeight.trim() : undefined, // F88: it was saved as the net weight
      vesselName: sea ? form.vessel.name || undefined : undefined, vesselId: sea ? form.vessel.id : null, voyageId: sea ? form.voyageId ?? null : null, voyageNo: sea ? form.voyage.trim().toUpperCase() || undefined : undefined,
      polEtd: sea ? form.polEtd || null : null, podEta: sea ? form.podEta || null : null,
      lineId: form.line.id, lineName: form.line.name || null,
      agentRef: form.agent.id, agentName: form.agent.name || null,
      ...(form.mblTerms ? { mblFreightTerms: form.mblTerms } : {}), ...(form.hblTerms ? { hblFreightTerms: form.hblTerms } : {}),
      sellAmount: 0, isConsolParent: false, specialHandling: null, daysOfCredit: 0, hazmatStatus: 'Non-Haz',
    } as Parameters<typeof createFfShipment>[0], [], undefined, more, form.saveKey)
    const out = await awaitFfInsert(ref)
    if (!out.ok) {
      setBusy(false)
      if (out.lost) sent.current ||= JSON.stringify(form)
      setError(out.lost ? (out.safe ? notConfirmed('Confirm booking') : LOOK_FIRST) : `The booking is not made yet. ${out.message}`)
      void checkVersion() // refused: perhaps this form is from before a release
      return
    }
    const changedSince = !!out.again && !!sent.current && sent.current !== JSON.stringify(form)
    clearLost()
    const dbId = out.dbId || undefined
    const warn: string[] = []
    if (dbId && ownDates && form.voyageId) {
      const r = await saveSailing('one', { voyageId: form.voyageId, ffId: dbId, to: ownDates, now: null })
      if (r.error) warn.push(`its own sailing dates: ${r.error}`)
    }
    // RKS change 6: a booking made from an enquiry is linked back to it, and the enquiry is marked Won
    if (dbId && form.enquiryId) {
      const r = await supabase.from('enquiries').update({ status: 'Won', booking_id: dbId, decided_by_name: me?.name ?? null }).eq('id', form.enquiryId)
      if (r.error) warn.push(`link to the enquiry: ${r.error.message}`)
    }
    if (draftId) await supabase.from('rks_booking_drafts').delete().eq('id', draftId)
    dirty.current = false
    setBusy(false)
    if (changedSince) window.alert(alreadySaved(`Booking ${out.id}`))
    if (warn.length) window.alert(`Booking ${out.id} is saved. Not saved: ${warn.join('; ')}. Add them on the booking.`)
    onCreated(out.id)
  }

  const go = (n: number) => { if (stopAtBadDate()) return; void saveDraft(); setStep(n) }

  return (
    <>
    {sailing.node}
    <Modal
      open={open}
      onClose={close}
      title="New booking"
      subtitle={savedAt ? `Draft saved ${bkDate(savedAt)} at ${new Date(savedAt).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })}. No booking number until you confirm.` : 'The draft saves itself as you type. Fields with * are needed to save. The booking number is given only when you confirm.'}
      wide
      footer={
        <div className="bk flex w-full flex-wrap items-center justify-between gap-3">
          <p className={`text-[12px] ${error || saveErr ? 'bk-danger' : 'bk-muted'}`} role="status">
            {error || (saveErr ? `Draft not saved: ${saveErr}` : stepNeeded.length ? `Still needed: ${stepNeeded.join(', ')}.` : name === 'Review' && allNeeded.length ? `Still needed: ${allNeeded.join(', ')}.` : '')}
          </p>
          <div className="flex items-center gap-2">
            {(draftId || savedAt || dirty.current) && <button type="button" className="bk-btn bk-btn-ghost" disabled={busy} onClick={() => void discard()}>Discard draft</button>}
            {step > 0 && <button type="button" className="bk-btn" onClick={() => go(step - 1)}>Back</button>}
            {step < steps.length - 1
              ? <button type="button" className="bk-btn bk-btn-primary" aria-disabled={stepNeeded.length > 0} onClick={(e) => (stepNeeded.length ? callMissing(e.currentTarget, stepNeeded) : go(step + 1))}>Next</button>
              : <button type="button" className="bk-btn bk-btn-primary" disabled={allNeeded.length > 0 || busy} onClick={() => void confirm()}>{busy ? 'Saving' : 'Confirm booking'}</button>}
          </div>
        </div>
      }
    >
      <div className="bk space-y-4">
        <OldFormNote save={() => saveDraft(true)} />
        <ol ref={stepList} className="bk-wizard-steps flex flex-wrap gap-4" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={s} className={`bk-wizard-step ${i === step ? 'bk-wizard-on' : ''} ${i < step ? 'bk-wizard-done' : ''}`}>
              <button type="button" className="flex items-center gap-2" disabled={i > step && steps.slice(0, i).some((x) => need(x).length > 0)} onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
                <span className="bk-wizard-num">{i < step ? <Check size={12} className="m-tick" aria-hidden="true" /> : i + 1}</span>{s}
              </button>
            </li>
          ))}
        </ol>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_300px]">
          <div ref={stepBody} className="space-y-4">
            {name === 'Basics' && (
              <BkCard title="Basics">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Type *">
                    <div className="grid grid-cols-2 gap-2">
                      {(['Import', 'Export'] as const).map((t) => (
                        <button key={t} type="button" className={`bk-btn justify-center ${form.bookingType === t ? 'bk-btn-primary' : ''}`} aria-pressed={form.bookingType === t} onClick={() => set('bookingType', t)}>{t}</button>
                      ))}
                    </div>
                  </Field>
                  <Field label="Mode *">
                    <select className="bk-input" value={form.mode} onChange={(e) => { const m = e.target.value as Mode; if ((m === 'Air') !== (form.mode === 'Air')) { set('loading', NONE); set('destination', NONE); set('fpod', NONE) } set('mode', m) }}>
                      <option>Sea FCL</option><option>Sea LCL</option><option>Air</option>
                    </select>
                  </Field>
                  <Field label="Customer *" pending={form.customer.pending}>
                    <PartySearchField value={form.customer.name} roles={[]} commercialRole="Customer" placeholder="Search or add a customer" allowAdd onSelect={(p) => set('customer', { id: p.id, name: p.name })} onClear={() => set('customer', NONE)} />
                    <CustomerMissingNote partyId={form.customer.id} />
                    {rksCo && form.customer.name && form.bookingType && (
                      <label className="mt-1 flex min-h-10 items-center gap-2 text-[12.5px] sm:min-h-0" data-testid="same-party">
                        <input type="checkbox" checked={form.sameParty !== false} onChange={(e) => set('sameParty', e.target.checked)} />
                        {form.customer.name} is also the {form.bookingType === 'Import' ? 'consignee' : 'shipper'}
                      </label>
                    )}
                    <div className="mt-1.5"><PartyKycBlockLine partyId={form.customer.id} partyName={form.customer.name} what="A new booking for this customer is" /></div>
                  </Field>
                  <Field label="Overseas agent" pending={form.agent.pending}>
                    <MasterPicker master="agent" value={form.agent.name} onPick={(p) => set('agent', pick(p))} onClear={() => set('agent', NONE)} placeholder="Search or add an agent" />
                  </Field>
                  <Field label="Booking received on"><DateInput value={form.receivedOn} onChange={(v) => set('receivedOn', v)} aria-label="Booking received on" max={todayIst()} /></Field>
                  <Field label="Customer reference"><input className="bk-input" value={form.customerRef} onChange={(e) => set('customerRef', e.target.value)} /></Field>
                  {(['mbl', 'hbl'] as const).map((k) => { const label = `${k.toUpperCase()} freight terms`, key = `${k}Terms` as const; return (
                    <Field key={k} label={`${label} *`}>
                      <select className="bk-input" value={form[key] ?? ''} onChange={(e) => set(key, e.target.value as Form['mblTerms'])} aria-label={label} aria-required="true" data-testid={`terms-${k}`}>
                        <option value="">Choose Prepaid or Collect</option><option>Prepaid</option><option>Collect</option>
                      </select>
                    </Field>) })}
                  {form.mblTerms && form.hblTerms && <p className="bk-caption sm:col-span-2" data-testid="shipment-terms">This is a <b>{form.mblTerms}</b> shipment, as on the MBL.</p>}
                  <Field label="Notes" wide><textarea className="bk-input" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Shown to the team as the first comment" /></Field>
                  {enqComment && !form.notes.includes(enqComment) && <p className="bk-muted text-[11px] sm:col-span-2" data-testid="enquiry-comment">Comment on the enquiry: “{enqComment}” <button type="button" className="font-semibold text-link hover:underline" onClick={() => set('notes', [form.notes.trim(), enqComment].filter(Boolean).join(' '))}>Copy it for the team</button></p>}
                </div>
              </BkCard>
            )}

            {name === 'Route and vessel' && (
              <BkCard title="Route and vessel">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="POL *" pending={form.loading.pending} error={lane.pol}>
                    <MasterPicker master={portMaster} value={form.loading.name} onPick={(p) => set('loading', pick(p))} onClear={() => set('loading', NONE)} placeholder="Port of loading" />
                  </Field>
                  <Field label="POD *" pending={form.destination.pending} error={podIsPol ? 'POD cannot be the same as POL.' : lane.pod}>
                    <MasterPicker master={portMaster} value={form.destination.name} onPick={(p) => set('destination', pick(p))} onClear={() => set('destination', NONE)} placeholder="Port of discharge" />
                  </Field>
                  <Field label="Final destination" pending={form.fpod.pending}>
                    <MasterPicker master={portMaster} value={form.fpod.name} onPick={(p) => set('fpod', pick(p))} onClear={() => set('fpod', NONE)} placeholder="If not the POD" />
                  </Field>
                  {form.mode !== 'Air' && (
                    <Field label="Line" pending={form.line.pending}>
                      <MasterPicker master="line" value={form.line.name} onPick={(p) => set('line', pick(p))} onClear={() => set('line', NONE)} placeholder="Shipping line" />
                    </Field>
                  )}
                  {sea && (<>
                    <Field label="Vessel" pending={form.vessel.pending}>
                      <MasterPicker master="vessel" value={form.vessel.name}
                        onPick={(p) => { dirty.current = true; setForm((f) => ({ ...f, vessel: pick(p), voyageId: null, voyage: '' })) }}
                        onClear={() => { dirty.current = true; setForm((f) => ({ ...f, vessel: NONE, voyageId: null, voyage: '' })) }}
                        onAdded={(p) => { if (p.id) setVoyageModal({ id: p.id, name: p.name }) }}
                        placeholder="Vessel" />
                    </Field>
                    <Field label="Voyage">
                      <VoyageSelect vesselId={form.vessel.id} voyageId={form.voyageId ?? null} typed={form.voyage} rows={voyages} loaded={voyagesLoaded}
                        route={{ pol: form.loading.name, polId: form.loading.id, pod: form.destination.name, podId: form.destination.id }}
                        onPick={pickVoyage} onAdd={() => { if (form.vessel.id) setVoyageModal({ id: form.vessel.id, name: form.vessel.name }) }} />
                    </Field>
                    <Field label="ETD at POL"><DateInput value={form.polEtd} onChange={(v) => typeDate('polEtd', v)} aria-label="ETD at POL" /></Field>
                    <Field label="ETA at POD" error={dateWrong ?? undefined}><DateInput value={form.podEta} onChange={(v) => typeDate('podEta', v)} aria-label="ETA at POD" />{longWay && <p className="mt-1 text-[11px] text-accent-orange" role="status">{longWay}</p>}</Field>
                    {form.voyageId && (
                      <p className="bk-caption sm:col-span-2">
                        {datesChanged
                          ? `When you confirm, voyage ${form.voyage} gets these dates too${pickedVoyage?.bookings ? `, and so ${pickedVoyage.bookings === 1 ? 'does the other booking' : `do the other ${pickedVoyage.bookings} bookings`} on it` : ''}.`
                          : `ETD and ETA come from voyage ${form.voyage}${pickedVoyage?.bookings ? `, the same as the other ${pickedVoyage.bookings === 1 ? 'booking' : `${pickedVoyage.bookings} bookings`} on it` : ''}. Type here to add or change them.`}
                      </p>
                    )}
                    {form.bookingType === 'Export' && (
                      <Field label="Gate-in cut-off" error={form.cutoff && form.polEtd && form.cutoff > form.polEtd ? 'Cut-off is after ETD.' : undefined}>
                        <div className="flex gap-2">
                          <DateInput className="min-w-0 flex-1" value={form.cutoff ?? ''} onChange={(v) => set('cutoff', v)} aria-label="Gate-in cut-off, day" />
                          <input type="time" aria-label="Gate-in cut-off, hour" disabled={!form.cutoff} className="w-[7.5rem] rounded-input border border-border bg-surface px-2 py-2 text-[13px] text-text disabled:opacity-50" value={form.cutoffTime ?? ''} onChange={(e) => set('cutoffTime', e.target.value)} />
                        </div>
                      </Field>
                    )}
                  </>)}
                </div>
                <VoyageModal
                  open={!!voyageModal}
                  vesselId={voyageModal?.id ?? null}
                  vesselName={voyageModal?.name ?? ''}
                  start={draftFromBooking({ voyage: form.voyageId ? '' : form.voyage, pol: form.loading.name, polId: form.loading.id, pod: form.destination.name, podId: form.destination.id, polEtd: form.polEtd, podEta: form.podEta })}
                  existing={voyageModal?.id === form.vessel.id ? voyages : []}
                  onClose={() => setVoyageModal(null)}
                  onSaved={(v) => { setVoyageModal(null); reloadVoyages(); pickVoyage(v) }}
                />
              </BkCard>
            )}

            {name === 'Containers' && (
              <BkCard title={fcl ? 'Containers and cargo' : 'Cargo'}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Field label="Commodity *"><input className="bk-input" value={form.commodity} onChange={(e) => set('commodity', e.target.value)} /></Field>
                  <Field label="Packages" error={packagesProblem(form.packages, true) ?? undefined}><input className="bk-input" value={form.packages} onChange={(e) => set('packages', e.target.value)} /></Field>
                  <Field label="Gross weight (kg)"><input className="bk-input bk-mono" inputMode="decimal" value={form.grossWeight} onChange={(e) => set('grossWeight', e.target.value.replace(/[^0-9.]/g, ''))} /></Field>
                </div>
                {fcl && heavy && <p className="mt-2 text-[12px] font-medium text-amber-700 dark:text-amber-300" role="note">{heavy}</p>}
                {fcl && (
                  <div className="mt-4">
                    {/* Final decisions (15 Dec): containers are booked as quantity × type (10 × 20GP, 3 × 40HC). Blank rows of those types follow; numbers can wait. */}
                    <div className="mb-3 space-y-2">
                      <p className="bk-label">Containers *</p>
                      {conGroups(form.cons).map((g, gi) => (
                        <div key={gi} className="flex flex-wrap items-center gap-2">
                          <CountBox className="bk-input bk-mono !h-[42px] !w-16 shrink-0 text-center" value={String(g.n)} max={99}
                            onChange={(v) => set('cons', fromGroups(form.cons, conGroups(form.cons).map((x, j) => (j === gi ? { ...x, n: Number(v) } : x))))} />
                          <span className="bk-caption">×</span>
                          <div className="min-w-[8rem] max-w-[12rem] flex-1"><MasterPicker master="container_type" value={g.type} onPick={(p) => set('cons', fromGroups(form.cons, conGroups(form.cons).map((x, j) => (j === gi ? { ...x, type: p.name } : x))))} onClear={() => set('cons', fromGroups(form.cons, conGroups(form.cons).map((x, j) => (j === gi ? { ...x, type: '' } : x))))} placeholder="20GP, 40HC" /></div>
                          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" aria-label="Remove this type" title="Remove these containers" onClick={() => set('cons', fromGroups(form.cons, conGroups(form.cons).filter((_, j) => j !== gi)))}><Trash2 size={13} aria-hidden="true" /></button>
                        </div>
                      ))}
                      <div ref={pile} className="flex flex-wrap items-center gap-3">
                        <button type="button" className="bk-btn bk-btn-secondary bk-btn-sm" onClick={(e) => { set('cons', [...form.cons, { type: '', no: '' }]); toNewLine(e, 'How many containers of this type') }}>{form.cons.length ? 'Add another type' : 'Add containers'}</button>
                        {form.cons.length > 0 && <span className="bk-caption">{form.cons.length} container{form.cons.length === 1 ? '' : 's'}: {mixSummary(groupInOrder(form.cons.map((c) => c.type)))}</span>}
                      </div>
                    </div>
                    {form.cons.some((c) => !c.type.trim()) && <p className="bk-danger mb-2 text-[11px]" role="alert">Every container needs a size and type before the booking can be saved.</p>}
                    <div className="overflow-x-auto">
                    <table className="bk-table">
                      <thead><tr><th>Type *</th><th>Container no. (if known)</th><th aria-label="Remove" /></tr></thead>
                      <tbody>
                        {form.cons.map((c, i) => (
                          <tr key={i}>
                            <td className="w-[45%] py-1.5 max-sm:w-[38%]"><MasterPicker master="container_type" value={c.type} onPick={(p) => set('cons', form.cons.map((x, j) => (j === i ? { ...x, type: p.name } : x)))} onClear={() => set('cons', form.cons.map((x, j) => (j === i ? { ...x, type: '' } : x)))} placeholder="20GP, 40HC" /></td>
                            <td className="py-1.5">
                              <span className="relative block">
                                <input className="bk-input bk-mono pr-7 max-sm:px-2 max-sm:pr-6" value={c.no} aria-label={`Number of container ${i + 1}`} aria-invalid={!!boxProblem(form.cons, i)} style={boxProblem(form.cons, i) ? { boxShadow: 'inset 0 0 0 1.5px var(--bk-danger)' } : undefined}
                                  onChange={(e) => set('cons', form.cons.map((x, j) => (j === i ? { ...x, no: e.target.value.toUpperCase() } : x)))} placeholder="ABCU1234567" />
                                <span className="max-sm:hidden"><ContainerNoTick value={c.no} /></span>
                              </span>
                              {boxProblem(form.cons, i) && <p className="bk-danger mt-1 text-[11px]" role="alert">{boxProblem(form.cons, i)}</p>}
                            </td>
                            <td className="w-10"><button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" aria-label="Remove this container" title="Remove this container (the number goes down by one)" onClick={() => set('cons', form.cons.filter((_, j) => j !== i))}><Trash2 size={13} aria-hidden="true" /></button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <span className="bk-caption self-center">{form.cons.length ? 'Container numbers can stay blank and be typed later on the booking.' : 'Add the containers as quantity × type: one row is made for each.'}</span>
                    </div>
                    {form.cons.length > MANY && <p className="mt-1 text-[12px] font-medium text-amber-700 dark:text-amber-300" role="note">{form.cons.length} containers on one booking. Is that right?</p>}
                  </div>
                )}
              </BkCard>
            )}

            {name === 'Rates' && admin && <RatesStep form={form} set={set} />}

            {name === 'Review' && <Review form={form} admin={admin} />}
          </div>

          <aside className="space-y-4">
            {admin
              ? <><LaneMemoryNew customer={form.customer} pol={form.loading} pod={form.destination} /><CustomerCheck customer={form.customer} /></>
              : <LastBooking customer={form.customer} onUse={(b) => {
                  dirty.current = true
                  setForm((f) => ({
                    ...f,
                    agent: f.agent.name ? f.agent : b.agent_name ? { id: b.agent_ref ?? null, name: b.agent_name } : f.agent,
                    line: f.line.name ? f.line : b.line_name ? { id: b.line_id ?? null, name: b.line_name } : f.line,
                    commodity: f.commodity.trim() ? f.commodity : b.commodity ?? '',
                    cons: f.cons.length ? f.cons : b.containerTypes.flatMap((t) => Array.from({ length: t.n }, () => ({ type: t.t, no: '' }))),
                  }))
                }} />}
            {!admin && <p className="bk-caption">Rates are added by an Admin after you save.</p>}
          </aside>
        </div>
      </div>
    </Modal>
    </>
  )
}

const pick = (p: PickedMaster): Pick => ({ id: p.id, name: p.name, pending: p.pending })

/** F70: what is wrong with a typed container number: its form, its check digit, or the same number twice. Blank is fine, it can be typed later. */
const boxProblem = (cons: ContRow[], i: number): string | null => {
  const no = cleanContainerNo(cons[i].no)
  if (!no) return null
  return containerNoFormatProblem(no) ?? (cons.some((x, j) => j < i && cleanContainerNo(x.no) === no) ? `${no} is typed twice.` : null)
}

const trimPick = (p: Pick): Pick => ({ ...p, name: p.name.trim() })
function trimForm(f: Form): Form {
  return { ...f, customer: trimPick(f.customer), agent: trimPick(f.agent), loading: trimPick(f.loading), destination: trimPick(f.destination), fpod: trimPick(f.fpod),
    line: trimPick(f.line), vessel: trimPick(f.vessel), voyage: f.voyage.trim(), commodity: f.commodity.trim(), packages: f.packages.trim(),
    grossWeight: f.grossWeight.trim(), customerRef: f.customerRef.trim(), notes: f.notes.trim(),
    cons: f.cons.map((c) => ({ type: c.type.trim(), no: c.no.trim() })) }
}

function Field({ label, children, pending, error, wide }: { label: string; children: ReactNode; pending?: boolean; error?: string; wide?: boolean }) {
  // the label names a plain box or list for a screen reader (the pickers and date boxes name themselves), as on the NVOCC form
  const named = isValidElement<{ 'aria-label'?: string }>(children) && ['input', 'select', 'textarea'].includes(children.type as string) && !children.props['aria-label'] ? cloneElement(children, { 'aria-label': label.replace(/ \*$/, '') }) : children
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <p className="bk-label mb-1 flex items-center gap-1.5">{label}{pending && <Chip kind="customs" title="Added from a booking; usable now, an Admin approves it">Pending</Chip>}</p>
      {named}
      {error && <p className="bk-danger mt-1 text-[11px]" role="alert">{error}</p>}
    </div>
  )
}

const RATE_KEYS = ['sell', 'incentive', 'buy', 'rebate'] as const
const RATE_NAME = { sell: 'Ocean freight', incentive: 'Incentive', buy: 'Buy', rebate: 'Rebate' } as const
const belowZero = (v: string | undefined) => (v ?? '').trim().startsWith('-')

function RatesStep({ form, set }: { form: Form; set: <K extends keyof Form>(k: K, v: Form[K]) => void }) {
  const types = [...new Set(form.cons.map((c) => c.type.trim()).filter(Boolean))]
  const rows: RateRow[] = types.map((t) => form.rates.find((r) => r.type === t) ?? { type: t, sell: '', buy: '', paid: '', rebate: '', incentive: '' })
  const qty = (t: string) => form.cons.filter((c) => c.type.trim() === t).length
  const upd = (t: string, k: (typeof RATE_KEYS)[number], v: string) => set('rates', rows.map((r) => (r.type === t ? { ...r, [k]: v.replace(/[^0-9.-]/g, '').replace(/(?!^)-/g, '') } : r)))
  const sum = (f: (r: RateRow) => number | null) => rows.reduce((s, r) => s + (f(r) ?? 0) * qty(r.type), 0), tot = (k: 'buy' | 'rebate' | 'incentive') => sum((r) => optNum(r[k]))
  const sellOf = (r: RateRow) => finalSell(optNum(r.sell), optNum(r.incentive)), paidOf = (r: RateRow) => payableToLine(optNum(r.buy), optNum(r.rebate))
  const rb = form.rebate ?? { dir: 'from' as RebateDir, party: NONE }, rebHead = rebateHead(rb.dir, rb.party.id, rb.party.name), profit = agentProfit(sum(sellOf), tot('buy'), tot('incentive'))
  return (
    <BkCard title="Rates" tag={<AdminOnlyTag />}>
      {!rows.length ? <p className="bk-muted text-[13px]">Add containers first, or set the rates on the booking's Rates tab after saving.</p> : (
        <>
          <div className="overflow-x-auto">
          <table className="min-w-[46rem] bk-table">
            <thead>
              <tr className="rc-over" data-testid="new-rate-steps"><th colSpan={2} /><th colSpan={3} className="sell"><b>1. Sell</b>{rows.some((r) => !optNum(r.sell)) && <span className="bk-chip bk-chip-customs ml-2">Put this in first</span>}</th><th colSpan={3}><b>2. Buy</b></th></tr>
              <tr><th>Type</th><th className="text-right">Qty</th><th className="rc-sell text-right">Ocean freight (USD)</th><th className="rc-sell text-right">Incentive (USD)</th><th className="rc-sell text-right">Final sell (USD)</th><th className="text-right">Buy (USD)</th><th className="text-right">{rebHead} (USD)</th><th className="text-right">Payable to line (USD)</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.type}>
                  <td className="bk-mono">{r.type}</td>
                  <td className="bk-mono text-right">{qty(r.type)}</td>
                  {RATE_KEYS.map((k) => (
                    <Fragment key={k}>
                      <td className={`w-[15%] ${k === 'sell' || k === 'incentive' ? 'rc-sell' : ''}`}>
                        <input className={`bk-input bk-mono text-right ${AMT[k]}`} inputMode="decimal" aria-label={`${RATE_NAME[k]} per ${r.type}`} value={r[k] ?? ''} onChange={(e) => upd(r.type, k, e.target.value)} />
                        {belowZero(r[k]) && <p className="bk-danger mt-1 text-right text-[10px]" role="alert">Not below zero</p>}
                      </td>
                      {k === 'incentive' && <td className={`rc-sell bk-mono text-right ${AMT.sell}`}>{sellOf(r) === null ? '–' : usd(sellOf(r)!)}
                        {lossPerBox(sellOf(r), optNum(r.buy), optNum(r.incentive)) !== null && <p className="bk-amber mt-1 text-right text-[11px] font-semibold" style={{ whiteSpace: 'nowrap' }} role="status">{usd(lossPerBox(sellOf(r), optNum(r.buy), optNum(r.incentive)))} loss each</p>}</td>}
                      {k === 'rebate' && <td className={`bk-mono text-right ${AMT.paid}`}>{paidOf(r) === null ? '–' : usd(paidOf(r)!)}</td>}
                    </Fragment>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <p className="bk-caption mt-2">Per container, none required. Totals: final sell <b className="amt-sell"><RollFigure value={usd(sum(sellOf))} /></b>, buy <b className="amt-buy"><RollFigure value={usd(tot('buy'))} /></b>, profit <b className={`font-semibold ${profitTone(profit)}`}><RollFigure value={usd(profit)} /></b>, incentive <b className="amt-incentive"><RollFigure value={usd(tot('incentive'))} /></b>, payable to line <b className="amt-line"><RollFigure value={usd(sum(paidOf))} /></b>, {rebHead.replace(/^Rebate/, 'rebate')} <b className="amt-rebate"><RollFigure value={usd(tot('rebate'))} /></b>. Final sell = ocean freight + incentive. Profit = ocean freight − buy. Payable to line = buy + rebate.</p>
          {tot('buy') > 0 && <p className="bk-note bk-note-warn mt-2" role="status" data-testid="new-buy-lock">Buy will be saved as {rows.filter((r) => optNum(r.buy)).map((r) => `${usd(optNum(r.buy)!)} per ${r.type}`).join(', ')}. It cannot be changed after the booking is saved, by anyone.</p>}
        </>
      )}
    </BkCard>
  )
}

function Review({ form, admin }: { form: Form; admin: boolean }) {
  const rksCo = useFeature('booking_small') // RKS always, Kinetic by its switch (C10)
  const rows: [string, ReactNode][] = [
    ['Type and mode', `${form.bookingType ?? '—'} · ${form.mode}`],
    ['Customer', form.customer.name],
    ...(rksCo && form.sameParty !== false && form.customer.name ? [[form.bookingType === 'Export' ? 'Shipper' : 'Consignee', form.customer.name] as [string, ReactNode]] : []),
    ['Overseas agent', form.agent.name],
    ['Booking received on', bkDate(form.receivedOn)],
    ['Freight terms', form.mblTerms && form.hblTerms ? `${form.mblTerms} shipment · MBL ${form.mblTerms}, HBL ${form.hblTerms}` : ''],
    ['Customer reference', form.customerRef],
    ['Route', form.loading.name || form.destination.name ? `${form.loading.name || '?'} to ${form.destination.name || '?'}${form.fpod.name ? `, then ${form.fpod.name}` : ''}` : ''],
    ['Line', form.line.name],
    ['Vessel', form.vessel.name ? `${form.vessel.name}${form.voyage ? ` / ${form.voyage}` : ''}` : ''],
    ['ETD / ETA', form.polEtd || form.podEta ? `${bkDate(form.polEtd) || '-'} / ${bkDate(form.podEta) || '-'}` : ''],
    ...(form.bookingType === 'Export' && form.mode !== 'Air' ? [['Gate-in cut-off', bkDate(form.cutoff ?? '')] as [string, ReactNode]] : []),
    ['Cargo', [form.commodity, form.packages && (/[a-z]/i.test(form.packages) ? form.packages : `${form.packages} packages`), form.grossWeight && `${form.grossWeight} kg`].filter(Boolean).join(', ')],
    ['Containers', form.cons.length ? mixSummary(groupInOrder(form.cons.map((c) => c.type || '?'))) : ''],
    ['Notes', form.notes],
  ]
  const pend = [form.agent, form.loading, form.destination, form.fpod, form.line, form.vessel].filter((p) => p.pending).map((p) => p.name)
  return (
    <BkCard title="Review">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k}><dt className="bk-label">{k}</dt><dd className="text-[13px]">{v || <span className="bk-muted">—</span>}</dd></div>
        ))}
      </dl>
      {pend.length > 0 && <p className="bk-note bk-note-warn mt-3">Pending master entries: {pend.join(', ')}. They can be used now; an Admin approves them.</p>}
      <SameJobNote kind="freight" customer={form.customer} direction={form.bookingType} pol={form.loading} pod={form.destination} etd={form.mode === 'Air' ? '' : form.polEtd} />
      {admin && <ReviewRates form={form} />}
    </BkCard>
  )
}

/** Admin only: sell, buy and profit of each container type before Confirm, a loss in red. */
function ReviewRates({ form }: { form: Form }) {
  const rows = form.rates.filter((r) => r.type && (Number(r.sell) || Number(r.buy) || Number(r.paid) || Number(r.rebate)))
  if (!rows.length) return null
  return (
    <div className="mt-3" data-testid="review-rates">
      <p className="bk-label flex items-center gap-2">Rates, saved with the booking <AdminOnlyTag /></p>
      {rows.map((r) => {
        const n = form.cons.filter((c) => c.type.trim() === r.type).length, sell = finalSell(optNum(r.sell), optNum(r.incentive)), buy = optNum(r.buy), profit = agentProfit(n * (sell ?? 0), n * (buy ?? 0), n * (optNum(r.incentive) ?? 0))
        return (
          <p key={r.type} className="mt-1 text-[13px]"><b className="bk-mono font-semibold">{n} × {r.type}</b>: sell <span className="amt-sell">{sell ? usd(sell) : 'not entered'}</span>, buy <span className="amt-buy">{buy ? usd(buy) : 'not entered'}</span>
            {sell && buy ? <>, <span className={profit < 0 ? 'bk-danger font-semibold' : ''}>{profit < 0 ? `a loss of ${usd(-profit)} on all containers. Check the sell and the buy.` : `profit ${usd(profit)}`}</span></> : null}</p>
        )
      })}
    </div>
  )
}

const typedUsd = (n: number | null | undefined) => (n ? usd(n) : 'not entered')
interface LaneRow { ff_id: string; ref: string; created_on: string; sell_usd: number | null; buy_usd: number | null; rebate_usd?: number | null }
/** Admin only: the last 3 bookings for this customer on this POL to POD, with sell, buy and rebate. Needs 0622; the database returns nothing to staff. */
function LaneMemoryNew({ customer, pol, pod }: { customer: Pick; pol: Pick; pod: Pick }) {
  const [rows, setRows] = useState<LaneRow[] | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    setRows(null); setMissing(false)
    if (!customer.id || !pol.id || !pod.id) return
    let live = true
    void Promise.resolve(supabase.rpc('rks_lane_memory_new', { p_party: customer.id, p_pol: pol.id, p_pod: pod.id })).then(({ data, error }) => {
      if (!live) return
      if (error) setMissing(true); else setRows(((data as LaneRow[] | null) ?? []).slice(0, 3))
    })
    return () => { live = false }
  }, [customer.id, pol.id, pod.id])
  return (
    <BkCard title="Last bookings on this lane" tag={<AdminOnlyTag />}>
      {!customer.id || !pol.id || !pod.id ? <p className="bk-caption">Pick the customer, POL and POD to see the last 3 bookings on this lane.</p>
        : missing ? <p className="bk-caption">Past bookings for this lane are not available yet.</p>
        : rows === null ? <p className="bk-caption">Loading</p>
        : rows.length === 0 ? <p className="bk-caption">No earlier booking for this customer on this lane.</p>
        : (
          <ul className="bk-divide">
            {rows.map((r) => (
              <li key={r.ff_id} className="py-2">
                <Link to={`/freight/${r.ref}`} className="bk-link bk-mono text-[12px]">{r.ref}</Link> <span className="bk-caption">{bkDate(r.created_on, true)}</span>
                <p className="bk-mono text-[11px] bk-text-2">Sell <b className="amt-sell">{typedUsd(r.sell_usd)}</b> · Buy <b className="amt-buy">{typedUsd(r.buy_usd)}</b>{r.rebate_usd ? <> · Rebate <b className="amt-rebate">{usd(r.rebate_usd)}</b></> : null}</p>
              </li>
            ))}
          </ul>
        )}
    </BkCard>
  )
}

/** 17 Dec (SQL 1275): IEC and GSTIN no longer stop a booking. Under the customer, a note says what the party is missing; the booking still saves. */
function CustomerMissingNote({ partyId }: { partyId?: string | null }) {
  const [list, setList] = useState<MissingDetail[] | null>(null)
  useEffect(() => {
    setList(null)
    if (!partyId) return
    let live = true
    void supabase.from('parties').select('*').eq('id', partyId).maybeSingle().then(({ data }) => {
      if (!live || !data) return
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p = data as any
      setList(missingDetails({ gstin: p.gstin, iec: p.iec, country: p.country, state: p.state, address: p.address_line ?? p.address_raw, email: p.email,
        tags: p.roles, customerType: p.customer_type, gstTreatment: p.gst_treatment, gstNoneConfirmedAt: p.gst_none_confirmed_at, partyType: p.party_type }))
    })
    return () => { live = false }
  }, [partyId])
  if (!partyId || !list?.length) return null
  const gst = list.some((d) => d.key === 'gstin')
  return (
    <p className="mt-1 text-[11.5px] text-accent-orange" data-testid="customer-missing">
      This party is missing {missingText(list)}. The booking still saves{gst ? ', but the GSTIN is needed before an invoice can be made' : ''}. <Link to={`/customers/${partyId}`} target="_blank" className="bk-link">Open the party</Link>
    </p>
  )
}

/** Admin only: outstanding, overdue and KYC for the customer. No credit limit (left out on purpose). */
function CustomerCheck({ customer }: { customer: Pick }) {
  const gate = usePartyGate(customer.id) // the same rule as the red KYC box (28 Dec: it said Complete for a blocked customer)
  const [d, setD] = useState<{ count: number; amount: number; outstanding?: number | null; tax?: number; proforma?: number; held_n?: number; held_inr?: number } | null>(null)
  useEffect(() => {
    setD(null)
    if (!customer.id) return
    let live = true
    void (async () => {
      const [od, cc] = await Promise.all([
        supabase.rpc('customer_overdue', { p_party: customer.id }),
        supabase.rpc('rks_customer_check', { p_party: customer.id }),
      ])
      if (!live) return
      const o = (od.data as { count?: number; amount?: number } | null) ?? {}
      const c = (cc.data as { outstanding?: number; tax?: number; proforma?: number; late_n?: number; late_inr?: number; held_n?: number; held_inr?: number } | null) ?? null
      // kr/066 (SQL 4032): the same figure as Finance, approved proformas too; before it is run the overdue of tax invoices stands
      setD({ count: c?.late_n ?? o.count ?? 0, amount: c?.late_inr ?? o.amount ?? 0, outstanding: c?.outstanding ?? null, tax: c?.tax, proforma: c?.proforma, held_n: c?.held_n, held_inr: c?.held_inr })
    })()
    return () => { live = false }
  }, [customer.id])
  return (
    <BkCard title="Customer check" tag={<AdminOnlyTag />}>
      {!customer.id ? <p className="bk-caption">Pick a customer.</p> : !d ? <p className="bk-caption">Loading</p> : (
        <dl className="space-y-1.5 text-[12px]">
          <div className="flex justify-between"><dt className="bk-muted">Outstanding</dt><dd className="bk-mono">{d.outstanding === null || d.outstanding === undefined ? <span className="bk-caption">Not available yet</span> : inr(d.outstanding)}</dd></div>
          {!!d.outstanding && d.proforma !== undefined && <>
            <div className="flex justify-between pl-3"><dt className="bk-caption">Tax invoices</dt><dd className="bk-mono">{inr(d.tax ?? 0)}</dd></div>
            <div className="flex justify-between pl-3"><dt className="bk-caption">Unpaid proformas</dt><dd className="bk-mono">{inr(d.proforma)}</dd></div>
          </>}
          <div className="flex justify-between"><dt className="bk-muted">Overdue</dt><dd className={`bk-mono ${d.count ? 'bk-danger font-semibold' : ''}`}>{d.count ? `${inr(d.amount)} (${d.count})` : 'None'}</dd></div>
          <div className="flex justify-between"><dt className="bk-muted">KYC</dt><dd className={gate?.blocked ? 'bk-danger font-semibold' : ''}>{!gate ? <span className="bk-caption">Not available yet</span> : gate.status === 'Full' ? 'Complete' : gate.status === 'None' ? 'Not done' : gate.status}</dd></div>
          {!!d.held_n && <p className="bk-caption">Not counted: {inr(d.held_inr ?? 0)} on {d.held_n} proforma{d.held_n === 1 ? '' : 's'} without approval</p>}
        </dl>
      )}
    </BkCard>
  )
}

type LastRow = LastCols & { containerTypes: { t: string; n: number }[] }
interface LastCols { ref: string; created_at: string | null; agent_ref: string | null; agent_name: string | null; line_id: string | null; line_name: string | null; commodity: string | null; cha_name: string | null; free_days: number | null }
/** Staff: the last booking for this customer, with Use these details (agent, line, containers, commodity). No money. Read for the picked customer, so it is right on a fresh page too. */
function LastBooking({ customer, onUse }: { customer: Pick; onUse: (b: LastRow) => void }) {
  const [b, setB] = useState<LastRow | null | undefined>(undefined) // undefined: being read
  const [bad, setBad] = useState(false)
  useEffect(() => {
    setB(undefined); setBad(false)
    if (!customer.name) return
    let live = true
    void (async () => {
      const cols = 'id, ref, created_at, agent_ref, agent_name, line_id, line_name, commodity, cha_name, free_days'
      const read = () => supabase.from('ff_shipments').select(cols).is('deleted_at', null).eq('is_test', false).order('created_at', { ascending: false }).limit(1)
      let res = customer.id ? await read().eq('booking_party_id', customer.id) : null
      // an older booking holds the customer as text only
      if (!res?.error && !res?.data?.length) res = await read().ilike('customer_name', customer.name.trim().replace(/[\\%_]/g, '\\$&'))
      if (!live) return
      if (res.error) { setBad(true); return }
      const row = (res.data as unknown as (LastCols & { id: string })[])[0]
      if (!row) { setB(null); return }
      const { data: boxes } = await supabase.from('ff_containers').select('size_type').eq('ff_shipment_id', row.id).order('created_at')
      const n = new Map<string, number>()
      for (const x of (boxes as { size_type: string | null }[] | null) ?? []) if (x.size_type) n.set(x.size_type, (n.get(x.size_type) ?? 0) + 1)
      if (live) setB({ ...row, containerTypes: [...n].map(([t, c]) => ({ t, n: c })) })
    })().catch(() => { if (live) setBad(true) })
    return () => { live = false }
  }, [customer.id, customer.name])
  const [used, setUsed] = useState(false)
  useEffect(() => setUsed(false), [b?.ref])
  return (
    <BkCard title="Last booking for this customer">
      {!customer.name ? <p className="bk-caption">Pick a customer.</p> : bad ? <p className="bk-caption">The last booking could not be read.</p> : b === undefined ? <p className="bk-caption">Loading</p> : !b ? <p className="bk-caption">No earlier booking for this customer.</p> : (
        <div className="space-y-2 text-[12px]">
          <p><Link to={`/freight/${b.ref}`} className="bk-link bk-mono">{b.ref}</Link> <span className="bk-caption">{bkDate(b.created_at, true)}</span></p>
          <dl className="space-y-1">
            <Row k="Agent" v={b.agent_name} /><Row k="Line" v={b.line_name} />
            <Row k="Containers" v={b.containerTypes.map((t) => `${t.n} x ${t.t}`).join(', ')} />
            <Row k="Commodity" v={b.commodity} /><Row k="CHA" v={b.cha_name} /><Row k="Free days" v={b.free_days ? String(b.free_days) : ''} />
          </dl>
          <button type="button" className="bk-btn bk-btn-sm" disabled={used} onClick={() => { onUse(b); setUsed(true) }}>{used ? 'Used' : 'Use these details'}</button>
          <p className="bk-caption">Fills only the fields that are still empty. CHA and free days go on Shipment details after saving.</p>
        </div>
      )}
    </BkCard>
  )
}
const Row = ({ k, v }: { k: string; v?: string | null }) => <div className="flex justify-between gap-2"><dt className="bk-muted">{k}</dt><dd className="truncate">{v || '-'}</dd></div>

/** The containers as quantity × type groups, in the order the types were first added (a blank type is its own group). */
function conGroups(cons: ContRow[]): { type: string; n: number }[] {
  const out: { type: string; n: number }[] = []
  for (const c of cons) { const t = c.type.trim(); const g = out.find((x) => x.type === t); if (g) g.n++; else out.push({ type: t, n: 1 }) }
  return out
}
/** Rebuild the container rows from the groups, keeping numbers already typed for each type. */
function fromGroups(cons: ContRow[], groups: { type: string; n: number }[]): ContRow[] {
  const pool = new Map<string, string[]>()
  for (const c of cons) { if (!c.no.trim()) continue; const t = c.type.trim(); pool.set(t, [...(pool.get(t) ?? []), c.no]) }
  return groups.flatMap((g) => Array.from({ length: Math.max(0, g.n) }, () => ({ type: g.type, no: pool.get(g.type)?.shift() ?? '' })))
}
