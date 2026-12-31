import { useStack } from '../ui/useTouches'
import { callMissing } from '../../lib/touches'
import { cloneElement, isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toNewLine, useStepFocus } from '../ui/useStepFocus'
import { Link } from 'react-router-dom'
import { Check, Plus, Trash2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { OldFormNote, checkVersion } from '../../lib/appVersion'
import { stopAtBadDate } from '../../lib/badDate'
import { MasterPicker, type PickedMaster } from '../masters/MasterPicker'
import { PartySearchField } from './PartySearchField'
import { ItemPickField } from '../invoicing/ItemSearch'
import { BkCard, AdminOnlyTag, Chip, bkDate, todayIst, useIsAdmin } from '../rks-booking/ui'
import { awaitBookingInsert, useDataStore, type BookingFormKey } from '../../store/useDataStore'
import { alreadySaved, newFormKey, notConfirmed } from '../../lib/saveOnce'
import { clearLost } from '../../lib/connectionNote'
import { useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { isUuid } from '../../lib/uuid'
import { useCompanyKind } from '../../lib/company'
import { usePartyGate } from '../../lib/kycBlock'
import { PartyKycBlockLine } from '../kyc/KycBlock'
import { useFeature } from '../../lib/features'
import { linkEnquiryToNvocc } from '../kinetic/klEnquiries'
import type { Booking, ChargeLine, ContainerLineItem } from '../../lib/types'
import {
  NO_PICK, boxLineProblems, boxRowsFromLines, emptyNvForm, laneProblem, nvAllNeeded, nvNeed, nvSteps,
  partyTexts, podIsPol, pricedLine, sailedBeforeBooking, transitDays, wholeNumber,
  agentAsked, withAskedAgents, type NvForm, type NvPick, type NvStep,
} from './nvoccRules'
import { MANY, averageDoubt } from '../../lib/boxChecks'
import { packagesProblem, transitNote } from '../../lib/bookingChecks'
import { CountBox } from '../booking/CountBox'
import { SameJobNote } from '../booking/SameJobNote'
import { FreeDaysFields, freeSummary, typedRows, useStandardFree, type StandardFree } from './FreeDaysFields'

interface Props {
  open: boolean
  onClose: () => void
  onCreated: (bookingId: string) => void
  /** A saved draft to carry on with (rks_booking_drafts, payload.kind 'nvocc'). */
  draft?: { id: string; step: number; payload: Record<string, unknown> } | null
  /** Change 6 at Kinetic (19 Dec): opened by an enquiry's Convert to NVOCC booking (Admin only). The form starts filled from it, and
   *  the booking, once confirmed, is linked back to the enquiry (klEnquiries.linkEnquiryToNvocc). */
  fromEnquiry?: { id: string; no: string; form: Partial<NvForm> } | null
  /** Filled in already on a fresh booking (the customer, from the top search) */
  start?: Partial<NvForm> | null
}

/** 26 Dec: stands at the Indian end in place of an agent */
const OURS = 'Kinetic (we are the agent there)'
const pick = (p: PickedMaster): NvPick => ({ id: p.id, name: p.name, pending: p.pending, country: (p.row?.raw?.country as string | null | undefined) ?? null })

/**
 * New NVOCC booking (Kinetic, audit rows 008 and 009). The same layout as RKS's New booking (rks-booking/NewBooking): steps
 * Basics, Route and vessel, Containers and cargo, Rates (Admin only) and Review, the shared pickers with Add to master, and a
 * footer that says what each step still needs. Plan part 2 (18 Dec): Save draft keeps the form, as on the freight list, in the same
 * drafts table (rks_booking_drafts, marked kind 'nvocc' so it lists only on the NVOCC page). A draft has no booking number; Confirm
 * booking makes the booking and removes the draft. Rates are never kept in a draft, and an MSDS file is not kept in
 * any draft. Closing the form asks once when something was typed since the last save.
 */
export function NewBookingWizard({ open, onClose, onCreated, draft, fromEnquiry, start }: Props) {
  const admin = useIsAdmin()
  const me = useCurrentUser()
  const createBooking = useDataStore((s) => s.createBooking)
  const bookings = useDataStore((s) => s.bookings)
  const [form, setForm] = useState<NvForm>(() => emptyNvForm(todayIst()))
  const [step, setStep] = useState(0)
  const stepList = useRef<HTMLOListElement>(null)
  useStepFocus(stepList, step)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [msds, setMsds] = useState<File | null>(null)
  const dirty = useRef(false)
  // kr/073: the booking's own id, given when the form opens and kept in its draft: a save repeated after a dropped line finds the same booking
  const key = useRef<BookingFormKey>({ id: '' })
  const sent = useRef('') // what the first press sent, when its answer never came
  const [draftId, setDraftId] = useState<string | null>(null)
  const [draftMsg, setDraftMsg] = useState('')
  const [enquiry, setEnquiry] = useState<{ id: string; no: string } | null>(null)
  const today = todayIst()
  const steps = useMemo(() => nvSteps(admin), [admin])
  const name: NvStep = steps[Math.min(step, steps.length - 1)]
  const set = useCallback(<K extends keyof NvForm>(k: K, v: NvForm[K]) => { dirty.current = true; setDraftMsg(''); setForm((f) => ({ ...f, [k]: v })) }, [])

  useEffect(() => {
    if (!open) return
    const saved = draft?.payload?.kind === 'nvocc' && draft.payload.form && typeof draft.payload.form === 'object' ? draft.payload.form as Partial<NvForm> : null
    setForm(saved ? { ...emptyNvForm(todayIst()), ...saved } : fromEnquiry ? { ...emptyNvForm(todayIst()), ...fromEnquiry.form } : { ...emptyNvForm(todayIst()), ...start })
    setStep(saved ? Math.max(0, Math.min((draft?.step ?? 1) - 1, steps.length - 1)) : 0)
    setDraftId(saved && draft ? draft.id : null); setDraftMsg('')
    // a draft made from an enquiry keeps the enquiry, so the booking is still linked when the draft is confirmed later
    const dEnq = saved && typeof draft?.payload?.enquiryId === 'string' ? { id: draft.payload.enquiryId as string, no: String(draft.payload.enquiryNo ?? '') } : null
    setEnquiry(dEnq ?? (!saved && fromEnquiry ? { id: fromEnquiry.id, no: fromEnquiry.no } : null))
    const kept = saved ? draft?.payload?.saveKey : null
    key.current = isUuid(kept) ? { id: kept, tried: true } : { id: newFormKey() }
    sent.current = ''
    setError(''); setMsds(null); setBusy(false); dirty.current = !saved && !!fromEnquiry
  }, [open, draft, fromEnquiry, start]) // eslint-disable-line react-hooks/exhaustive-deps

  // Save draft (plan part 2): the form as typed, no booking number. Rates are never kept in a draft: a draft row can be
  // read by the staff member who started it, so buy and sell must not land there (Admin re-enters them on confirm)
  const saveDraft = async (): Promise<string | null> => {
    if (busy) return null
    const f: NvForm = { ...form, charges: [] }
    const row = {
      title: `${f.customer.name.trim() || 'New NVOCC booking'}${f.loading.name || f.destination.name ? `: ${f.loading.name || '?'} to ${f.destination.name || '?'}` : ''}`.slice(0, 160),
      step: step + 1, payload: { kind: 'nvocc', form: f, saveKey: key.current.id, ...(enquiry ? { enquiryId: enquiry.id, enquiryNo: enquiry.no } : {}) }, created_by_name: me?.name ?? null, updated_at: new Date().toISOString(),
    }
    const res = draftId
      ? await supabase.from('rks_booking_drafts').update(row).eq('id', draftId)
      : await supabase.from('rks_booking_drafts').insert(row).select('id').single()
    if (res.error) { setDraftMsg(`Draft not saved: ${res.error.message}`); return null }
    const id = draftId || (res.data as { id: string } | null)?.id || null
    if (!draftId && id) setDraftId(id)
    dirty.current = false
    setDraftMsg(`Draft saved. It shows on NVOCC bookings as Not yet confirmed and has no booking number yet.${f.hazardous && msds ? ' The MSDS file is not kept in a draft: attach it again before you confirm.' : ''}`)
    return id
  }

  // 1730 (change 5): while Kinetic's KYC block is on, a customer with Partial or No KYC cannot get a new booking. Basics names it,
  // Next and Confirm booking stay grey, and a red line shows under the customer. Nothing changes while the block is off.
  const kinetic = useCompanyKind() === 'kinetic'
  const kycGate = usePartyGate(kinetic ? form.customer.id : null)
  const kycNeed = kycGate?.blocked && form.customer.id ? [`full KYC for ${form.customer.name.trim() || 'this customer'} (KYC ${kycGate.status})`] : []
  const needOf = (s: NvStep) => (s === 'Basics' ? [...nvNeed(s, form, today), ...kycNeed] : nvNeed(s, form, today))
  const stepNeeded = needOf(name)
  const free = useStandardFree(open, form)
  const allNeeded = [...nvAllNeeded(form, admin, today), ...kycNeed]

  const close = () => {
    if (busy) return
    if (dirty.current && !window.confirm(draftId ? 'Close this form? Changes since you last saved the draft are not kept.' : 'Close this form? What you typed is not kept and no booking is made. Save draft keeps it.')) return
    dirty.current = false
    onClose()
  }

  const go = (n: number) => { if (!stopAtBadDate()) setStep(n) }
  const confirm = async () => {
    if (allNeeded.length || busy) return
    setBusy(true); setError('')
    const f = withAskedAgents(form)
    const parties = partyTexts(f)
    const rows = boxRowsFromLines(f.boxes)
    const details: ContainerLineItem[] = rows.map((r) => ({
      containerNo: '', containerType: r.containerType, emptyLaden: 'Laden', noOfPkgs: '', pkgUnit: '', grossWeight: '', netWeight: '', cargoWeight: '',
      sealNo: '', customSealNo: '', pickupDate: null, gateIn: null, sob: null,
    }))
    const total = rows.length
    const transit = wholeNumber(f.transit) ?? transitDays(f.etd, f.eta) ?? 0
    const charges: Omit<ChargeLine, 'id' | 'bookingId'>[] = admin
      ? f.charges.filter(pricedLine).map((c) => ({ chargeCodeId: c.itemId, chargeName: c.name || 'Charge', type: 'sell' as const, amount: Number(c.amount), currency: c.currency, vendorId: null }))
      : []
    const booking: Omit<Booking, 'id' | 'bookingRef' | 'hblNo' | 'cancelled' | 'createdAt' | 'module'> = {
      direction: f.crossTrade ? 'Export' : f.direction ?? 'Export',
      crossTrade: f.crossTrade,
      bookingPartyId: f.customer.id ?? '',
      bookingPartyName: f.customer.name.trim(),
      bookingDate: f.bookingDate,
      principal: f.principal.trim(),
      customerReference: f.customerRef.trim() || undefined,
      shipper: f.shipper.name.trim(),
      consignee: parties.consignee,
      notifyParty: parties.notify,
      originAgentId: f.originAgent.id,
      // the older party-based destination agent is no longer filled (audit row 012): the destination agent is the POD agent from the Agents master
      destinationAgentId: null,
      podAgentId: f.destAgent.id,
      freeDaysOrigin: 0, freeDaysDest: 0, // the database fills the standards in, by container type and origin port (SQL 3571)
      transitTime: transit,
      vesselId: f.vessel.id,
      vesselName: f.vessel.name.trim(),
      voyageNo: f.voyage.trim().toUpperCase(),
      shippingLine: f.line.name.trim() || undefined,
      portOfReceipt: f.receipt.name.trim() || undefined,
      pol: f.loading.name.trim(),
      pod: f.destination.name.trim(),
      finalPlaceOfDischarge: f.fpod.name.trim(),
      etd: f.etd,
      eta: f.eta,
      freightTerms: f.freightTerms || null,
      surveyorId: f.surveyor.id,
      surveyorRefId: f.surveyor.id,
      emptyYardId: f.emptyYard.id,
      depotId: f.emptyYard.id,
      containerType: f.boxes[0]?.type.trim() ?? '',
      containerQty: total,
      numberOfContainers: String(total),
      containerDetails: details,
      containerNos: [],
      costingLater: !charges.length,
      commodity: f.commodity.trim(),
      hsCode: '',
      packages: wholeNumber(f.packages) ?? 0,
      packageType: f.packageType,
      grossWeightKg: Number(f.grossWeight) || 0,
      sealNo: '',
      hazmatStatus: f.hazardous ? 'Haz' : 'Non-Haz',
      hazmatDetails: f.hazardous ? { unNo: f.unNo.trim(), imoClass: f.imoClass.trim() } : undefined,
    }
    const ref = await createBooking(booking, charges, { actor: me?.name ?? 'Ops', isAdmin: admin, key: key.current })
    if (!ref) { setBusy(false); setError('Could not get a booking number. Nothing was made: check the connection and try again.'); return }
    // the store saves in the background; wait for the database's answer before leaving the form
    const out = await awaitBookingInsert(ref)
    if (!out.ok) {
      setBusy(false)
      if (out.lost) sent.current ||= JSON.stringify(form)
      setError(out.lost ? notConfirmed('Confirm booking') : `The booking is not made yet. ${out.message}`)
      void checkVersion() // refused: perhaps this form is from before a release
      return
    }
    const dbId = out.dbId
    const changedSince = !!out.again && !!sent.current && sent.current !== JSON.stringify(form)
    clearLost()
    const warn: string[] = []
    const own = typedRows(f, free)
    if (own.length) {
      const r = await supabase.rpc('kl_free_days_set', { p_booking: dbId, p_rows: own })
      if (r.error) warn.push(`the free days you typed (${r.error.message})`)
    }
    // SQL 1340 adds the two ticks as columns; until it is applied the words above carry them (a missing column is not an error)
    const ticks = await supabase.from('bookings').update({ consignee_to_order: f.consigneeToOrder, notify_same_as_consignee: f.notifySameAsConsignee }).eq('id', dbId)
    if (ticks.error && !/consignee_to_order|notify_same_as_consignee|column|schema cache/i.test(ticks.error.message)) warn.push(`consignee and notify ticks (${ticks.error.message})`)
    if (f.hazardous && msds) {
      const p = `${dbId}/msds/${Date.now()}_${msds.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
      const up = await supabase.storage.from('booking-documents').upload(p, msds, { contentType: msds.type || undefined })
      if (up.error) warn.push(`MSDS (${up.error.message})`)
      else {
        const r = await supabase.from('bookings').update({ msds_path: p }).eq('id', dbId)
        if (r.error) { warn.push(`MSDS (${r.error.message})`); await supabase.storage.from('booking-documents').remove([p]) }
      }
    }
    // change 6 at Kinetic: a booking made from an enquiry is linked back to it and the enquiry marked Won (Admin only: the table refuses staff)
    if (enquiry && admin) {
      const l = await linkEnquiryToNvocc(enquiry.id, dbId, me?.name ?? null)
      const which = enquiry.no ? `enquiry ${enquiry.no}` : 'the enquiry'
      if (l.error) warn.push(`the link to ${which} (${l.error})`)
      else if (!l.linked) warn.push(`the link to ${which} (it is marked Won; the link needs a database update first)`)
    }
    if (draftId) await supabase.from('rks_booking_drafts').delete().eq('id', draftId)
    dirty.current = false
    setBusy(false)
    if (changedSince) window.alert(alreadySaved(`Booking ${ref}`))
    if (warn.length) window.alert(`Booking ${ref} is saved. Not saved: ${warn.join('; ')}. Add them on the booking.`)
    onCreated(ref)
  }

  // staff: the last NVOCC booking for this customer, to copy its details into the empty fields
  const last = useMemo(() => {
    if (!form.customer.name) return null
    const key = form.customer.name.trim().toLowerCase()
    return bookings
      .filter((b) => b.module === 'nvocc' && !b.isTest && !b.demo && ((form.customer.id && b.bookingPartyId === form.customer.id) || (b.bookingPartyName ?? '').trim().toLowerCase() === key))
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0] ?? null
  }, [bookings, form.customer.id, form.customer.name])

  return (
    <Modal
      open={open}
      onClose={close}
      title="New NVOCC booking"
      subtitle={`${enquiry ? `${enquiry.no ? `From enquiry ${enquiry.no}` : 'From an enquiry'}: customer, ports, boxes and agent are filled in. ` : ''}Fields with * are needed to confirm. The booking number is given when you confirm; Save draft keeps the form without one.`}
      wide
      footer={
        <div className="bk flex w-full flex-wrap items-center justify-between gap-3">
          <p className={`text-[12px] ${error ? 'bk-danger' : 'bk-muted'}`} role="status">
            {error || draftMsg || (stepNeeded.length ? `Still needed: ${stepNeeded.join(', ')}.` : name === 'Review' && allNeeded.length ? `Still needed: ${allNeeded.join(', ')}.` : '')}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" className="bk-btn bk-btn-ghost" disabled={busy} onClick={close}>Cancel</button>
            <button type="button" className="bk-btn bk-btn-ghost" disabled={busy} onClick={() => void saveDraft()}>Save draft</button>
            {step > 0 && <button type="button" className="bk-btn" disabled={busy} onClick={() => go(step - 1)}>Back</button>}
            {step < steps.length - 1
              ? <button type="button" className="bk-btn bk-btn-primary" aria-disabled={stepNeeded.length > 0} onClick={(e) => (stepNeeded.length ? callMissing(e.currentTarget, stepNeeded) : go(step + 1))}>Next</button>
              : <button type="button" className="bk-btn bk-btn-primary" disabled={allNeeded.length > 0 || busy} onClick={() => void confirm()}>{busy ? 'Saving' : 'Confirm booking'}</button>}
          </div>
        </div>
      }
    >
      <div className="bk space-y-4">
        <OldFormNote save={saveDraft} />
        <ol ref={stepList} className="flex flex-wrap gap-4" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={s} className={`bk-wizard-step ${i === step ? 'bk-wizard-on' : ''} ${i < step ? 'bk-wizard-done' : ''}`}>
              <button type="button" className="flex items-center gap-2" disabled={i > step && steps.slice(0, i).some((x) => needOf(x).length > 0)} onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
                <span className="bk-wizard-num">{i < step ? <Check size={12} aria-hidden="true" /> : i + 1}</span>{s}
              </button>
            </li>
          ))}
        </ol>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            {name === 'Basics' && <BasicsStep form={form} set={set} today={today} kycCheck={kinetic} />}
            {name === 'Route and vessel' && <RouteStep form={form} set={set} />}
            {name === 'Containers and cargo' && <ContainersStep free={free} form={form} set={set} msds={msds} setMsds={setMsds} />}
            {name === 'Rates' && admin && <RatesStep form={form} set={set} kinetic={kinetic} />}
            {name === 'Review' && <Review free={free} form={form} admin={admin} msds={msds} />}
          </div>
          <aside className="space-y-4">
            <CustomerCheck customer={form.customer} admin={admin} />
            <LastBooking booking={last} customer={form.customer} onUse={(patch) => { dirty.current = true; setForm((f) => ({ ...f, ...patch(f) })) }} />
            {!admin && <p className="bk-caption">Rates are added by an Admin after you save.</p>}
          </aside>
        </div>
      </div>
    </Modal>
  )
}

type SetFn = <K extends keyof NvForm>(k: K, v: NvForm[K]) => void

function Field({ label, children, pending, error, note, wide }: { label: string; children: ReactNode; pending?: boolean; error?: string; note?: string; wide?: boolean }) {
  // the label names a plain box or list for a screen reader (the pickers and date boxes name themselves)
  const named = isValidElement<{ 'aria-label'?: string }>(children) && (children.type === 'input' || children.type === 'select') && !children.props['aria-label'] ? cloneElement(children, { 'aria-label': label.replace(/ \*$/, '') }) : children
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <p className="bk-label mb-1 flex items-center gap-1.5">{label}{pending && <Chip kind="customs" title="Added from a booking; usable now, an Admin approves it">Pending</Chip>}</p>
      {named}
      {note && !error && <p className="bk-caption mt-1">{note}</p>}
      {error && <p className="bk-danger mt-1 text-[11px]" role="alert">{error}</p>}
    </div>
  )
}

function Tick({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[12px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  )
}

function BasicsStep({ form, set, today, kycCheck }: { form: NvForm; set: SetFn; today: string; kycCheck: boolean }) {
  const small = useFeature('booking_small')
  return (
    <>
      <BkCard title="Basics">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Type *">
            <div className="grid grid-cols-3 gap-2">
              {(['Export', 'Import', 'Cross trade'] as const).map((t) => {
                const on = t === 'Cross trade' ? form.crossTrade : !form.crossTrade && form.direction === t
                return (
                  <button key={t} type="button" className={`bk-btn justify-center ${on ? 'bk-btn-primary' : ''}`} aria-pressed={on}
                    onClick={() => { set('crossTrade', t === 'Cross trade'); set('direction', t === 'Import' ? 'Import' : 'Export') }}>{t}</button>
                )
              })}
            </div>
          </Field>
          <Field label="Customer *">
            <PartySearchField value={form.customer.name} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search or add a customer" allowAdd
              onSelect={(p) => set('customer', { id: p.id, name: p.name })} onClear={() => set('customer', NO_PICK)} />
            {kycCheck && <div className="mt-1.5"><PartyKycBlockLine partyId={form.customer.id} partyName={form.customer.name} what="A new booking for this customer is" /></div>}
          </Field>
          <Field label="Booking date *" error={form.bookingDate > today ? 'The booking date cannot be in the future.' : undefined}>
            <DateInput value={form.bookingDate} onChange={(v) => set('bookingDate', v)} max={today} aria-label="Booking date" />
          </Field>
          <Field label="Principal *"><input className="bk-input" value={form.principal} onChange={(e) => set('principal', e.target.value)} /></Field>
          <Field label="Freight terms *">
            <select className="bk-input" value={form.freightTerms} onChange={(e) => set('freightTerms', e.target.value as NvForm['freightTerms'])}>
              <option value="">Choose prepaid or collect</option>
              <option>Prepaid</option>
              <option>Collect</option>
            </select>
          </Field>
          <Field label="Customer reference"><input className="bk-input" value={form.customerRef} onChange={(e) => set('customerRef', e.target.value)} /></Field>
        </div>
      </BkCard>
      <BkCard title="Parties">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Shipper">
            <PartySearchField value={form.shipper.name} roles={['Exporter']} tagAs={['Shipper']} placeholder="Search or add a shipper" allowAdd
              onSelect={(p) => set('shipper', { id: p.id, name: p.name })} onClear={() => set('shipper', NO_PICK)} />
            {small && form.direction === 'Export' && form.customer.name && <Tick checked={form.shipper.name === form.customer.name} onChange={(v) => set('shipper', v ? { ...form.customer } : NO_PICK)} label={`${form.customer.name} is also the shipper. The name prints on our House BL.`} />}
          </Field>
          <Field label="Consignee">
            {form.consigneeToOrder
              ? <p className="bk-input bk-muted">To order</p>
              : <PartySearchField value={form.consignee.name} roles={['Importer']} tagAs={['Consignee']} placeholder="Search or add a consignee" allowAdd
                  onSelect={(p) => set('consignee', { id: p.id, name: p.name })} onClear={() => set('consignee', NO_PICK)} />}
            {small && form.direction === 'Import' && form.customer.name && !form.consigneeToOrder && <Tick checked={form.consignee.name === form.customer.name} onChange={(v) => set('consignee', v ? { ...form.customer } : NO_PICK)} label={`${form.customer.name} is also the consignee. The name prints on our House BL.`} />}
            <Tick checked={form.consigneeToOrder} onChange={(v) => { set('consigneeToOrder', v); if (v) set('consignee', NO_PICK) }} label="To order" />
          </Field>
          <Field label="Notify party">
            {form.notifySameAsConsignee
              ? <p className="bk-input bk-muted">Same as consignee</p>
              : <PartySearchField value={form.notify.name} roles={['Importer']} tagAs={['Notify']} placeholder="Search or add a notify party" allowAdd
                  onSelect={(p) => set('notify', { id: p.id, name: p.name })} onClear={() => set('notify', NO_PICK)} />}
            <Tick checked={form.notifySameAsConsignee} onChange={(v) => { set('notifySameAsConsignee', v); if (v) set('notify', NO_PICK) }} label="Same as consignee" />
          </Field>
          <div className="hidden sm:block" />
          {!agentAsked(form, 'origin') ? <Field label="Origin agent"><p className="bk-input bk-muted">{OURS}</p></Field> : <Field label="Origin agent *" pending={form.originAgent.pending}>
            <MasterPicker master="agent" value={form.originAgent.name} onPick={(p) => set('originAgent', pick(p))} onClear={() => set('originAgent', NO_PICK)} label="Origin agent" placeholder="Search or add an agent" />
          </Field>}
          {!agentAsked(form, 'dest') ? <Field label="Destination agent"><p className="bk-input bk-muted">{OURS}</p></Field> : <Field label="Destination agent *" pending={form.destAgent.pending} note="Printed as the delivery agent on the BL.">
            <MasterPicker master="agent" value={form.destAgent.name} onPick={(p) => set('destAgent', pick(p))} onClear={() => set('destAgent', NO_PICK)} label="Destination agent" placeholder="Search or add an agent" />
          </Field>}
        </div>
      </BkCard>
    </>
  )
}

interface Voyage { id: string; voyage: string | null; pol_etd: string | null; pod_eta: string | null; etd: string | null; eta: string | null }

function RouteStep({ form, set }: { form: NvForm; set: SetFn }) {
  const [voyages, setVoyages] = useState<Voyage[]>([])
  const vesselId = form.vessel.id
  useEffect(() => {
    setVoyages([])
    if (!isUuid(vesselId)) return
    let live = true
    void supabase.from('vessel_voyages').select('id, voyage, pol_etd, pod_eta, etd, eta').eq('vessel_id', vesselId).order('created_at', { ascending: false }).limit(30)
      .then(({ data }) => { if (live) setVoyages(((data as Voyage[] | null) ?? []).filter((v) => v.voyage)) })
    return () => { live = false }
  }, [vesselId])
  const lane = laneProblem(form)
  const computed = transitDays(form.etd, form.eta)
  const pickVoyage = (text: string) => {
    set('voyage', text.toUpperCase())
    const v = voyages.find((x) => (x.voyage ?? '').toUpperCase() === text.trim().toUpperCase())
    if (!v) return
    const etd = (v.pol_etd ?? v.etd ?? '').slice(0, 10)
    const eta = (v.pod_eta ?? v.eta ?? '').slice(0, 10)
    if (etd) set('etd', etd)
    if (eta) set('eta', eta)
  }
  return (
    <BkCard title="Route and vessel">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Port of receipt" pending={form.receipt.pending}>
          <MasterPicker master="sea_port" value={form.receipt.name} onPick={(p) => set('receipt', pick(p))} onClear={() => set('receipt', NO_PICK)} placeholder="If not the POL" />
        </Field>
        <Field label="POL *" pending={form.loading.pending} error={form.direction === 'Export' && lane ? (form.crossTrade ? 'A cross trade has both ports outside India.' : 'An export loads at an Indian port.') : undefined}>
          <MasterPicker master="sea_port" value={form.loading.name} onPick={(p) => set('loading', pick(p))} onClear={() => set('loading', NO_PICK)} placeholder="Port of loading" />
        </Field>
        <Field label="POD *" pending={form.destination.pending}
          error={podIsPol(form) ? 'POD cannot be the same as POL.' : form.direction === 'Import' && lane ? 'An import discharges at an Indian port.' : undefined}>
          <MasterPicker master="sea_port" value={form.destination.name} onPick={(p) => set('destination', pick(p))} onClear={() => set('destination', NO_PICK)} placeholder="Port of discharge" />
        </Field>
        <Field label="FPOD *" pending={form.fpod.pending} note="Final port of discharge. Pick the POD again if it is the same.">
          <MasterPicker master="sea_port" value={form.fpod.name} onPick={(p) => set('fpod', pick(p))} onClear={() => set('fpod', NO_PICK)} placeholder="Final port of discharge" />
        </Field>
        <Field label="Shipping line" pending={form.line.pending}>
          <MasterPicker master="line" value={form.line.name} onPick={(p) => set('line', pick(p))} onClear={() => set('line', NO_PICK)} placeholder="Line whose vessel carries the boxes" />
        </Field>
        <Field label="Vessel *" pending={form.vessel.pending}>
          <MasterPicker master="vessel" value={form.vessel.name} onPick={(p) => { set('vessel', pick(p)); set('voyage', '') }} onClear={() => { set('vessel', NO_PICK); set('voyage', '') }} placeholder="Search or add a vessel" />
        </Field>
        <Field label="Voyage" note={voyages.length ? 'Pick a voyage on file to fill its ETD and ETA, or type a new one.' : undefined}>
          <input className="bk-input" list="nv-voyages" value={form.voyage} onChange={(e) => pickVoyage(e.target.value)} placeholder={form.vessel.name ? 'Voyage number' : 'Pick the vessel first'} />
          <datalist id="nv-voyages">{voyages.map((v) => <option key={v.id} value={v.voyage ?? ''} />)}</datalist>
        </Field>
        <div className="hidden sm:block" />
        <Field label="ETD"
          error={form.direction !== 'Import' && form.etd && form.bookingDate && form.etd < form.bookingDate ? 'ETD cannot be before the booking date.' : undefined}
          note={sailedBeforeBooking(form) ? 'The vessel sailed before the booking date.' : undefined}>
          <DateInput value={form.etd} onChange={(v) => set('etd', v)} aria-label="ETD" min={form.direction !== 'Import' ? form.bookingDate : undefined} />
        </Field>
        <Field label="ETA" error={form.etd && form.eta && form.eta < form.etd ? 'ETA cannot be before ETD.' : undefined}>
          <DateInput value={form.eta} onChange={(v) => set('eta', v)} aria-label="ETA" min={form.etd || undefined} />
          {transitNote(form.etd, form.eta) && <p className="mt-1 text-[11px] text-accent-orange" role="status">{transitNote(form.etd, form.eta)}</p>}
        </Field>
        <Field label="Transit days" note={!form.transit.trim() ? (computed !== null ? `Worked out from ETD and ETA: ${computed} days.` : 'Worked out from ETD and ETA once both are set, or type it.') : undefined}>
          <input className="bk-input" inputMode="numeric" value={form.transit} placeholder={computed !== null ? String(computed) : ''} onChange={(e) => set('transit', e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} />
        </Field>
      </div>
    </BkCard>
  )
}


function ContainersStep({ form, set, free, msds, setMsds }: { form: NvForm; set: SetFn; free: StandardFree; msds: File | null; setMsds: (f: File | null) => void }) {
  const lines = form.boxes
  const upd = (i: number, patch: Partial<{ type: string; count: string }>) => set('boxes', lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const problems = boxLineProblems(lines)
  const total = lines.reduce((s, l) => s + (wholeNumber(l.count) ?? 0), 0)
  const heavy = averageDoubt(form.grossWeight, total, new Set(lines.map((l) => l.type.trim())).size === 1 ? lines[0].type : null)
  const pile = useRef<HTMLDivElement>(null)
  useStack(pile, total)
  const dupe = (i: number) => !!lines[i].type.trim() && lines.findIndex((l) => l.type.trim() === lines[i].type.trim()) !== i
  return (
    <>
      <BkCard title="Containers">
        <div className="space-y-2">
          <p className="bk-label">Containers * <span className="bk-caption">(one line per type: how many x type)</span></p>
          {lines.map((l, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <CountBox className="bk-input bk-mono !h-[42px] !w-16 shrink-0 text-center" value={l.count} max={999} allowEmpty onChange={(v) => upd(i, { count: v })} />
              <span className="bk-caption">x</span>
              <div className="min-w-[8rem] max-w-[12rem] flex-1">
                <MasterPicker master="container_type" value={l.type} onPick={(p) => upd(i, { type: p.name })} onClear={() => upd(i, { type: '' })} placeholder="20GP, 40HC" />
              </div>
              <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" aria-label="Remove this line" title="Remove this line" onClick={() => set('boxes', lines.filter((_, j) => j !== i))}><Trash2 size={13} aria-hidden="true" /></button>
              {dupe(i) && <span className="bk-danger text-[11px]">This type is already on another line.</span>}
              {l.count !== '' && (wholeNumber(l.count) ?? 0) < 1 && <span className="bk-danger text-[11px]">At least 1.</span>}
            </div>
          ))}
          <div ref={pile} className="flex flex-wrap items-center gap-3">
            <button type="button" className="bk-btn bk-btn-sm" onClick={(e) => { set('boxes', [...lines, { type: '', count: '1' }]); toNewLine(e, 'How many containers of this type') }}>
              <Plus size={12} aria-hidden="true" /> {lines.length ? 'Add another type' : 'Add containers'}
            </button>
            {lines.length > 0 && !problems.length && <span className="bk-caption">{total} container{total === 1 ? '' : 's'} in all. Box numbers are allocated after the booking is made.</span>}
          </div>
          {total > MANY && <p className="text-[12px] font-medium text-amber-700 dark:text-amber-300" role="note">{total} containers on one booking. Is that right?</p>}
        </div>
      </BkCard>
      <BkCard title="Free days, yard and surveyor">
        <FreeDaysFields form={form} free={free} onChange={(v) => set('freeTyped', v)} />
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Empty container yard" pending={form.emptyYard.pending} note={form.direction === 'Import' ? 'Can be added later.' : 'Can be added later. Needed before the CRO goes out.'}>
            <MasterPicker master="empty_yard" value={form.emptyYard.name} onPick={(p) => set('emptyYard', pick(p))} onClear={() => set('emptyYard', NO_PICK)} placeholder="Search or add a yard" />
          </Field>
          <Field label="Surveyor" pending={form.surveyor.pending} note={form.direction === 'Import' ? 'Can be added later.' : 'Can be added later. Needed before the CRO goes out.'}>
            <MasterPicker master="surveyor" value={form.surveyor.name} onPick={(p) => set('surveyor', pick(p))} onClear={() => set('surveyor', NO_PICK)} placeholder="Search or add a surveyor" />
          </Field>
        </div>
      </BkCard>
      <BkCard title="Cargo">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Commodity *"><input className="bk-input" value={form.commodity} onChange={(e) => set('commodity', e.target.value)} /></Field>
          <Field label="Packages" error={packagesProblem(form.packages) ?? undefined}>
            <input className="bk-input" inputMode="numeric" value={form.packages} onChange={(e) => set('packages', e.target.value)} />
          </Field>
          <Field label="Package type">
            {/* Siddharth, 21 Dec (match RKS): type-ahead, common types first, "Add to master" when it is not there */}
            <MasterPicker master="package_type" value={form.packageType} onPick={(p) => set('packageType', p.name)} onClear={() => set('packageType', '')} placeholder="Bundles, cartons, pallets" />
          </Field>
          <Field label="Gross weight (kg)"><input className="bk-input" inputMode="decimal" value={form.grossWeight} onChange={(e) => set('grossWeight', e.target.value.replace(/[^0-9.]/g, ''))} /></Field>
          {heavy && <p className="text-[12px] font-medium text-amber-700 dark:text-amber-300 sm:col-span-3" role="note">{heavy}</p>}
          <Field label="Hazardous cargo" wide>
            <Tick checked={form.hazardous} onChange={(v) => set('hazardous', v)} label="This cargo is hazardous" />
          </Field>
          {form.hazardous && (<>
            <Field label="UN number"><input className="bk-input" value={form.unNo} onChange={(e) => set('unNo', e.target.value.toUpperCase())} placeholder="If known" /></Field>
            <Field label="IMO class"><input className="bk-input" value={form.imoClass} onChange={(e) => set('imoClass', e.target.value)} placeholder="If known" /></Field>
            <Field label="MSDS" note={msds ? undefined : 'Not needed to save. It can be attached on the booking later.'}>
              <div className="flex items-center gap-2">
                <label className="bk-btn bk-btn-sm cursor-pointer">
                  {msds ? 'Replace file' : 'Attach file'}
                  <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(e) => setMsds(e.target.files?.[0] ?? null)} />
                </label>
                {msds && <span className="truncate text-[12px]">{msds.name}</span>}
                {msds && <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" aria-label="Remove the MSDS file" onClick={() => setMsds(null)}><Trash2 size={13} aria-hidden="true" /></button>}
              </div>
            </Field>
          </>)}
        </div>
      </BkCard>
    </>
  )
}

function RatesStep({ form, set, kinetic }: { form: NvForm; set: SetFn; kinetic: boolean }) {
  const lines = form.charges
  const upd = (i: number, patch: Partial<NvForm['charges'][number]>) => set('charges', lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const totals = lines.filter(pricedLine).reduce<Record<string, number>>((m, c) => ({ ...m, [c.currency]: (m[c.currency] ?? 0) + Number(c.amount) }), {})
  return (
    <BkCard title="Rates" tag={<AdminOnlyTag />}>
      <p className="bk-caption mb-3">Charges to the customer. They can also be added on the booking after saving.</p>
      <div className="space-y-2">
        {lines.map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <div className="min-w-[14rem] flex-1">
              <ItemPickField value={c.name} placeholder="Search charge item" onPick={(it) => upd(i, { itemId: it.id, name: it.name, amount: c.amount || (Number(it.default_rate) ? String(it.default_rate) : '') })} />
            </div>
            <input className="bk-input !w-32 text-right" inputMode="decimal" aria-label="Amount" placeholder="Amount" value={c.amount} onChange={(e) => upd(i, { amount: e.target.value.replace(/[^0-9.]/g, '') })} />
            <select className="bk-input !w-24" aria-label="Currency" value={c.currency} onChange={(e) => upd(i, { currency: e.target.value as 'USD' | 'INR' })}><option>USD</option><option>INR</option></select>
            <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" aria-label="Remove this charge" onClick={() => set('charges', lines.filter((_, j) => j !== i))}><Trash2 size={13} aria-hidden="true" /></button>
          </div>
        ))}
      </div>
      <button type="button" className="bk-btn bk-btn-sm mt-3" onClick={() => set('charges', [...lines, { itemId: '', name: '', amount: '', currency: 'USD' }])}><Plus size={12} aria-hidden="true" /> Add charge line</button>
      {Object.keys(totals).length > 0 && (
        <p className="bk-caption mt-3">Total: {Object.entries(totals).map(([cur, v]) => `${cur} ${v.toLocaleString('en-IN')}`).join(' and ')} (each currency on its own).</p>
      )}
      <label className="mt-3 flex items-start gap-2 text-[12px]">
        <input type="checkbox" className="mt-0.5" checked={form.costingLater} onChange={(e) => set('costingLater', e.target.checked)} />
        <span><b>Costing later.</b> Make the booking without a priced charge. {kinetic ? 'The rates can be added later.' : 'A BL cannot be issued until charges are entered.'}</span>
      </label>
    </BkCard>
  )
}

function Review({ form, admin, msds, free }: { form: NvForm; free: StandardFree; admin: boolean; msds: File | null }) {
  const p = partyTexts(form)
  const transit = wholeNumber(form.transit) ?? transitDays(form.etd, form.eta)
  const rows: [string, ReactNode][] = [
    ['Type', form.crossTrade ? 'Cross trade' : form.direction ?? ''],
    ['Customer', form.customer.name],
    ['Booking date', bkDate(form.bookingDate)],
    ['Principal', form.principal],
    ['Freight terms', form.freightTerms],
    ['Customer reference', form.customerRef],
    ['Shipper', form.shipper.name],
    ['Consignee', form.consigneeToOrder ? 'To order' : p.consignee],
    ['Notify party', p.notify],
    ['Origin agent', agentAsked(form, 'origin') ? form.originAgent.name : OURS],
    ['Destination agent', agentAsked(form, 'dest') ? form.destAgent.name : OURS],
    ['Route', [form.receipt.name && `${form.receipt.name} (receipt)`, form.loading.name, form.destination.name, form.fpod.name && form.fpod.name !== form.destination.name ? form.fpod.name : ''].filter(Boolean).join(' to ')],
    ['Shipping line', form.line.name],
    ['Vessel', form.vessel.name ? `${form.vessel.name}${form.voyage ? ` / ${form.voyage}` : ''}` : ''],
    ['ETD / ETA', form.etd || form.eta ? `${form.etd ? bkDate(form.etd) : 'Not set'} / ${form.eta ? bkDate(form.eta) : 'Not set'}` : ''],
    ['Transit days', transit === null ? '' : String(transit)],
    ['Containers', form.boxes.map((b) => `${b.count} x ${b.type || '?'}`).join(', ')],
    ['Free days', freeSummary(form, free)],
    ['Empty container yard', form.emptyYard.name],
    ['Surveyor', form.surveyor.name],
    ['Cargo', [form.commodity, form.packages && `${form.packages} packages${form.packageType ? ` (${form.packageType})` : ''}`, form.grossWeight && `${form.grossWeight} kg`].filter(Boolean).join(', ')],
    ['Hazardous', form.hazardous ? ['Yes', form.unNo && `UN ${form.unNo}`, form.imoClass && `class ${form.imoClass}`, msds ? 'MSDS attached' : 'MSDS not attached yet'].filter(Boolean).join(', ') : 'No'],
  ]
  const pend = [form.originAgent, form.destAgent, form.receipt, form.loading, form.destination, form.fpod, form.line, form.vessel, form.emptyYard, form.surveyor].filter((x) => x.pending).map((x) => x.name)
  const priced = form.charges.filter(pricedLine).length
  return (
    <BkCard title="Review">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k}><dt className="bk-label">{k}</dt><dd className="text-[13px]">{v || <span className="bk-muted">-</span>}</dd></div>
        ))}
      </dl>
      <SameJobNote kind="nvocc" customer={form.customer} direction={form.direction} pol={form.loading} pod={form.destination} etd={form.etd} />
      {pend.length > 0 && <p className="bk-note bk-note-warn mt-3">Waiting for an Admin's approval in the masters: {pend.join(', ')}. They can be used now.</p>}
      {form.direction !== 'Import' && (!form.emptyYard.name || !form.surveyor.name) && <p className="bk-caption mt-3">The empty container yard and the surveyor are needed before the CRO goes out.</p>}
      {admin
        ? <p className="bk-caption mt-2">{priced ? `${priced} charge line${priced === 1 ? '' : 's'} saved with the booking (Admin only).` : 'Saved as Costing later: no charge lines yet.'}</p>
        : <p className="bk-caption mt-2">Saved as Costing later: an Admin adds the rates.</p>}
    </BkCard>
  )
}

/** Credit and overdue checks for the picked customer. Figures are Admin only; anyone sees when the booking will be put on hold. */
function CustomerCheck({ customer, admin }: { customer: NvPick; admin: boolean }) {
  const [credit, setCredit] = useState<{ limit: number | null; cur: string; cia: boolean; used: number; over: boolean } | null>(null)
  const [zoho, setZoho] = useState<{ overdue: boolean; invoices?: number } | null>(null)
  const partyId = customer.id
  useEffect(() => {
    setCredit(null); setZoho(null)
    if (!isUuid(partyId)) return
    let live = true
    void Promise.resolve(supabase.rpc('customer_overdue_flag', { p_party: partyId })).then(({ data }) => { if (live && data) setZoho(data as { overdue: boolean; invoices?: number }) })
    void (async () => {
      const { data } = await supabase.rpc('customer_credit', { p_party: partyId })
      const r = (data as { credit_limit: number | null; credit_currency: string | null; cash_in_advance: boolean; used_inr: number }[] | null)?.[0]
      if (!r || !live) return
      let limitInr = r.credit_limit === null ? null : Number(r.credit_limit)
      if (limitInr !== null && r.credit_currency && r.credit_currency !== 'INR') {
        const { data: rate } = await supabase.rpc('fx_rate_on', { p_currency: r.credit_currency, p_date: todayIst() })
        limitInr = rate ? limitInr * Number(rate) : null
      }
      if (live) setCredit({ limit: r.credit_limit === null ? null : Number(r.credit_limit), cur: r.credit_currency ?? 'INR', cia: !!r.cash_in_advance, used: Number(r.used_inr), over: limitInr !== null && Number(r.used_inr) > limitInr })
    })()
    return () => { live = false }
  }, [partyId])
  return (
    <BkCard title="Customer check" tag={admin ? <AdminOnlyTag /> : undefined}>
      {!customer.id ? <p className="bk-caption">Pick a customer.</p> : (
        <div className="space-y-2 text-[12px]">
          {zoho?.overdue && <p className="bk-note bk-note-warn">This customer has {zoho.invoices} overdue invoice{zoho.invoices === 1 ? '' : 's'} in Zoho. Check with Accounts before you confirm.</p>}
          {credit?.cia && <p>Cash in advance only.</p>}
          {admin && credit && <p>Credit limit {credit.limit === null ? 'not set' : `${credit.cur} ${credit.limit.toLocaleString('en-IN')}`}; unpaid ₹{credit.used.toLocaleString('en-IN')}.</p>}
          {credit?.over && <p className="bk-danger">Over the credit limit: the booking will be saved On hold and sent for credit approval.</p>}
          {!zoho?.overdue && !credit?.over && !credit?.cia && !(admin && credit) && <p className="bk-caption">Nothing to flag.</p>}
        </div>
      )}
    </BkCard>
  )
}

/** The last NVOCC booking for this customer, with Use these details (fills only empty fields; no money). */
function LastBooking({ booking: b, customer, onUse }: { booking: Booking | null; customer: NvPick; onUse: (patch: (f: NvForm) => Partial<NvForm>) => void }) {
  const [used, setUsed] = useState(false)
  const [agents, setAgents] = useState<Record<string, string>>({})
  const bid = b?.id
  const oa = b?.originAgentId
  const da = b?.podAgentId
  useEffect(() => setUsed(false), [bid])
  useEffect(() => {
    const ids = [oa, da].filter((x): x is string => isUuid(x))
    if (!ids.length) { setAgents({}); return }
    let live = true
    void supabase.from('agents').select('id, name, status').in('id', ids).then(({ data }) => {
      if (live) setAgents(Object.fromEntries(((data as { id: string; name: string; status: string | null }[] | null) ?? []).filter((a) => a.status !== 'Inactive').map((a) => [a.id, a.name])))
    })
    return () => { live = false }
  }, [oa, da])
  const lines = useMemo(() => {
    if (!b) return [] as { type: string; count: string }[]
    const m = new Map<string, number>()
    for (const d of b.containerDetails ?? []) { const t = (d.containerType ?? '').trim(); if (t) m.set(t, (m.get(t) ?? 0) + 1) }
    return [...m.entries()].map(([type, n]) => ({ type, count: String(n) })).filter((l) => /^\d{2}[A-Z]{2}( OT)?$/.test(l.type))
  }, [b])
  return (
    <BkCard title="Last booking for this customer">
      {!customer.name ? <p className="bk-caption">Pick a customer.</p> : !b ? <p className="bk-caption">No earlier NVOCC booking for this customer.</p> : (
        <div className="space-y-2 text-[12px]">
          <p><Link to={`/nvocc/${b.id}`} target="_blank" className="bk-link">{b.bookingRef}</Link> <span className="bk-caption">{bkDate(b.bookingDate, true)}</span></p>
          <dl className="space-y-1">
            <Row k="Route" v={[b.pol, b.pod].filter(Boolean).join(' to ')} />
            <Row k="Shipper" v={b.shipper} />
            <Row k="Consignee" v={b.consignee} />
            <Row k="Commodity" v={b.commodity} />
          </dl>
          <button type="button" className="bk-btn bk-btn-sm" disabled={used} onClick={() => {
            const toOrder = /^\s*to\s+order\s*$/i.test(b.consignee ?? '')
            onUse((f) => ({
              shipper: f.shipper.name ? f.shipper : b.shipper ? { id: null, name: b.shipper } : f.shipper,
              consignee: f.consignee.name || f.consigneeToOrder || toOrder || !b.consignee ? f.consignee : { id: null, name: b.consignee },
              consigneeToOrder: f.consigneeToOrder || (!f.consignee.name && toOrder),
              originAgent: f.originAgent.name || !oa || !agents[oa] ? f.originAgent : { id: oa, name: agents[oa] },
              destAgent: f.destAgent.name || !da || !agents[da] ? f.destAgent : { id: da, name: agents[da] },
              freightTerms: f.freightTerms || (b.freightTerms === 'Prepaid' || b.freightTerms === 'Collect' ? b.freightTerms : ''),
              commodity: f.commodity.trim() ? f.commodity : b.commodity ?? '',
              boxes: f.boxes.length ? f.boxes : lines,
            }))
            setUsed(true)
          }}>{used ? 'Used' : 'Use these details'}</button>
          <p className="bk-caption">Fills only the fields that are still empty. Ports and the vessel are picked again.</p>
        </div>
      )}
    </BkCard>
  )
}
const Row = ({ k, v }: { k: string; v?: string | null }) => <div className="flex justify-between gap-2"><dt className="bk-muted">{k}</dt><dd className="truncate">{v || '-'}</dd></div>
