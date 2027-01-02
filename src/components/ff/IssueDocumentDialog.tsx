import { useFeature } from '../../lib/features'
import { MTick } from '../ui/motionKit'
import { fmtDate, fmtDateTime, istDay } from '../../lib/dates'
import { DateInput } from '../ui/DateInput'
import { logExport } from '../../lib/exportLog'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Download, Plus, Save, Trash2, X } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { isTopDialog, useDialogKeys } from '../ui/useDialogKeys'
import { newKeys } from '../../lib/tabArrows'
import {
  buildCanPayload, buildFcPayload, commonFields, deriveFreeTime, discardDraft, isoFromTyped, issueDocument, lastIssuedBody, loadCompany, loadDraft, numberState, certFreight, refreshFc, renderPdf, saveDraft, totalsOf, revisionLabel,
  type NumberState,
} from '../../lib/ffDocs'
import { signCertificate } from '../../lib/signDocument'
import { supabase } from '../../lib/supabaseClient'
import { DOC_TITLE, buildGenericBody, changedFields, specOfCan, specOfFc, specOfGeneric, specToDocx, specToText, type DocKind, type DocSpec, type GenBody, type GenPayload } from '../../lib/docSpec'
import type { CanContainer, CanPayload, FcPayload } from '../../lib/pdf/templates/RksDocuments'
import type { CompanyBlock } from '../../lib/pdf/templates/docKit'
import type { Booking, FfShipment } from '../../lib/types'
import { blockReason, useFfGate, useKlBookingGate } from '../../lib/kycBlock'
import { certBody, certDraft, certFreightOf, certIssue, certState } from '../../lib/nvFreightCert'
import { isKineticCompany, isRksCompany, useFfKind } from '../../lib/company'
import { noticeChanges } from '../../lib/noticeToBooking'
import { useDataStore } from '../../store/useDataStore'
import { useSailingDates, voyageNow } from '../rks-booking/SailingDates'
import { toastError } from '../ui/Toast'
import { KycBlockedLine } from '../kyc/KycBlock'

type CanBody = Omit<CanPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>
type FcBody = Omit<FcPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>

/** The booking's own value under a box that holds another one, with one press to take it. */
const FromBooking = ({ value, base, show = base, onUse, name }: { value: string; base?: string; /** the base as it prints */ show?: string; onUse: (v: string) => void; name: string }) => base === undefined || value.trim() === base.trim() ? null : base.trim()
  ? <p className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-200">The booking says {show}. <button type="button" className="font-semibold underline" aria-label={`Use the booking's value for ${name}`} onClick={() => onUse(show ?? base)}>Use it</button></p>
  : <p className="mt-0.5 text-[11px] text-muted">The booking has nothing here.</p>
/** Where the count of the free days starts; an issued notice keeps its own until the booking's is taken. */
const countFrom = (b: CanBody) => ({ discharge_iso: b.discharge_iso, free_from: b.free_from, free_time_est: b.free_time_est })
const freeEnd = (b: CanBody) => deriveFreeTime(b).free_time_ends
const plain = (label: string) => label.replace(/\s*\*$/, '')
type FieldProps = { label: string; value: string; onChange: (v: string) => void; wide?: boolean; hint?: string; base?: string }
const Field = ({ label, value, onChange, wide, hint, base }: FieldProps) => (
  <div className={wide ? 'col-span-2' : ''}>
    <label className="block text-[11px] text-muted">
      {label}
      <TextInput className="mt-0.5 !py-1.5 text-[13px]" value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="mt-0.5 block text-[10px] text-muted">{hint}</span>}
    </label>
    <FromBooking value={value} base={base} onUse={onChange} name={plain(label)} />
  </div>
)
/** A date of the paper, typed in the date box of the app; it stands on the paper as DD/MM/YYYY. What is no date is said there and never reaches the paper. */
const DayField = ({ label, value, onChange, base, onBad }: FieldProps & { onBad: (bad: boolean) => void }) => {
  const [bad, setBad] = useState(false)
  const say = (b: boolean) => { setBad(b); onBad(b) }, iso = isoFromTyped(value)
  // an older notice can hold text that is no date: the box cannot show it, so it is said and never printed again
  const odd = !!value.trim() && !iso
  useEffect(() => { say(odd) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps -- a new value, typed or taken from the booking, is judged once
  return (
    <div>
      <div className="block text-[11px] text-muted">
        {label}
        <DateInput aria-label={plain(label)} className="mt-0.5" value={iso} onChange={(v) => onChange(v ? fmtDate(v) : '')} onBad={(b) => { if (!b && odd) onChange(''); say(b) }} />
      </div>
      {bad && <p role="status" className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-200">{odd ? `"${value}" is not a date.` : 'This is not a date.'} Type it as DD/MM/YYYY.</p>}
      <FromBooking value={iso || value} base={base && (isoFromTyped(base) || base)} show={base} onUse={(v) => { say(false); onChange(v) }} name={plain(label)} />
    </div>
  )
}

/**
 * Issue (or revise) a Cargo Arrival Notice or a Freight Certificate. The form starts from the booking and every value can be
 * corrected; the preview on the right is built from the same template as the final PDF. The number is taken only when you press
 * Issue. A correction after issue keeps the number and becomes the next revision; the earlier PDF stays in the slot.
 */
export function IssueDocumentDialog({ kind, shipment, onClose, onIssued }: { kind: DocKind; shipment: FfShipment; onClose: () => void; onIssued: () => void }) {
  return <IssueWindow kind={kind} shipment={shipment} onClose={onClose} onIssued={onIssued} />
}
/** SQL 4062: the freight certificate of a Kinetic NVOCC import, in the same window. Its own booking table, number and file place; the freight is the Sell, locked. */
export function NvCertDialog({ booking, onClose, onIssued }: { booking: Booking; onClose: () => void; onIssued: () => void }) {
  const [stand] = useState(() => ({ dbId: booking.dbId, ref: booking.bookingRef ?? booking.id }) as unknown as FfShipment)
  return <IssueWindow kind="FREIGHT_CERT" shipment={stand} nv={booking} onClose={onClose} onIssued={onIssued} />
}
function IssueWindow({ kind, shipment, nv, onClose, onIssued }: { kind: DocKind; shipment: FfShipment; nv?: Booking; onClose: () => void; onIssued: () => void }) {
  // 1510 (change 5): no document is issued for a customer with Partial or No KYC (unless the booking is a running one)
  const ffGate = useFfGate(nv ? null : shipment.dbId), nvGate = useKlBookingGate(nv ? shipment.dbId : null), kyc = nv ? nvGate : ffGate
  const nvRef = useRef(nv)
  const [sellWhy, setSellWhy] = useState(''), [sellNote, setSellNote] = useState('')
  const [company, setCompany] = useState<{ block: CompanyBlock; logoUrl: string | null } | null>(null)
  const [ns, setNs] = useState<NumberState | null>(null)
  const [can, setCan] = useState<CanBody | null>(null)
  const [fc, setFc] = useState<FcBody | null>(null)
  const [gen, setGen] = useState<GenBody | null>(null)
  const [cb, setCb] = useState<CanBody | null>(null)
  /** the notice as this window opened it: what differs from it was typed here */ const canOpened = useRef<CanBody | null>(null)
  const [fb, setFb] = useState<FcBody | null>(null)
  const [earlier, setEarlier] = useState<{ label: string; body: Record<string, unknown> }[]>([])
  const [note, setNote] = useState('')
  const [otherCur, setOtherCur] = useState<string | null>(null) // F59: the sell is in a currency a certificate cannot carry
  const blobRef = useRef<Blob | null>(null)
  const rks = useFfKind() === 'rks'
  const certRule = useFeature('freight_certificate') // SQL 3674: RKS, and Kinetic freight
  /** siddharth, 30 Dec: on a Kinetic certificate the freight is the Sell and is not typed over */ const lockRate = certRule && isKineticCompany()
  /** kr/117: signed and stamped for its own company */ const signs = kind === 'FREIGHT_CERT' && (isRksCompany() || isKineticCompany())
  const isGen = kind !== 'CAN' && kind !== 'FREIGHT_CERT'
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [building, setBuilding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const sailing = useSailingDates(), datesOn = useFeature('sailing_dates')
  const [badDays, setBadDays] = useState<Set<string>>(new Set()), badDay = (k: string) => (bad: boolean) => setBadDays((s) => { if (s.has(k) === bad) return s; const n = new Set(s); if (bad) n.add(k); else n.delete(k); return n })
  const urlRef = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    const openNv = async (b: Booking) => {
      const [co, state, sell] = await Promise.all([loadCompany(), certState(b.dbId!), certFreightOf(b.dbId!)])
      const fresh = await certBody(b, sell), kept = (state.draft?.payload ?? state.prior ?? {}) as Partial<FcBody>
      const body: FcBody = { ...fresh }
      for (const k of Object.keys(fresh) as (keyof FcBody)[]) if (kept[k] !== undefined) (body as Record<string, unknown>)[k] = kept[k]
      body.job_no = fresh.job_no; body.freight = fresh.freight // the Sell as it is today, also on a re-issue
      if (!live) return
      setCompany(co); setNs({ number: state.number, revision: state.revision, existing: state.existing }); setSellWhy(sell.problem ?? ''); setSellNote(sell.note ?? '')
      if (state.draft) setNote(`Saved draft by ${state.draft.saved_by_name ?? 'staff'}, ${fmtDateTime(state.draft.saved_at)}.`)
      setFc(body); setFb(fresh)
    }
    if (nvRef.current) { void openNv(nvRef.current).catch((e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'The certificate could not be opened just now. Try again.') }); return () => { live = false } }
    void (async () => {
      const [co, state, fresh] = await Promise.all([
        loadCompany(), numberState(shipment, kind),
        kind === 'CAN' ? buildCanPayload(shipment) : kind === 'FREIGHT_CERT' ? buildFcPayload(shipment) : buildGenericBody(kind as 'DO_REQUEST' | 'JOB_ORDER' | 'HBL_DRAFT', shipment),
      ])
      // Start from the saved draft if there is one, else from what was last issued (what was corrected then stays), else from the booking.
      const draft = shipment.dbId ? await loadDraft(shipment.dbId, kind) : null
      const prior = state.existing ? await lastIssuedBody(shipment, kind) : null
      const body = (draft?.payload ?? (prior ? (kind === 'CAN' || kind === 'FREIGHT_CERT' ? { ...fresh, ...prior } : prior) : fresh)) as Record<string, unknown>
      // earlier issued documents of this kind for the same customer (Duplicate)
      let list: { label: string; body: Record<string, unknown> }[] = []
      if (shipment.customerId) {
        const { data: sh } = await supabase.from('ff_shipments').select('id, ref').eq('customer_id', shipment.customerId).is('deleted_at', null).limit(200)
        const rows = (sh as { id: string; ref: string }[]) ?? []
        const ids = rows.map((x) => x.id)
        const refOf = new Map(rows.map((x) => [x.id, x.ref]))
        if (ids.length) {
          const { data: fl } = await supabase.from('ff_doc_files').select('ff_shipment_id, doc_number, revision, payload').in('ff_shipment_id', ids).eq('slot', kind).eq('kind', 'issued').is('deleted_at', null).order('uploaded_at', { ascending: false }).limit(12)
          list = ((fl as { ff_shipment_id: string; doc_number: string; revision: number; payload: Record<string, unknown> }[]) ?? []).map((r) => {
            const b = { ...r.payload }
            for (const k of ['number', 'issue_date', 'issued_by', 'issued_at', 'revision', 'revision_label', 'company', 'job_no', 'kind']) delete b[k]
            return { label: `${refOf.get(r.ff_shipment_id) ?? ''} · ${r.doc_number} · v${r.revision + 1}`, body: b }
          })
        }
      }
      // what an older notice counts from goes with its own dates; the booking's is offered beside it
      if (kind === 'CAN' && (draft || prior)) body.free_from = ((draft?.payload ?? prior) as { free_from?: string }).free_from
      if (kind === 'FREIGHT_CERT') {
        // a draft or an earlier certificate from before the rate was entered takes it now
        if (lockRate || !(body.freight as unknown[] | undefined)?.length) body.freight = (fresh as FcBody).freight
        // the House BL's terms as the booking has them now, also over a draft or an earlier certificate
        body.terms = (fresh as FcBody).terms
        const o = (await certFreight(shipment)).other; if (live) setOtherCur(o)
      }
      if (!live) return
      setCompany(co); setNs(state); setEarlier(list)
      if (draft) setNote(`Saved draft by ${draft.saved_by_name ?? 'staff'}, ${fmtDateTime(draft.saved_at)}.`)
      if (kind === 'CAN') { canOpened.current = body as CanBody; setCan(body as CanBody); setCb(fresh as CanBody) }
      else if (kind === 'FREIGHT_CERT') { setFc(body as FcBody); setFb(fresh as FcBody) }
      else setGen(body as unknown as GenBody)
    })()
    return () => { live = false }
  }, [shipment, kind, lockRate])

  const full = useMemo((): CanPayload | FcPayload | GenPayload | null => {
    if (!company || !ns) return null
    const common = commonFields(ns, company.block)
    if (isGen && gen) return { ...common, kind, job_no: shipment.ref, ...gen } as GenPayload
    if (kind === 'CAN' && can) return { ...common, ...deriveFreeTime(can), totals: totalsOf(can.containers) }
    if (kind === 'FREIGHT_CERT' && fc) return { ...common, ...refreshFc(fc) }
    return null
  }, [company, ns, can, fc, gen, kind, isGen, shipment.ref])

  // live preview, rebuilt shortly after the last edit
  useEffect(() => {
    if (!full) return
    const t = setTimeout(async () => {
      setBuilding(true)
      try {
        const blob = await renderPdf(kind, full, company?.logoUrl ?? null, signs ? 'say' : undefined)
        blobRef.current = blob
        const url = URL.createObjectURL(blob)
        if (urlRef.current) URL.revokeObjectURL(urlRef.current)
        urlRef.current = url
        setPreviewUrl(url)
      } catch (e) { setErr(e instanceof Error ? e.message : 'Could not build the preview') }
      setBuilding(false)
    }, 700)
    return () => clearTimeout(t)
  }, [full, kind, company, signs])
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current) }, [])

  const missing: string[] = []
  if (kind === 'CAN' && can) {
    if (!can.consignee_name.trim()) missing.push('Consignee')
    if (!can.eta_pod.trim()) missing.push('ETA at port of discharge')
    if (!can.pod.trim()) missing.push('Port of discharge')
    if (can.containers.length === 0) missing.push('At least one container')
    if (badDays.size) missing.push(`a real date for ${[...badDays].join(' and ')}`)
    if ((can.free_days_n ?? '').trim() && !/^\d{1,3}$/.test((can.free_days_n ?? '').trim())) missing.push('Free days as a number')
  }
  // said beside Issue, never a stop: what goes out blank or looks odd
  const notes: string[] = []
  if (kind === 'CAN' && can) {
    const none = (get: (c: CanContainer) => string) => can.containers.filter((c) => !get(c).trim() || Number(get(c).replace(/,/g, '')) === 0).length, n = can.containers.length
    const blank = [!can.hbl_no.trim() && 'HBL no.', /^[\s\u2014-]*(\/|$)/.test(can.mbl_line) && 'MBL no.', n > 0 && none((c) => c.no) > 0 && `container no.${none((c) => c.no) < n ? ` (${none((c) => c.no)} of ${n})` : ''}`, n > 0 && none((c) => c.gross) > 0 && `gross weight${none((c) => c.gross) < n ? ` (${none((c) => c.gross)} of ${n})` : ''}`, !(can.free_days_n ?? '').trim() && 'free days'].filter(Boolean)
    if (blank.length) notes.push(`Will print blank: ${blank.join(', ')}.`)
    const etd = isoFromTyped(can.etd_pol), eta = isoFromTyped(can.eta_pod)
    if (etd && etd > istDay(new Date())) notes.push(`The ship has not sailed yet: it leaves on ${fmtDate(etd)}.`)
    if (etd && eta && eta < etd) notes.push('The ETA is before the sailing date.')
    if (ns?.existing && cb && cb.eta_pod && isoFromTyped(can.eta_pod) !== isoFromTyped(cb.eta_pod)) notes.push(`The ETA here is ${can.eta_pod || 'blank'}, the booking says ${cb.eta_pod}.`)
  }
  if (kind === 'FREIGHT_CERT' && fc) {
    if (badDays.size) missing.push(`a real date for ${[...badDays].join(' and ')}`)
    if (!fc.bl_date.trim()) notes.push('Will print blank: B/L date (shipped on board).')
    else if (isoFromTyped(fc.bl_date) > istDay(new Date())) notes.push(`The B/L date, ${fmtDate(isoFromTyped(fc.bl_date))}, is still to come.`)
  }
  if (kind === 'FREIGHT_CERT' && fc) {
    if (!fc.bl_no.trim()) missing.push('Bill of lading no.')
    if (fc.containers.length === 0) missing.push('At least one container')
    if (sellNote) notes.push(sellNote)
    if (nv && sellWhy) missing.push('the Sell per container in USD (an Admin enters it in the Rates card on Overview)')
    else if (fc.freight.length === 0 || otherCur) missing.push(certRule ? 'The sell rate in USD (an Admin enters it on the booking)' : 'An ocean freight line (add it in Rates)')
    if (!fc.terms) missing.push(nv ? 'Freight terms (Prepaid or Collect)' : 'the HBL freight terms (enter them on the booking)')
  }

  if (isGen && gen) {
    const v = (k: string) => (gen.fields.find((x) => x.k === k)?.v ?? '').trim()
    if (kind === 'DO_REQUEST') { if (!v('Consignee')) missing.push('Consignee'); if (!v('To (shipping line)')) missing.push('Shipping line'); if (!v('MBL no.') && !v('HBL no.')) missing.push('MBL or HBL no.') }
    if (kind === 'HBL_DRAFT') { if (!v('Shipper')) missing.push('Shipper'); if (!v('Consignee')) missing.push('Consignee'); if (!v('Description of goods')) missing.push('Description of goods') }
    if (kind === 'JOB_ORDER' && !v('Customer')) missing.push('Customer')
  }

  const specNow = (): DocSpec | null => (!full ? null : kind === 'CAN' ? specOfCan(full as CanPayload) : kind === 'FREIGHT_CERT' ? specOfFc(full as FcPayload) : specOfGeneric(full as GenPayload))
  const bodyNow = (): Record<string, unknown> | null => (kind === 'CAN' ? can : kind === 'FREIGHT_CERT' ? fc : gen) as Record<string, unknown> | null
  const saveAsDraft = async () => {
    const b = bodyNow()
    if (!b || !shipment.dbId) return
    setBusy(true); setErr('')
    const e = nv ? await certDraft(shipment.dbId, b) : await saveDraft(shipment.dbId, kind, b)
    setBusy(false)
    if (e) setErr(e); else { setNote('Draft saved. Nothing is numbered or locked yet.'); onIssued() }
  }
  const discard = async () => { if (shipment.dbId) { const e = nv ? await certDraft(shipment.dbId, null) : await discardDraft(shipment.dbId, kind); if (e) setErr(e); else { setNote('Draft discarded.'); onIssued() } } }
  const download = (blob: Blob, name: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000) }
  const stem = () => `${shipment.ref.replace(/[^A-Za-z0-9]+/g, '-')}_${kind}_v${(ns?.revision ?? 0) + 1}`
  const asDraft = ns?.existing && !signs ? '' : '_DRAFT' // the preview of a signed document is never the document
  const downloadPdf = () => { if (blobRef.current) { download(blobRef.current, `${stem()}${asDraft}.pdf`); logExport('pdf', `${DOC_TITLE[kind]} ${shipment.ref}`) } }
  const downloadWord = async () => { const sp = specNow(); if (sp) { download(await specToDocx(sp), `${stem()}${asDraft}.docx`); logExport('docx', `${DOC_TITLE[kind]} ${shipment.ref}`) } }
  const copyText = async () => { const sp = specNow(); if (sp) { await navigator.clipboard.writeText(specToText(sp)); setNote('Text copied to the clipboard.') } }
  const applyEarlier = (i: number) => {
    const b = earlier[i]?.body; if (!b) return
    if (kind === 'CAN') setCan({ ...(cb as CanBody), ...(b as unknown as CanBody), free_from: (b as { free_from?: string }).free_from }); else if (kind === 'FREIGHT_CERT') setFc({ ...(fb as FcBody), ...(b as unknown as FcBody), terms: (fb as FcBody).terms }); else setGen(b as unknown as GenBody)
    setNote('Started a new draft from an earlier document of this customer. Check every field before issuing.')
  }

  // siddharth, 30 Dec: what is changed on the notice is changed on the booking too
  const toBooking = kind === 'CAN' && can && cb && canOpened.current && !(shipment as { closedAt?: string | null }).closedAt ? noticeChanges(can, canOpened.current, cb) : null
  const saveToBooking = async (): Promise<string | null> => {
    if (!toBooking?.says.length || !shipment.dbId) return null
    const bad: string[] = [], onVoyage = !!shipment.voyageId && Object.keys(toBooking.dates).length > 0
    const ask = datesOn && Object.keys(toBooking.dates).length > 0 // this booking or all bookings with the vessel
    const own = { ...toBooking.booking, ...(onVoyage || ask ? {} : toBooking.dates) }
    if (Object.keys(own).length) {
      const r = await supabase.from('ff_shipments').update(own).eq('id', shipment.dbId).select('id')
      if (r.error || !r.data?.length) bad.push(r.error?.message ?? 'you may not change this booking')
    }
    if (ask) {
      const d = (x: unknown) => String(x ?? '').slice(0, 10), now = { polEta: d(shipment.polEta), polEtd: d(shipment.polEtd), podEta: d(shipment.podEta) }
      const moved = await sailing.askSailing({ voyageId: shipment.voyageId ?? null, voyageName: [shipment.vesselName, shipment.voyageNo].filter(Boolean).join(' '), ff: { id: shipment.dbId, ref: shipment.ref }, now,
        onVoyage: shipment.voyageId ? await voyageNow(shipment.voyageId) : null, typed: { ...now, polEtd: d(toBooking.dates.pol_etd ?? now.polEtd), podEta: d(toBooking.dates.pod_eta ?? now.podEta) } })
      if (moved === null) bad.push('the sailing dates were left as they are')
    } else if (onVoyage) {
      const { data: v } = await supabase.from('vessel_voyages').select('pol_eta, pol_etd, pod_eta').eq('id', shipment.voyageId!).maybeSingle()
      const was = v as { pol_eta: string | null; pol_etd: string | null; pod_eta: string | null } | null
      const r = was ? await supabase.rpc('set_voyage_dates', { p_voyage: shipment.voyageId, p_pol_eta: was.pol_eta, p_pol_etd: toBooking.dates.pol_etd ?? was.pol_etd, p_pod_eta: toBooking.dates.pod_eta ?? was.pod_eta }) : { error: { message: 'the voyage could not be read' } }
      if (r.error) bad.push(r.error.message)
    }
    for (const b of toBooking.boxes) {
      const r = await supabase.from('ff_containers').update(b.set).eq('ff_shipment_id', shipment.dbId).ilike('container_no', b.no).select('id')
      if (r.error || !r.data?.length) bad.push(`${b.no}: ${r.error?.message ?? 'not saved'}`)
    }
    const store = useDataStore.getState()
    void (onVoyage || ask ? store.fetchFfShipments() : store.refreshFfShipment(shipment.dbId))
    return bad.length ? bad.join('. ') : null
  }

  const issue = async () => {
    if (!full || !company || missing.length) return
    setBusy(true); setErr('')
    // rebuild with the issue time so the PDF carries the moment of issue
    const final = { ...full, ...commonFields(ns as NumberState, company.block) } as CanPayload | FcPayload | GenPayload
    const blob = await renderPdf(kind, final, company.logoUrl, signs ? 'spot' : undefined)
    const res = nv ? await certIssue(nv, final as FcPayload, blob) : await issueDocument(shipment, kind, final, blob)
    // the signature and stamp of the company go on at the server; without them the certificate keeps its number but is not given out (SQL 4097)
    const unsigned = signs && !('error' in res) ? await signCertificate(res.path) : null
    setBusy(false)
    if ('error' in res) { setErr(res.error); return }
    if (unsigned) toastError(`Our sign and stamp did not go on, so the certificate cannot be opened or sent yet: ${unsigned} Press Sign again beside it.`)
    logExport('pdf', `${DOC_TITLE[kind]} ${shipment.ref}`)
    const e = await saveToBooking()
    if (e) toastError(`The notice is issued, but the booking was not changed: ${e}`)
    onIssued()
    onClose()
  }

  const title = DOC_TITLE[kind]
  // A13: the keyboard goes into the window, stays in it, and goes back to the button that opened it (Fedrex as it was).
  // Escape closes it only while nothing has been typed, so no work is lost by one key.
  const box = useRef<HTMLDivElement>(null), typed = useRef(false), keys = newKeys()
  useDialogKeys(box, keys, 'window')
  useEffect(() => {
    if (!keys) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !typed.current && isTopDialog(box.current)) { e.preventDefault(); onClose() } }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [keys, onClose])
  const setC = (k: keyof CanBody) => (v: string) => setCan((c) => (c ? { ...c, [k]: v } : c))
  const setF = (k: keyof FcBody) => (v: string) => setFc((c) => (c ? { ...c, [k]: v } : c))

  // on the page itself, not inside the card it was opened from: a glass card would keep the form within its own edges
  return <>{sailing.node}{createPortal(
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-3 max-sm:p-0">
      <div ref={box} {...(keys ? { role: 'dialog', 'aria-modal': true, 'aria-label': ns?.existing ? `Re-issue ${title}` : `Generate ${title}`, tabIndex: -1, style: { outline: 'none' } } : {})} onInput={() => { typed.current = true }} className="flex w-full max-w-[1400px] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <div>
            <h3 className="text-base font-semibold">{ns?.existing ? `Re-issue ${title}` : `Generate ${title}`}</h3>
            <p className="text-xs text-muted">
              {ns ? <>Number <span className="font-mono">{ns.number}</span> · {revisionLabel(ns.revision)}. {ns.existing ? 'A re-issue keeps the number; the old version stays viewable, marked SUPERSEDED.' : 'The number is taken only when you press Issue.'}</> : 'Loading…'}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-surface-2"><X size={16} /></button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="min-h-0 space-y-4 overflow-y-auto border-r border-line p-4">
            {!can && !fc && !gen && <p className="text-sm text-muted">Preparing from the booking…</p>}
            {(can || fc || gen) && earlier.length > 0 && (
              <label className="block text-[11px] text-muted">Duplicate: start from an earlier {title} of this customer
                <select className="mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-[13px] text-heading" value="" onChange={(e) => e.target.value !== '' && applyEarlier(Number(e.target.value))}>
                  <option value="">Choose…</option>
                  {earlier.map((x, i) => <option key={i} value={i}>{x.label}</option>)}
                </select>
              </label>
            )}
            {gen && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {gen.fields.map((x, i) => (
                    <Field key={x.k} label={x.k} value={x.v} base={x.orig} wide={x.wide} onChange={(v) => setGen({ ...gen, fields: gen.fields.map((y, j) => (j === i ? { ...y, v } : y)) })} />
                  ))}
                </div>
                <ContainerRows rows={gen.containers.map((c) => ({ no: c.no, size: c.size, seal: c.seal, description: '', packages: '', gross: '', net: '' }))} onChange={(rows) => setGen({ ...gen, containers: rows.map((r) => ({ no: r.no, size: r.size, seal: r.seal })) })} />
                <label className="block text-[11px] text-muted">Notes
                  <textarea className="mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-[13px] text-heading" rows={3} value={gen.notes} onChange={(e) => setGen({ ...gen, notes: e.target.value })} />
                </label>
                {changedFields(gen).length > 0 && <p className="text-[11px] text-wa">{changedFields(gen).length} field{changedFields(gen).length === 1 ? '' : 's'} changed from the booking: {changedFields(gen).map((x) => x.k).join(', ')}.</p>}
              </>
            )}
            {can && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Consignee *" value={can.consignee_name} base={cb?.consignee_name} onChange={setC('consignee_name')} wide />
                  <Field label="Consignee address" value={can.consignee_address} base={cb?.consignee_address} onChange={setC('consignee_address')} wide />
                  <Field label="IEC / GSTIN" value={can.consignee_ids} base={cb?.consignee_ids} onChange={setC('consignee_ids')} wide />
                  <Field label="Notify party" value={can.notify} base={cb?.notify} onChange={setC('notify')} />
                  <Field label="Shipper" value={can.shipper} base={cb?.shipper} onChange={setC('shipper')} />
                  <Field label="Customs broker (CHA)" value={can.cha} base={cb?.cha} onChange={setC('cha')} />
                  <DayField label="ETA at port of discharge *" value={can.eta_pod} base={cb?.eta_pod} onChange={setC('eta_pod')} onBad={badDay('the ETA')} />
                  <Field label="Vessel / voyage" value={can.vessel_voyage} base={cb?.vessel_voyage} onChange={setC('vessel_voyage')} />
                  <Field label="IGM no. / date" value={can.igm} base={cb?.igm} onChange={setC('igm')} />
                  <Field label="IGM item no." value={can.igm_item} base={cb?.igm_item} onChange={setC('igm_item')} />
                  <Field label="Free days (a number)" value={can.free_days_n ?? ''} base={cb ? cb.free_days_n ?? '' : undefined} onChange={(v) => setC('free_days_n')(v.replace(/[^0-9]/g, '').slice(0, 3))} hint={can.free_from ? `Counted from the ${can.free_from}` : 'Counted from the discharge date'} />
                  <div className="text-[11px] text-muted">{can.free_time_est ? 'Free time ends (est.)' : 'Free time ends'}<p className="mt-0.5 rounded-input border border-line bg-surface-2/50 px-3 py-1.5 text-[13px] text-heading">{deriveFreeTime(can).free_time_ends || '—'}</p><span className="mt-0.5 block text-[10px]">{can.free_time_est ? 'Estimated from the POD ETA until the discharge date (Arrived at POD) is ticked' : can.free_from ? `From the ${can.free_from}` : 'From the discharge date'}; the first day counts</span>{cb && freeEnd(can) !== freeEnd({ ...can, ...countFrom(cb) }) && <FromBooking value={freeEnd(can)} base={freeEnd({ ...can, ...countFrom(cb) })} onUse={() => setCan((c) => c && ({ ...c, ...countFrom(cb) }))} name="Free time ends" />}</div>
                  <Field label="CFS / terminal" value={can.cfs} base={cb?.cfs} onChange={setC('cfs')} />
                  <Field label="Empty return yard" value={can.empty_yard} base={cb?.empty_yard} onChange={setC('empty_yard')} />
                  <Field label="Port of loading" value={can.pol} base={cb?.pol} onChange={setC('pol')} />
                  <DayField label="ETD port of loading" value={can.etd_pol} base={cb?.etd_pol} onChange={setC('etd_pol')} onBad={badDay('the ETD')} />
                  <Field label="Port of discharge *" value={can.pod} base={cb?.pod} onChange={setC('pod')} />
                  <Field label="Place of delivery" value={can.place_of_delivery} base={cb?.place_of_delivery} onChange={setC('place_of_delivery')} />
                  <Field label="HBL no." value={can.hbl_no} base={cb?.hbl_no} onChange={setC('hbl_no')} />
                  <Field label="MBL no. / shipping line" value={can.mbl_line} base={cb?.mbl_line} onChange={setC('mbl_line')} />
                  <Field label="Shipment type / terms" value={can.shipment_type} base={cb?.shipment_type} onChange={setC('shipment_type')} />
                  <Field label="HBL freight terms" value={can.hbl_terms} base={cb?.hbl_terms} onChange={setC('hbl_terms')} />
                </div>
                <ContainerRows rows={can.containers} onChange={(rows) => setCan({ ...can, containers: rows })} />
              </>
            )}
            {fc && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Shipper" value={fc.shipper_name} base={fb?.shipper_name} onChange={setF('shipper_name')} />
                  <Field label="Shipper address" value={fc.shipper_address} base={fb?.shipper_address} onChange={setF('shipper_address')} />
                  <Field label="Consignee" value={fc.consignee_name} base={fb?.consignee_name} onChange={setF('consignee_name')} />
                  <Field label="Consignee address" value={fc.consignee_address} base={fb?.consignee_address} onChange={setF('consignee_address')} />
                  <Field label="Bill of lading no. *" value={fc.bl_no} base={fb?.bl_no} onChange={setF('bl_no')} />
                  <DayField label="B/L date (shipped on board)" value={fc.bl_date} base={fb?.bl_date} onChange={setF('bl_date')} onBad={badDay('the B/L date')} />
                  <Field label="Vessel / voyage" value={fc.vessel_voyage} base={fb?.vessel_voyage} onChange={setF('vessel_voyage')} />
                  <Field label="Description of goods" value={fc.goods} base={fb?.goods} onChange={setF('goods')} />
                  <Field label="Port of loading" value={fc.pol} base={fb?.pol} onChange={setF('pol')} />
                  <Field label="Port of discharge" value={fc.pod} base={fb?.pod} onChange={setF('pod')} />
                  <label className="block text-[11px] text-muted">Freight terms
                    <select value={fc.terms} disabled={!nv} onChange={(e) => setF('terms')(e.target.value)} className="mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-[13px] text-heading">
                      <option value="">Not set</option><option>Prepaid</option><option>Collect</option>
                    </select>
                    <span className="mt-0.5 block text-[10px] text-muted">{nv ? 'From the booking' : "As on the House BL. To change it, change the HBL freight terms on the booking."}</span>
                  </label>
                </div>
                <FcContainers rows={fc.containers} onChange={(rows) => setFc({ ...fc, containers: rows })} />
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{lockRate ? 'Freight per container (from the Sell, not typed here)' : certRule ? 'Freight per container (ocean freight only, at the sell rate)' : 'Freight per container (ocean freight only, from Rates)'}</p>
                  {lockRate && fc.freight.map((r, i) => (
                    <p key={i} data-testid="cert-sell" className="mb-1.5 rounded-input border border-line bg-surface-2/50 px-3 py-2 text-[13px] text-heading">{r.description}<span className="block tabular-nums"><b>{r.currency} {r.rate}</b> {r.basis.toLowerCase()}</span></p>
                  ))}
                  {!lockRate && fc.freight.map((r, i) => (
                    <div key={i} className="mb-2 grid grid-cols-6 gap-1.5">
                      <div className="col-span-3"><Field label="Description" value={r.description} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, description: v } : x)) })} /></div>
                      <div className="col-span-3"><Field label="Basis" value={r.basis} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, basis: v } : x)) })} /></div>
                      <div className="col-span-2"><Field label="Cur." value={r.currency} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, currency: v } : x)) })} /></div>
                      <div className="col-span-4"><Field label="Rate per container" value={r.rate} base={certRule ? fb?.freight[i]?.rate : undefined} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, rate: v } : x)) })} /></div>
                    </div>
                  ))}
                  {nv ? sellWhy && <p className="text-[11px] text-accent-coral">{sellWhy}</p> : (fc.freight.length === 0 || otherCur) && <p className="text-[11px] text-accent-coral">{certRule ? (otherCur ? `A sell rate of this booking is in ${otherCur}. A freight certificate is always in USD, so an Admin has to enter it in USD.` : 'The sell rate is not entered on this booking yet. Ask an Admin to enter it, then open this form again.') : "No ocean freight line in this booking's Rates yet. Add one (a charge named “Ocean freight”) and reopen this form."}</p>}
                </div>
              </>
            )}
          </div>
          <div className="relative min-h-[24rem] bg-surface-2/40 max-md:hidden">
            {previewUrl ? <iframe title="Preview" src={previewUrl + '#toolbar=0&navpanes=0'} className="h-full w-full" /> : <p className="p-6 text-sm text-muted">Building the preview…</p>}
            {building && previewUrl && <span className="absolute right-3 top-3 rounded-badge bg-surface px-2 py-1 text-[10px] text-muted shadow">Updating…</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
          <div className="min-w-0 text-xs">
            {kyc?.blocked && <div className="mb-1.5"><KycBlockedLine partyId={kyc.partyId} partyName={kyc.partyName} status={kyc.status} missing={kyc.missing} what="Issuing documents on this booking is" /></div>}
            {!!toBooking?.says.length && <p role="status" data-testid="notice-to-booking" className="mb-1 text-heading">Issuing also changes the booking: {toBooking.says.join(', ')}.{shipment.voyageId && Object.keys(toBooking.dates).length > 0 ? (datesOn ? ' If other bookings are on this vessel, you are asked whether they change too.' : ' The date goes to the voyage, so its other bookings follow.') : ''}</p>}
            {notes.length > 0 && <p role="status" data-testid="doc-notes" className="mb-1 text-amber-800 dark:text-amber-200">{notes.join(' ')}</p>}
            {missing.length > 0 ? <p className="text-accent-coral">Cannot issue yet. Missing: {missing.join(', ')}.</p> : <p className="text-muted">Issuing locks this version in the slot.{signs ? ' Our sign and stamp go on when it is issued.' : ' Neither document is signed; both say so.'}</p>}
            {err && <p className="mt-1 text-accent-coral">{err}</p>}
            {note && !err && <p key={note} className="m-fade mt-1 text-muted">{note === 'Text copied to the clipboard.' && <MTick className="mr-1 inline text-success" />}{note}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!rks && <Button size="sm" variant="ghost" disabled title="Sending by email comes later (no mail provider yet)">Send by email · Later</Button>}
            <Button size="sm" variant="ghost" onClick={() => void copyText()} title="Copy the text of this document to the clipboard"><Copy size={13} /> Copy text</Button>
            <Button size="sm" variant="ghost" disabled={!previewUrl} onClick={downloadPdf}><Download size={13} /> Download PDF</Button>
            <Button size="sm" variant="ghost" disabled={!full} onClick={() => void downloadWord()}><Download size={13} /> Download Word</Button>
            <Button size="sm" variant="ghost" onClick={() => void discard()} title="Throw away the saved draft">Discard draft</Button>
            <Button size="sm" variant="secondary" disabled={busy || !full} onClick={() => void saveAsDraft()}><Save size={13} /> Save as draft</Button>
            <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={busy || missing.length > 0 || !full || !!kyc?.blocked} title={kyc?.blocked ? `Blocked: ${blockReason(kyc)}` : undefined} className="disabled:opacity-50" onClick={() => void issue()}>{busy ? 'Working…' : ns?.existing ? `Issue v${ns.revision + 1}` : 'Issue'}</Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )}</>
}

function ContainerRows({ rows, onChange }: { rows: CanContainer[]; onChange: (r: CanContainer[]) => void }) {
  const patch = (i: number, p: Partial<CanContainer>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Containers ({rows.length}) *</p>
        <button type="button" className="text-xs text-link hover:underline" onClick={() => onChange([...rows, { no: '', size: '', seal: '', description: '', packages: '', gross: '', net: '' }])}><Plus size={11} className="mr-0.5 inline" />Add</button>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="mb-1.5 grid grid-cols-[1.4fr_0.8fr_0.8fr_1.2fr_0.9fr_0.9fr_0.9fr_auto] items-center gap-1">
          {(['no', 'size', 'seal', 'description', 'packages', 'gross', 'net'] as const).map((k) => (
            <TextInput key={k} className="!px-2 !py-1 text-[12px]" placeholder={k} value={r[k]} onChange={(e) => patch(i, { [k]: e.target.value })} />
          ))}
          <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="text-muted hover:text-accent-coral"><Trash2 size={13} /></button>
        </div>
      ))}
    </div>
  )
}

function FcContainers({ rows, onChange }: { rows: { no: string; size: string }[]; onChange: (r: { no: string; size: string }[]) => void }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Containers ({rows.length}) *</p>
        <button type="button" className="text-xs text-link hover:underline" onClick={() => onChange([...rows, { no: '', size: rows[rows.length - 1]?.size ?? '' }])}><Plus size={11} className="mr-0.5 inline" />Add</button>
      </div>
      <div className={`grid gap-1.5 ${isKineticCompany() ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-1">
            <TextInput className="!px-2 !py-1 text-[12px]" placeholder="Container no." value={r.no} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, no: e.target.value } : x)))} />
            <TextInput className="!px-2 !py-1 text-[12px] max-w-[4.5rem]" placeholder="20' GP" value={r.size} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, size: e.target.value } : x)))} />
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="text-muted hover:text-accent-coral"><Trash2 size={12} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}
