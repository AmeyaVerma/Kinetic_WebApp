import { DitFiles } from './DitFiles'
import { useUndo } from '../ui/UndoBar'
import { KycNote } from '../kyc/KycBadge'
import { KycBlockedLine, KycOverrideForm } from '../kyc/KycBlock'
import { Link, useNavigate } from 'react-router-dom'
import { newInvoiceOn } from '../../lib/searchActions'
import { useFfGate, useKlBookingGate, usePartyGate, blockReason } from '../../lib/kycBlock'
import { RecordHistory } from '../admin/RecordHistory'
import { RecordComments } from '../work/RecordComments'
import { SendButton } from '../ui/SendButton'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toastOk } from '../ui/Toast'
import { X } from 'lucide-react'
import { loadPrintIdentity } from '../../lib/identity'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { PartySearchField } from '../nvocc/PartySearchField'
import { BillToAddForm, BillToBooked, BillToFillTax, useCanAddBillTo, useCanFillBillTo } from './BillToMaster'
import { ItemSearch, type InvoiceItem } from './ItemSearch'
import { UomSelect } from './UomSelect'
import { InvoicePayments } from './ZohoPayPicker'
import { BookingPick, type PickedBooking } from './BookingPick'
import { ZohoPaymentSuggestions } from './ZohoPaymentSuggestions'
import { ZohoControls } from './ZohoControls'
import { TdsLetterStrip, useTdsLetter } from './TdsLetterStrip'
import { DocsMissingNote } from './DocsMissing'
import { docsMissingTarget, docsTabHref, missingText, useDocsMissing } from '../../lib/docsMissing'
import { buildInvoicePdf, InvoicePdfButton } from './InvoicePdfButton'
import { DraftPdfButton } from './DraftPdfButton'
import { partiesNamed, sameName } from '../../lib/partyByName'
import { boxesHint, dateHint, gstChoices, gstHint, isMainFreight, rateHint, startQty, stillNeeded, zeroRate } from '../../lib/invoiceHints'
import { ConfirmNoGstin, FieldNote, NOTED, RateNote, todayIndia, useBankRate, useBookingBoxes } from './InvoiceHints'
import { featureOn, useFeature } from '../../lib/features'
import { billsFreight, billsLocal, BILL_NAME, freightBack, isLocalBill, startLeft, startType, type BillType } from '../../lib/billType'
import { isFreightLine } from '../../lib/freightDue'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { BRAND, useCompanyKind, useFfKind } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { InvoicePo } from './InvoicePo'
import { owedAmount } from '../../lib/outstandingByCustomer'
import { calcLine, calcTotals, noteNeedsReason, inrStatement, invoiceRate, isSezTreatment, subtotalsByCurrency, taxContextFor, amountInWords, type EditorLine, type TaxContextResult } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { findRateCard, type Lane } from '../../lib/rateSource'
import { DateBox } from '../ui/DateInput'
import { addDays, loadCreditDays } from '../../lib/creditDays'
import { useIsAdmin } from '../finance/shared'
import { fitWidth } from '../../lib/fitWidth'
import { ReceiptsDialog } from './ReceiptsDialog'
import { AdminDeleteInvoiceDialog } from './AdminDeleteInvoiceDialog'
import { useRksTaxCheck, pendingLine, PAID_GREEN } from './RksPaidSidebar'
import { PaidStamp, usePaidStamp } from '../ui/doneMotion'
import { MakeReceiptButton } from './MakeReceiptButton'
import { ApprovalStrip } from './ApprovalStrip'
import { CreditNoteDoLine } from './CreditNoteYes'
import { NoteFromInvoice, useNoteSource } from './NoteFromInvoice'
import { InvoiceBookingLine } from './InvoiceBookingLine'
import { NO_ZOHO, NO_ZOHO_WHY, useNoZohoItem } from '../../lib/noZohoItem'
import { PurchaseDocs } from './PurchaseDocs'
import { useLocalOnInvoice } from './LocalOnInvoice'
import { PastLocals, usePastLocals } from './PastLocals'
import { LeaveAskBox, useLeaveAsk } from './LeaveAsk'
import { LineMenu } from './LineMenu'
import { lineFromItem, newKey } from './lineFromItem'
import { isOceanLine } from '../../lib/freightSell'
import { useFreightOnInvoice } from './useFreightOnInvoice'
import { useCertOnInvoice } from './useCertOnInvoice'
import { useBlFeeOnInvoice } from './useBlFeeOnInvoice'
import { checkInvoice, CheckedRest, FaultList, type InvoiceCheck } from './InvoiceFaults'
import { LOOK_FIRST, newFormKey, notConfirmed, saveOnce } from '../../lib/saveOnce'
import { clearLost } from '../../lib/connectionNote'
import { sendForApproval, useApprovalSetup, useApprovalState, type ApprovalKind } from '../../lib/invoiceApprovals'

export type DocType = 'sales' | 'debit_note' | 'credit_note'
const TITLE: Record<DocType, string> = { sales: 'Sales invoice', debit_note: 'Debit note', credit_note: 'Credit note' }

export interface InvoiceRow {
  id: string
  invoice_no: string | null
  erp_ref: string | null
  doc_kind: string
  type: string
  status: string
  made_in_erp: boolean
  locked_at: string | null
  party_id: string | null
  party_name: string | null
  party_gstin: string | null
  party_state: string | null
  currency: string
  fx_rate: number
  invoice_date: string
  due_date?: string | null
  subtotal: number
  tax_total: number
  grand_total: number | null
  total_inr: number
  tax_treatment: string
  against_invoice_id: string | null
  note_reason?: string | null
  note_reason_note?: string | null
  note_approved_at?: string | null
  booking_id: string | null
  ff_shipment_id: string | null
  zoho_invoice_id: string | null
  zoho_invoice_number: string | null
  zoho_status: string | null
  zoho_push_attempt: string | null
  zoho_exception_at: string | null
  zoho_exception_reason: string | null
  discount_approved_by: string | null
  saved_at: string | null
  created_at?: string
  /** SQL 2960: which Lifecycle billing step it stands on */
  bill_type?: BillType | null
}

interface PartyInfo {
  id: string
  name: string
  display?: string | null
  gstin: string | null
  state: string | null
  country: string | null
  gstTreatment: string | null
}

/** Blank country means India (parties master rule); only then do a GSTIN and an Indian state apply. */
const isIndian = (c: string | null) => !(c ?? '').trim() || /^(india|in|ind|bharat)$/i.test((c ?? '').trim())

/** #98: reasons offered when an Admin deletes a draft invoice. */
const DELETE_REASONS = ['Raised in error', 'Duplicate of another invoice', 'Wrong customer (bill-to)', 'Wrong booking', 'Wrong charges or amounts', 'Customer cancelled the job', 'Other'] as const

/**
 * The invoice editor (mockup screen 2). Shaded cells are calculated and cannot be typed. The figures update as you
 * type; the database recalculates them on save and that is what is kept. A saved invoice is a Proforma; Create Tax
 * Invoice (Finance or Admin) is one-way and locks every figure.
 */
const isNoteDoc = (k?: string | null) => k === 'Credit Note' || k === 'Debit Note'

export function InvoiceEditor({
  invoiceId, docType, booking, ff, prefillLines, prefillParty, against, startBill, withLocals, lane, pickBooking, onClose, onCreditNote,
}: {
  invoiceId: string | null
  docType: DocType
  booking?: { id: string; ref: string }
  ff?: { id: string; ref: string }
  prefillLines?: EditorLine[]
  /** The booking party. Without an id (typed as text on the booking) it is looked up by its name. */
  prefillParty?: { id: string | null; name: string } | null
  against?: InvoiceRow | null
  /** The type a new invoice starts with, when the button that opened it named one. */
  startBill?: BillType
  /** A new invoice that starts with the locals saved on the booking (Kinetic NVOCC, SQL 4098). */
  withLocals?: boolean
  /** Mode and lane of the booking or shipment, used to find a matching rate card. */
  lane?: Lane
  /** Opened from Invoicing (23 Dec): the booking is chosen here, or left empty. Gives the lines to start with, if any. */
  pickBooking?: (b: PickedBooking | null) => Promise<EditorLine[] | null>
  onClose: () => void
  /** Starts a Credit Note against this invoice (from the Delete box, SQL 3667). */
  onCreditNote?: () => void
}) {
  const user = useCurrentUser()
  const nav = useNavigate()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const role = String(viewAs ?? user?.role ?? '')
  const access = useAccess()
  // KP4: an NVOCC booking's invoice keeps Kinetic's own editor rules; only freight-forwarding shipments follow the RKS rules
  const isRksEd = useFfKind() === 'rks' && !booking
  const canCreate = isRksEd ? (access.can('acc.invoice.create.use') || access.can('rb.invoicing.use')) : (access.can('acc.invoice.create.use') || access.can('kb.invoicing.use'))
  const canEdit = isRksEd ? (access.can('acc.invoice.edit.use') || access.can('acc.invoice.create.use') || access.can('rb.invoicing.use')) : canCreate // Management reads only
  const adminDelete = isRksEd ? access.can('acc.invoice.delete.use') : role === 'admin'
  const [ownDraft, setOwnDraft] = useState(false) // SQL 4078: one's own Kinetic NVOCC draft that was never sent
  const canDelete = adminDelete || ownDraft
  const isRks = isRksEd
  const coKind = useCompanyKind()
  // Part 5 (18 Dec): a Kinetic NVOCC invoice (opened from an NVOCC booking) keeps Kinetic's own editor, but takes three RKS rules:
  // a USD invoice carries no GST at all (INR keeps GST), the Send button, and the Zoho payment suggestions (Kinetic's own Zoho).
  // Never true on RKS or Fedrex, so their invoices are unchanged.
  const klNvocc = coKind === 'kinetic' && !isRksEd
  // the database works out the lines of a Kinetic NVOCC invoice as for RKS: a currency on every line, its rate in rupees. The screen does the same, or the two disagree (health check, 26 Dec: dollars saved as rupees)
  const lineFx = isRks || klNvocc
  const pctDisc = isRks || klNvocc // siddharth, 30 Dec: a discount in per cent at Kinetic NVOCC too
  const ffRules = useFfKind() === 'rks' // RKS, and Kinetic (KR8): the party GSTIN check before an invoice (SQL 1281)
  // KR3: the RKS invoicing rules (notes and discounts need no approval) also cover a Kinetic freight invoice; a Kinetic NVOCC
  // invoice keeps its own approvals. Same test as the server's ff_rks_invoice(); on RKS it is always true.
  const rksCo = coKind === 'rks' || isRksEd
  const debitFree = useFeature('notes_like_rks') || rksCo // SQL 3672: on Kinetic NVOCC too a debit note needs a reason, not an approval
  const notesFree = debitFree // a credit note: an Admin says yes first (siddharth, 30 Dec; SQL 4054)
  const brandShort = BRAND[coKind].short
  const payWord = coKind !== 'fedrex' ? 'Record payment' : 'Paid' // F164, Kinetic too

  const [row, setRow] = useState<InvoiceRow | null>(null)
  const [party, setParty] = useState<PartyInfo | null>(null)
  const [company, setCompany] = useState<{ state_code: string | null; lut_number: string | null } | null>(null)
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })) // today in India: before 5:30 in the morning it was yesterday (F88)
  const [currency, setCurrency] = useState(against?.currency ?? 'INR')
  // 6,69,375.00 in rupees, 669,375.00 in any other currency: as the invoice PDF and the approval write it
  const money = (n: number) => owedAmount(currency, Number.isFinite(n) ? n : 0)
  const [currencies, setCurrencies] = useState<string[]>(['INR', 'USD'])
  const [heldBy, setHeldBy] = useState('')
  const [lines, setLines] = useState<EditorLine[]>(prefillLines ?? [])
  // RKS animation 43: a line added after the editor first showed its lines slides in (keys known at first show stay still)
  const seenKeys = useRef<Set<string> | null>(null)
  useEffect(() => { if (!seenKeys.current && lines.length) seenKeys.current = new Set(lines.map((l) => l.key)) }, [lines])
  // after an item is added the keyboard goes to its quantity (with a mouse or keyboard at hand; a phone's keyboard stays down). Fedrex as before.
  const toQty = useRef('')
  useEffect(() => {
    const k = toQty.current
    if (!k || !lines.some((l) => l.key === k)) return
    toQty.current = ''
    if (coKind === 'fedrex' || !window.matchMedia('(pointer: fine)').matches) return
    const box = [...document.querySelectorAll<HTMLInputElement>(`[data-qty="${CSS.escape(k)}"]`)].find((e) => e.getClientRects().length > 0)
    box?.focus(); box?.select()
  }, [lines, coKind])
  const newLine = (k: string) => (seenKeys.current && !seenKeys.current.has(k) ? 'm-rise' : '')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  // F2: a credit or debit note needs a reason, and an Admin's approval before it is issued (server: migration 0216)
  const NOTE_REASONS = ['Rate correction', 'Waived charge', 'Wrong quantity', 'Detention', 'Port shifting', 'Extra charge', 'Other']
  const isNote = noteNeedsReason(docType, { rksRules: isRks, klNvocc, notesFree })
  const [noteReason, setNoteReason] = useState('')
  const [noteNote, setNoteNote] = useState('')
  const isAdminUser = String(viewAs ?? user?.role) === 'admin'
  const [reason, setReason] = useState('')
  const [deleting, setDeleting] = useState(false)
  // SQL 1940: an Admin deletes a created RKS invoice from here too (the box checks Zoho and shows the payments)
  const [adminDeleting, setAdminDeleting] = useState(false)
  // #98: the delete reason is a pick from a list plus a note (Other needs the note); sent as "<pick>: <note>"
  const [delPick, setDelPick] = useState('')
  const [delNote, setDelNote] = useState('')
  const delReason = delPick ? (delNote.trim() ? `${delPick}: ${delNote.trim()}` : delPick) : ''
  const delReady = !!delPick && (delPick !== 'Other' || delNote.trim().length >= 3)
  // created, or open with somebody else: nothing can be done here. `locked` below adds a proforma that is with the approvers or approved (F123).
  const closed = !!row?.locked_at || !!heldBy
  // 1520 (change 2, 19 Dec 2026): the customer cut TDS on this booking and their TDS letter is not in. Then no Tax Invoice is created
  // (the button is off and says why; the database refuses it too), and a created Tax Invoice is not shown or printed until it is in.
  const { state: tds, reload: reloadTds } = useTdsLetter(ff?.id ?? row?.ff_shipment_id ?? null, booking?.id ?? row?.booking_id ?? null)
  const tdsWait = !!tds?.pending && docType === 'sales' && !isNoteDoc(row?.doc_kind)
  // 24 Dec (Siddharth, SQL 3220): on RKS and Kinetic the declaration is optional. The strip stays as a note; only Fedrex still waits for it.
  const tdsHolds = tdsWait && coKind === 'fedrex'
  const tdsHeld = tdsHolds && row?.doc_kind === 'Tax Invoice'
  // 1610 (Ameya 19 Dec): on RKS a draft (Proforma) becomes a Tax Invoice only once it is paid in full; the database refuses it otherwise
  const payFirst = coKind !== 'fedrex' && docType === 'sales' && !isNoteDoc(row?.doc_kind) && !row?.locked_at // Kinetic too (21 Dec, SQL 2600)
  const [pfDue, setPfDue] = useState<number | null>(null)
  const [paying, setPaying] = useState(false)
  const loadPfDue = useCallback(async () => {
    if (!payFirst || !row?.id) { setPfDue(null); return }
    const { data } = await supabase.rpc('invoice_balances', { p_ids: [row.id] })
    const b = ((data as { invoice_id: string; balance: number }[] | null) ?? [])[0]
    setPfDue(b ? Number(b.balance) : null)
  }, [payFirst, row?.id])
  useEffect(() => { void loadPfDue() }, [loadPfDue])
  const paidStamp = usePaidStamp(row?.id) && !(pfDue !== null && pfDue > 0.005) // a payment just recorded here settled it
  const unpaid = payFirst && (!row?.id || pfDue == null || pfDue > 0.005)
  // 1611 (Ameya 19 Dec): on RKS the Tax Invoice also needs the UTR, the payment advice and (when TDS was cut) the TDS declaration, unless
  // an Admin allowed it; the KYC (when the KYC block holds it) and any papers ticked in Settings > Documents must be in too. 1920 (Ameya
  // 19 Dec: "tax invoice doesnt need these documents , just kyc and the payment things i said"): RKS ticks no papers, so it is KYC + payment.
  // The grey button names what is pending when hovered.
  const { check: rksCheck, failed: rksCheckFailed, reload: reloadRksCheck } = useRksTaxCheck(row?.id ?? null, payFirst)
  const rksKyc = (rksCheck?.docs ?? []).filter((d) => d.startsWith('KYC '))
  const rksPapers = (rksCheck?.docs ?? []).filter((d) => !d.startsWith('KYC '))
  const rksPayOpen = (rksCheck?.missing ?? []).length > 0 && !rksCheck?.override
  const rksPending = payFirst ? (!row?.id ? 'Save the draft first' : rksCheckFailed ? (unpaid ? 'Payment pending' : '') : pendingLine(rksCheck)) : ''
  const rksBlocked = payFirst && (rksCheckFailed ? unpaid
    : (!row?.id || !rksCheck || ((rksCheck.missing ?? []).length > 0 && !rksCheck.override) || (!!row.ff_shipment_id && (rksCheck.docs ?? []).length > 0) || !!rksCheck.tds_late?.length))
  // 4056: only another booking's late TDS declaration is in the way: nothing to do on this invoice
  const onlyLate = !!rksCheck?.tds_late?.length && !rksPayOpen && !(row?.ff_shipment_id && (rksCheck.docs ?? []).length)
  const payBlocked = payFirst ? rksBlocked : unpaid
  const tdsBlocked = tdsHolds && (!payFirst || rksCheckFailed)
  // 23 Dec (Siddharth, SQL 2840): only a proforma is approved: Seema and Siddharth check it, Capt. Khurana decides last. The tax invoice and the
  // Zoho link need no approval of their own, but a new proforma must be approved before its tax invoice is made (the database refuses it too).
  const setup = useApprovalSetup()
  const { state: appr, reload: reloadAppr } = useApprovalState(row?.id ?? null, row?.saved_at ?? null)
  const apprWaiting = appr?.request?.status === 'Waiting'
  // F123 (SQL 3313, 3523): on RKS and Kinetic a proforma is locked once it is sent; Take back opens it again. The database refuses a change too.
  const sentLock = coKind !== 'fedrex' && !!row && !row.locked_at && (apprWaiting || appr?.request?.status === 'Approved')
  const locked = closed || sentLock
  const ownId = klNvocc && !adminDelete && !locked ? row?.id : undefined
  const sentOnce = appr?.request?.status // a draft sent for approval is not one's own to delete any more
  useEffect(() => {
    let on = true
    if (!ownId) { setOwnDraft(false); return }
    void supabase.rpc('my_draft_deletable', { p_id: ownId }).then(({ data }) => { if (on) setOwnDraft(data === true) })
    return () => { on = false }
  }, [ownId, sentOnce])
  const apprKind: ApprovalKind | null = row?.locked_at ? null
    : isNoteDoc(row?.doc_kind) || docType !== 'sales'
      ? (() => { const k = (docType === 'credit_note' || row?.doc_kind === 'Credit Note') ? 'Credit Note' : 'Debit Note'; return row ? (appr?.needs_final ? k : null) : setup?.[k] ? k : null })()
      : !row ? (setup?.Proforma ? 'Proforma' : null)
        : appr?.hold ? 'Proforma' : null
  const [sending, setSending] = useState(false)
  const [sendNote, setSendNote] = useState('')
  // 24 Dec: what does not match the booking, shown before it goes for approval
  const [faults, setFaults] = useState<InvoiceCheck | null>(null)
  const purchasePending = useRef<((invoiceId: string) => Promise<boolean>) | null>(null)
  // 1510 (change 5): while the company's KYC block is on, a bill-to with Partial or No KYC cannot get a new proforma or a tax invoice,
  // unless the booking is a running one (made before the block or under an override). Credit and debit notes are never blocked.
  const kycSales = docType === 'sales' && !closed
  const kycParty = usePartyGate(kycSales ? party?.id : null)
  const kycFfId = kycSales ? (ff?.id ?? row?.ff_shipment_id ?? null) : null
  const kycFf = useFfGate(kycFfId)
  // 1730: on a Kinetic NVOCC booking (bookings table) the same test reads kl_booking_kyc_gate. Before 1730, and on any other
  // company, an invoice on a booking is never greyed here, as before (the database still checks).
  const kycBkId = kycSales && klNvocc && !kycFfId ? (booking?.id ?? row?.booking_id ?? null) : null
  const kycBk = useKlBookingGate(kycBkId)
  // a running booking keeps its invoices; while the booking's gate loads, nothing is greyed (the database still checks)
  const kycBlocked = !!kycParty?.blocked && !(kycFfId && (!kycFf || kycFf.running))
    && (kycBkId ? !!kycBk && !kycBk.running : !(booking?.id ?? row?.booking_id))
  // a saved proforma for the same bill-to can still be saved again; a new one, or a changed bill-to, cannot
  const kycBlocksSave = kycBlocked && (!row || row.party_id !== party?.id)
  const kycTitle = kycBlocked && kycParty ? `Blocked: ${blockReason(kycParty, party?.name)}` : undefined
  // 1530 (change 10, 19 Dec 2026): on a sales proforma raised on an RKS booking, the papers on the company's list, the bill-to party's KYC
  // (when the KYC block holds it) and the TDS letter must be in before the Tax Invoice. The proforma itself is always allowed. The button
  // stays grey with "Missing: ..." and the database refuses it too (create_tax_invoice), so both say the same list.
  const dmFf = ff?.id ?? row?.ff_shipment_id ?? null
  // 1750 (change 10, Kinetic NVOCC): a proforma on a Kinetic NVOCC booking reads the same check from the booking (kl_docs_missing).
  // Never on RKS or Fedrex (klNvocc is Kinetic only). Before 1750 is applied the reader is not there, dm stays null and nothing changes.
  const dmTarget = docsMissingTarget({ ffId: dmFf, bookingId: booking?.id ?? row?.booking_id ?? null, kinetic: klNvocc })
  const dmBk = dmTarget?.kind === 'kl' ? dmTarget.id : null
  const dmApplies = !!dmTarget && docType === 'sales' && !isNoteDoc(row?.doc_kind) && (!row || row.doc_kind === 'Proforma') && !row?.locked_at
  const { state: dm } = useDocsMissing(dmApplies ? dmFf : null, party?.id ?? null, dmApplies ? dmBk : null)
  const dmBlock = dmApplies && !!dm && dm.missing.length > 0
  // 17 Dec (Ameya): Bill to "Add to Master" (GSTIN needed) and filling a missing GSTIN / state, both saved in the Parties master (SQL 1267)
  const canAddBillTo = useCanAddBillTo()
  const canFillBillTo = useCanFillBillTo(canEdit)
  const noBookingParty = !invoiceId && !row && !against && docType === 'sales' && !pickBooking && !!(booking || ff) && !prefillParty?.id && !prefillParty?.name
  const [addingParty, setAddingParty] = useState<string | null>(null)

  const loadParty = async (id: string) => {
    // gst_treatment (SQL 1268) is read on its own, so the editor still opens on a database without that column
    const [{ data }, { data: gt }] = await Promise.all([
      supabase.from('parties').select('id, legal_name, display_name, gstin, state, country').eq('id', id).maybeSingle(),
      supabase.from('parties').select('gst_treatment').eq('id', id).maybeSingle(),
    ])
    if (data) setParty({ id: data.id, name: data.legal_name || data.display_name, display: data.display_name, gstin: data.gstin, state: data.state, country: data.country, gstTreatment: (gt as { gst_treatment?: string | null } | null)?.gst_treatment ?? null })
  }
  // Siddharth, 28 Dec: Bill to starts with the booking party. Half of Kinetic's NVOCC bookings hold that party as typed text, so it is found by its name.
  // A name that is not in the parties list stays in the box, with a form under it to put it there: an invoice needs a party of the list.
  const [booked, setBooked] = useState<{ name: string; many: boolean } | null>(null)
  const loadPartyNamed = async (name: string) => {
    const first = name.trim().split(/[\s.,()-]+/).find(Boolean)?.replace(/[%_\\]/g, '') ?? ''
    if (!first) return
    const tenant = useAuthStore.getState().activeCompanyId ?? ''
    const [a, b] = await Promise.all((['legal_name', 'display_name'] as const).map((c) => supabase.from('parties').select('id, legal_name, display_name').eq('tenant_id', tenant).is('merged_into', null).ilike(c, `${first}%`).limit(500)))
    if (a.error || b.error) return
    const rows = [...new Map([...(a.data ?? []), ...(b.data ?? [])].map((p) => [p.id as string, p as { id: string; legal_name: string | null; display_name: string | null }])).values()]
    const hit = partiesNamed(rows, name)
    if (hit.length === 1) void loadParty(hit[0].id); else setBooked({ name: name.trim(), many: hit.length > 1 })
  }
  // #107: the customer's credit days set the due date (invoice date + days). Shown as a date; the number of days only to an Admin.
  const seesTerms = useIsAdmin()
  const [creditDays, setCreditDays] = useState<number | null>(null)
  useEffect(() => {
    if (!isRks || !party?.id) { setCreditDays(null); return }
    let live = true
    void loadCreditDays(party.id).then((d) => { if (live) setCreditDays(d) })
    return () => { live = false }
  }, [isRks, party?.id])
  // #120: the bill-to starts as the booking's customer; billing anyone else shows a warning (it stays allowed: a notify party or
  // overseas agent is sometimes billed on purpose)
  // A Kinetic NVOCC booking too; half of those hold the party as typed text, compared by name. Only while it can still be changed: NVOCC often bills several customers.
  const billsBooking = (isRks || (klNvocc && !locked)) && !against && docType === 'sales'
  const bookingCustomerId = billsBooking ? (prefillParty?.id ?? null) : null
  const typedCustomer = billsBooking && !bookingCustomerId ? (prefillParty?.name ?? '').trim() : ''
  const [linkedName, setBookingCustomerName] = useState('')
  const bookingCustomerName = typedCustomer || linkedName
  // 17 Dec (SQL 1275, RKS company): the GSTIN is needed before an invoice (a booking no longer needs it). Shown before Save,
  // in the database's own words; the database refuses the save the same way.
  const [gstGap, setGstGap] = useState<string | null>(null)
  useEffect(() => {
    setGstGap(null)
    if (!ffRules || docType !== 'sales' || isNote || !party?.id || (party.gstin ?? '').trim()) return
    let live = true
    void supabase.rpc('party_gstin_gap', { p_party: party.id }).then(({ data }) => { if (live) setGstGap((data as string | null) ?? null) })
    return () => { live = false }
  }, [ffRules, docType, isNote, party?.id, party?.gstin, party?.gstTreatment])
  useEffect(() => {
    if (!bookingCustomerId) return
    let live = true
    void supabase.from('parties').select('legal_name, display_name').eq('id', bookingCustomerId).maybeSingle().then(({ data }) => {
      const d = data as { legal_name: string | null; display_name: string | null } | null
      if (live) setBookingCustomerName(d?.legal_name || d?.display_name || '')
    })
    return () => { live = false }
  }, [bookingCustomerId])
  const billToDiffers = !!party && (bookingCustomerId ? party.id !== bookingCustomerId : !!typedCustomer && !sameName(party.name, typedCustomer) && !sameName(party.display, typedCustomer))
  const billBooking = () => { if (bookingCustomerId) void loadParty(bookingCustomerId); else { setParty(null); void loadPartyNamed(typedCustomer) } }
  // the customer that came with a booking chosen on this screen leaves with it; one picked by hand stays
  const fromBooking = useRef<string | null>(null)
  const dueDate = isRks && creditDays != null && !locked ? addDays(date, creditDays) : (row?.due_date ?? null)

  useEffect(() => {
    void (async () => {
      const [{ data: cur }, { data: cs }] = await Promise.all([
        supabase.from('currencies').select('code').eq('active', true).order('code'),
        supabase.from('company_settings').select('state_code').maybeSingle(),
      ])
      const pidLut = (await loadPrintIdentity()).lut_number
      // INR and USD only (Siddharth's mockup); the server also refuses a currency the company has not switched on
      setCurrencies(((cur as { code: string }[]) ?? []).map((c) => c.code).filter((c, i, all) => (c === 'INR' || c === 'USD') && all.indexOf(c) === i))
      setCompany(cs ? { ...(cs as { state_code: string | null }), lut_number: pidLut } : null)
      if (invoiceId) {
        const [{ data: inv }, { data: ls }] = await Promise.all([
          supabase.from('invoices').select('*').eq('id', invoiceId).maybeSingle(),
          supabase.from('invoice_lines').select('*').eq('invoice_id', invoiceId).order('line_no'),
        ])
        if (inv) {
          setRow(inv as InvoiceRow)
          setDate((inv as InvoiceRow).invoice_date)
          setCurrency((inv as InvoiceRow).currency)
          setNotes((inv as { notes: string | null }).notes ?? '')
          if ((inv as InvoiceRow).party_id) void loadParty((inv as InvoiceRow).party_id as string)
        }
        setLines(
          ((ls as Record<string, unknown>[]) ?? []).map((l) => ({
            key: newKey(), itemId: (l.item_id as string) ?? null, name: String(l.particulars), sac: (l.sac_code as string) ?? null,
            narration: (l.narration as string) ?? '', qty: Number(l.qty), uom: String(l.uom ?? 'NOS'), currency: String(l.currency),
            // a locked line from before C8 has no inr_amount and its ex_rate is the old line-to-invoice rate: read it as INR 1, or the invoice's rate for a line in a foreign invoice currency
            // a draft in dollars saved with the rate 1 asks for its rate again
            exRate: lineFx && !(inv as InvoiceRow | null)?.locked_at && String(l.currency) === 'USD' && Number(l.ex_rate) <= 1 ? 0 : lineFx && l.inr_amount == null && inv ? (String(l.currency) === 'INR' ? 1 : String(l.currency) === (inv as InvoiceRow).currency ? Number((inv as InvoiceRow).fx_rate) || 1 : Number(l.ex_rate)) : Number(l.ex_rate),
            rate: Number(l.rate), discount: Number(l.discount), discountPct: l.discount_pct != null ? Number(l.discount_pct) : (pctDisc ? (Number(l.amount) > 0 ? Math.round((Number(l.discount) / Number(l.amount)) * 10000) / 100 : 0) : undefined), gstRate: Number(l.gst_rate), source: ((l.rate_source as EditorLine['source']) ?? 'typed'), validTo: (l.rate_valid_to as string) ?? null,
          })),
        )
      } else if (against?.party_id) void loadParty(against.party_id) // a note goes to the customer of its invoice, who need not be the booking's customer
      else if (prefillParty?.id) void loadParty(prefillParty.id)
      else if (prefillParty?.name && docType === 'sales') void loadPartyNamed(prefillParty.name)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId])

  // A16: a draft is edited by one person at a time. The claim is renewed every minute while the editor is open.
  useEffect(() => {
    if (!isRks || !row?.id || row.locked_at) return
    const id = row.id
    const claim = () => void supabase.rpc('claim_invoice_edit', { p_id: id }).then(({ data }) => { const d = data as { ok?: boolean; by?: string } | null; setHeldBy(d && d.ok === false ? d.by ?? 'someone else' : '') })
    claim()
    const t = setInterval(claim, 60000)
    // The rpc builder only sends once awaited or chained: a bare `void supabase.rpc(...)` never released the claim, so the next
    // person waited the full 3 minutes. Promise.resolve chains it.
    return () => { clearInterval(t); void Promise.resolve(supabase.rpc('release_invoice_edit', { p_id: id })).catch(() => undefined) }
  }, [isRks, row?.id, row?.locked_at])

  const ctx: TaxContextResult | null = useMemo(() => (party ? taxContextFor({ gstin: party.gstin, state: party.state, country: party.country, gstTreatment: party.gstTreatment }, company?.state_code ?? '27') : null), [party, company])
  // F1: an RKS invoice stated in USD carries no GST of any kind, whoever the customer is (export under LUT)
  const taxType = (isRks || klNvocc) && currency === 'USD' ? 'ZERO_RATED_LUT' : ctx && ctx.ok ? ctx.type : 'IGST'
  // RKS (C8): each line has its own currency and rate; a USD invoice takes the USD figure of an INR line at the rate of its first USD line
  const rksRate = invoiceRate(lines, currency)
  // 7 Dec (Phase 17): on screen a USD invoice shows USD only. The rate is still typed and kept (books, Zoho, and the INR block on the printed PDF).
  const usdOnly = lineFx && currency === 'USD'
  const rks = lineFx ? { rate: rksRate } : undefined
  const totals = useMemo(() => calcTotals(lines, currency, taxType, rks), [lines, currency, taxType, rksRate]) // eslint-disable-line react-hooks/exhaustive-deps
  // a credit or debit note: the invoice it is raised against, also when a saved note is opened again
  const isCredit = docType === 'credit_note' || row?.doc_kind === 'Credit Note'
  // siddharth, 30 Dec: a credit note needs an Admin's yes on exactly its figures (SQL 4054). An Admin who issues it gives that yes
  const [cnState, setCnState] = useState<{ status?: string; by?: string; why?: string } | null>(null)
  const loadCnState = async (id: string) => { const { data } = await supabase.rpc('credit_note_state', { p_id: id }); setCnState((data as { status?: string } | null) ?? null) }
  useEffect(() => { if (isCredit && row?.id && !row.locked_at && coKind !== 'fedrex') void loadCnState(row.id); else setCnState(null) }, [isCredit, row?.id, row?.locked_at, row?.saved_at, coKind])
  const { src: noteSrc, failed: noteSrcFailed } = useNoteSource(docType !== 'sales' || isNoteDoc(row?.doc_kind) ? against?.id ?? row?.against_invoice_id ?? null : null, row?.id ?? invoiceId ?? null, { fx: lineFx, pct: pctDisc })
  const agn = against ?? noteSrc?.inv ?? null
  const noteWrongParty = !!row?.locked_at && isNoteDoc(row.doc_kind) && !!agn?.party_id && !!row.party_id && agn.party_id !== row.party_id
  // a draft that was saved for somebody else takes the customer of its invoice (the database does the same when it is saved)
  useEffect(() => {
    if (row && !row.locked_at && isNoteDoc(row.doc_kind) && agn?.party_id && party && party.id !== agn.party_id) void loadParty(agn.party_id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id, agn?.party_id, party?.id])
  const noteLines = useMemo(() => lines.map((l) => ({ name: l.name, taxable: calcLine(l, currency, taxType, rks).taxable })), [lines, currency, taxType, rksRate]) // eslint-disable-line react-hooks/exhaustive-deps
  const sources = [...new Set(lines.map((l) => l.source))]
  const rateSource = sources.length === 0 ? '—' : sources.map((s, i) => (s === 'booking' ? 'Booking rates' : s === 'rate_card' ? 'Rate cards' : s === 'local' ? 'Local charges' : i === 0 ? 'Invoice-time rates' : 'invoice-time rates')).join(' + ')

  // 17 Dec: billing a new invoice to an SEZ unit or developer starts every line at 0% (zero-rated under LUT). Typed rates after that stay.
  const sezParty = isSezTreatment(party?.gstTreatment)
  useEffect(() => {
    if (!sezParty || row || locked) return
    setLines((ls) => (ls.some((l) => l.gstRate !== 0) ? ls.map((l) => ({ ...l, gstRate: 0 })) : ls))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sezParty, party?.id])
  // F134: charges Zoho Books does not have, said here and not after the tax invoice
  const noZoho = useNoZohoItem(docType === 'sales' && !row?.zoho_invoice_id ? lines.map((l) => ({ name: l.name, item: l.itemId })) : [])
  const zohoTag = (l: EditorLine) => (noZoho.has(l.name.trim()) ? <span data-testid="no-zoho-item" title={NO_ZOHO_WHY} className="mt-1 inline-block rounded-badge bg-was px-1.5 py-px text-[11px] font-semibold text-wa">{NO_ZOHO}</span> : null)
  // 28 Dec: the item behind a line, by its key. A name typed over another item keeps that item's SAC and GST %, so the line says so and offers to change the item
  const itemOf = useRef(new Map<string, { id: string | null; name: string }>())
  for (const l of lines) if (itemOf.current.get(l.key)?.id !== l.itemId || !itemOf.current.has(l.key)) itemOf.current.set(l.key, { id: l.itemId, name: l.name })
  const [pickFor, setPickFor] = useState<{ key: string; how: 'swap' | 'below' } | null>(null)
  const renamed = (l: EditorLine): ReactNode => {
    if (locked || coKind === 'fedrex' || !l.name.trim()) return null
    const was = itemOf.current.get(l.key)?.name.trim().toLowerCase() ?? '', is = l.name.trim().toLowerCase()
    const said = !l.itemId ? (row || invoiceId || docType !== 'sales' ? '' /* a line brought in from its invoice */ : 'Not in the Invoice items list.') : was && !is.includes(was) && !was.includes(is) ? `Only the name is changed. The item is still ${itemOf.current.get(l.key)?.name}, SAC ${l.sac ?? 'not set'}.` : ''
    return said ? <span data-testid="line-renamed" className="mt-1 block max-w-[230px] text-[12px] font-medium leading-snug text-warning max-md:max-w-none">{said} <button type="button" className="font-semibold text-link underline" onClick={() => setPickFor({ key: l.key, how: 'swap' })}>Change the item</button></span> : null
  }
  const lineMenu = (l: EditorLine, i: number, big = false) => <LineMenu big={big} name={l.name} first={i === 0} last={i === lines.length - 1}
    onSwap={() => setPickFor({ key: l.key, how: 'swap' })} onBelow={() => setPickFor({ key: l.key, how: 'below' })}
    onCopy={() => setLines((ls) => ls.flatMap((x) => (x.key === l.key ? [x, { ...x, key: newKey() }] : [x])))}
    onMove={(by) => setLines((ls) => { const at = ls.findIndex((x) => x.key === l.key), to = at + by; if (at < 0 || to < 0 || to >= ls.length) return ls; const n = [...ls]; [n[at], n[to]] = [n[to], n[at]]; return n })} />
  const patch = (k: string, p: Partial<EditorLine>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)))
  const num = (v: string) => (v === '' ? 0 : Number(v))
  // RKS: every foreign line needs its own rate, and a USD invoice needs a USD line (the server refuses it too)
  const exPrompt = lineFx ? lines.some((l) => l.currency !== 'INR' && !(l.exRate > 0)) || (currency !== 'INR' && !(rksRate > 0)) : lines.some((l) => l.currency !== currency && !(l.exRate > 0))
  const inr = useMemo(() => inrStatement(lines, currency, taxType, lineFx ? rksRate : currency === 'INR' ? 1 : (lines.find((l) => l.currency !== currency)?.exRate ?? 1), lineFx), [lines, currency, taxType, rksRate, lineFx])
  const perCurrency = useMemo(() => subtotalsByCurrency(lines), [lines])
  // a new line in a foreign currency takes the rate already typed for that currency on this invoice
  const rksEx = (cur: string, ls: EditorLine[]) => (cur === 'INR' ? 1 : ls.find((x) => x.currency === cur && x.exRate > 0)?.exRate ?? 0)

  // Siddharth, 23 Dec (SQL 2960): Freight (one per booking) or Local (many); the invoice then stands on that Lifecycle step by itself
  const [billPick, setBillPick] = useState<BillType | null>(startBill === 'local' ? null : startBill ?? null) // the panel's 'local' is where it starts, not somebody's choice
  // the ocean freight a new invoice starts with is not for a Local invoice: it goes when Local is chosen, unless somebody changed it, and is back with Freight
  const started = useRef<EditorLine[]>(prefillLines ?? []), [tookOut, setTookOut] = useState<EditorLine[] | null>(null)
  const pickBill = (t: BillType) => {
    setBillPick(t)
    if (row || invoiceId || !isLocalBill(t)) return
    const go = fs.on ? lines.filter((l) => isOceanLine(l.name)).map((l) => l.key) : startLeft(lines, started.current) // with 4052 the ocean freight is the sell, never typed over
    if (go.length) { setTookOut(lines.filter((l) => go.includes(l.key))); setLines((ls) => ls.filter((l) => !go.includes(l.key))) }
  }
  const typed = docType === 'sales' && !against && !!(booking?.id ?? ff?.id ?? row?.booking_id ?? row?.ff_shipment_id)
  const nvTypes = useFeature('nv_bill_types') && klNvocc && !!(booking?.id ?? row?.booking_id) // SQL 3673: Detention, Repair recovery, and a freight invoice for each customer
  // SQL 4016: a second local invoice starts as an additional one, which the DO does not wait for. undefined while it is read
  const [hasLocal, setHasLocal] = useState<boolean | undefined>(undefined)
  const [hasFreight, setHasFreight] = useState<(string | null)[]>([]) // the customers its freight is billed to already
  const onFf = ff?.id ?? row?.ff_shipment_id ?? null, onBk = onFf ? null : booking?.id ?? row?.booking_id ?? null, untyped = typed && coKind !== 'fedrex' && !row?.bill_type && !(invoiceId && !row)
  useEffect(() => {
    setHasFreight([]) // never the answer of the booking chosen before
    if (!untyped || !(onFf || onBk)) { setHasLocal(false); return }
    let live = true
    setHasLocal(undefined)
    void Promise.resolve(supabase.from('invoices').select('id, created_at, party_id, type, bill_type, doc_kind, status, made_in_erp, document_request_id, deleted_at, invoice_lines(particulars)').eq('type', 'AR').eq(onFf ? 'ff_shipment_id' : 'booking_id', (onFf ?? onBk)!))
      .then(({ data }) => { if (live) setHasFreight(((data ?? []) as { id: string; party_id: string | null }[]).filter((r) => r.id !== row?.id && billsFreight([r] as Parameters<typeof billsFreight>[0])).map((r) => r.party_id)); if (live) setHasLocal(billsLocal((data ?? []) as Parameters<typeof billsLocal>[0], row ? { id: row.id, created_at: row.created_at } : null)) }, () => { if (live) setHasLocal(false) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [untyped, onFf, onBk, row?.id])
  const billType = billPick ?? row?.bill_type ?? startType(lines.map((l) => l.name).filter((n) => startBill !== 'local' || !isFreightLine(n)), nvTypes, !!hasLocal)
  // SQL 4052: the ocean freight on a proforma is the booking's sell, filled in and not typed over (RKS and Kinetic)
  const fs = useFreightOnInvoice({
    on: typed && !locked && canEdit && (coKind === 'rks' || coKind === 'kinetic') && (row ? isNoteDoc(row.doc_kind) || row.doc_kind === 'Proforma' && !!appr : !invoiceId), note: docType !== 'sales' || isNoteDoc(row?.doc_kind), kinetic: coKind === 'kinetic',
    ffId: onFf, bookingId: onBk, freight: docType === 'sales' && !isNoteDoc(row?.doc_kind) && billType === 'freight', lines, setLines, zeroGst: isSezTreatment(party?.gstTreatment),
  })
  // 26 Dec (SQL 3602): a Local invoice is filled from the local charges, and each local line is checked against them and against last time
  // January change 11 (SQL 4096): the earlier local invoices of a customer whose next one starts from them
  const pastLocals = usePastLocals(typed && !locked && canEdit && docType === 'sales' && !isNoteDoc(row?.doc_kind) && isLocalBill(billType), ff?.id ?? row?.ff_shipment_id ?? null, party?.id ?? null, row?.id ?? null)
  const lc = useLocalOnInvoice({
    fromPast: !!pastLocals,
    on: typed && !locked && canEdit && !isNoteDoc(row?.doc_kind), ffId: ff?.id ?? row?.ff_shipment_id ?? null, bookingId: booking?.id ?? row?.booking_id ?? null, partyId: party?.id ?? null, date, currency, invoiceId: row?.id ?? invoiceId ?? null,
    lines, setLines, local: isLocalBill(billType), withFreight: klNvocc && !!onBk && docType === 'sales' && billType === 'freight', want: !!withLocals && !row && !invoiceId, auto: !withLocals && !row && !invoiceId && (!prefillLines?.length || !!tookOut) && (pickBooking ? billPick === 'local' : billType === 'local' && (billPick === 'local' || hasLocal === false)), percentDiscount: pctDisc, zeroGst: isSezTreatment(party?.gstTreatment),
  })

  // SQL 4064: the charge of a freight certificate made for the booking
  const cc = useCertOnInvoice({
    on: typed && !locked && canEdit && (coKind === 'rks' || coKind === 'kinetic') && (row ? row.doc_kind === 'Proforma' : !invoiceId), ffId: onFf, bookingId: onBk, partyId: party?.id ?? null, invoiceId: row?.id ?? null,
    local: isLocalBill(billType), first: billType === 'local', lines, setLines, zeroGst: isSezTreatment(party?.gstTreatment), percentDiscount: pctDisc,
  })

  // SQL 4074: the USD 250 of a corrected House BL
  const blFee = useBlFeeOnInvoice({ on: typed && !locked && canEdit && klNvocc && (row ? row.doc_kind === 'Proforma' : !invoiceId), bookingId: onBk, invoiceId: row?.id ?? null, lines, setLines, zeroGst: isSezTreatment(party?.gstTreatment), percentDiscount: pctDisc })

  // Package 063: what looks wrong is said beside the field while it is typed, by the rules of the approvers' list. No pop-up (Siddharth, 28 Dec) and nothing is stopped.
  const tells = !locked && canEdit && coKind !== 'fedrex'
  const bank = useBankRate(date, tells && lines.some((l) => l.currency === 'USD'))
  const boxes = useBookingBoxes(ff?.id ?? row?.ff_shipment_id ?? null, booking?.id ?? row?.booking_id ?? null, coKind !== 'fedrex' && docType === 'sales' && !locked)
  const original = agn ? { date: agn.invoice_date, no: agn.erp_ref ?? agn.invoice_no ?? '' } : null // the invoice a note is against
  const dateSays = coKind !== 'fedrex' && !row?.locked_at ? dateHint(date, todayIndia(), original) : ''
  const boxSays = tells && docType === 'sales' ? boxesHint(lines, boxes) : ''
  const qtySays = boxSays
  const exSays = (l: EditorLine) => (tells && l.currency === 'USD' ? rateHint(l.exRate, bank, date > todayIndia() ? todayIndia() : date) : null)
  const gstSays = (l: EditorLine) => (tells && ctx?.ok ? gstHint(l, taxType, sezParty) : '')
  const noRate = (l: EditorLine) => tells && zeroRate(l)
  const qtyNote = (l: EditorLine) => (qtySays && isMainFreight(l.name) ? <FieldNote right testId="qty-hint">{qtySays}</FieldNote> : null)
  const rateNote = (l: EditorLine) => (noRate(l) ? <FieldNote right testId="no-rate">No rate</FieldNote> : null)
  const gstNote = (l: EditorLine) => { const t = gstSays(l); return t ? <FieldNote right testId="gst-hint">{t}</FieldNote> : null }
  const needs = !tells || (!!invoiceId && !row) ? [] : stillNeeded({ party: !!party, lines: lines.length, tax: !!(ctx && ctx.ok), exMissing: lines.some((l) => l.currency !== (lineFx ? 'INR' : currency) && !(l.exRate > 0)), usdLine: lineFx && currency === 'USD' && !lines.some((l) => l.currency === 'USD'), reason: isNote && !(noteReason || row?.note_reason) })
  const needsSay = needs.length ? `Still needed: ${needs.join(', ')}` : undefined
  // A12 (approved 30 Dec): nothing of 0 goes to the approvers or takes a number; the draft can still be kept
  const zeroSay = coKind !== 'fedrex' && lines.length > 0 && !(totals.grand > 0) ? 'The total is 0. Type a rate, or check the discount' : undefined

  // after the lines a Local invoice filled by itself are gone again (useLocalOnInvoice)
  useEffect(() => {
    if (billType !== 'freight' || !tookOut) return
    setTookOut(null); setLines((ls) => freightBack(ls, tookOut))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billType])

  const payload = () => ({
    ...(typed ? { bill_type: billType } : {}),
    id: row?.id ?? invoiceId ?? undefined, doc_type: docType, booking_id: booking?.id ?? row?.booking_id ?? null, ff_shipment_id: pickBooking ? ff?.id ?? null : ff?.id ?? row?.ff_shipment_id ?? null,
    party_id: party?.id, invoice_date: date, ...(isRks && creditDays != null ? { due_date: addDays(date, creditDays) } : {}), currency, exchange_rate: lineFx ? rksRate : (lines.find((l) => l.currency !== currency)?.exRate ?? 1),
    against_invoice_id: against?.id ?? row?.against_invoice_id ?? null, notes, rate_source_note: rateSource, expected_saved_at: row?.saved_at ?? undefined,
    lines: lines.map((l) => ({ item_id: l.itemId, particulars: l.name, sac_code: l.sac, narration: l.narration, qty: l.qty, uom: l.uom, rate: l.rate, currency: l.currency, ex_rate: lineFx && l.currency === 'INR' ? 1 : l.exRate, discount: l.discount, ...(pctDisc ? { discount_pct: l.discountPct ?? 0 } : {}), gst_rate: l.gstRate, rate_source: l.source, rate_valid_to: l.validTo })),
  })

  // PDF: what the PDF shows is the SAVED invoice, so unsaved edits ask to save first
  const sigNow = JSON.stringify([lines, currency, date, notes, ...(typed ? [billType] : []), ...(pickBooking ? [ff?.id ?? null] : [])])
  const [savedSig, setSavedSig] = useState('')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setSavedSig(sigNow) }, [row?.id, row?.saved_at])
  const dirty = !!row && !locked && savedSig !== '' && sigNow !== savedSig
  const cnAsk = isCredit && !isAdminUser && coKind !== 'fedrex' && !(cnState?.status === 'Approved' && !dirty)

  // 28 Dec: leaving with typing that is not saved asks first. What the screen fills by itself (the customer, local charges, freight at the sell rate) is no typing:
  // the starting point follows it until the person touches something here.
  const typedNow = JSON.stringify([lines.map(({ key: _k, ...l }) => l), currency, date, notes, billPick, party?.id ?? null, noteReason, noteNote, ...(pickBooking ? [ff?.id ?? null] : [])])
  const touched = useRef(false), startedAs = useRef(typedNow)
  if (!touched.current) startedAs.current = typedNow
  const touch = () => { if (row || !invoiceId) touched.current = true }
  const leaving = useLeaveAsk(() => !locked && canEdit && ((touched.current && typedNow !== startedAs.current) || !!purchasePending.current))
  const back = () => leaving.ask(onClose)

  const editsLost = useRef(false)
  // kr/073: this form's key. A save repeated after a dropped line goes on the invoice the first one made, and the person's own save is never taken for somebody else's (SQL 4039)
  const [formKey] = useState(newFormKey)
  const save = async (): Promise<string | null> => {
    editsLost.current = false
    setBusy(true); setMsg(null)
    const p = payload()
    const { data, error, lost: noAnswer, safe } = await saveOnce<string>(() => supabase.rpc('save_invoice_once', { p, p_key: formKey }), () => supabase.rpc('save_invoice', { p }))
    setBusy(false)
    if (error) { setMsg({ ok: false, text: noAnswer ? (safe ? notConfirmed('Save') : LOOK_FIRST) : error.message ?? 'Not saved.' }); return null }
    clearLost()
    const id = data as string
    touched.current = false // saved: what stands here now is the new starting point
    const lcSaid = await lc.saveReason(id)
    const [{ data: inv }, { data: kept }] = await Promise.all([
      supabase.from('invoices').select('*').eq('id', id).maybeSingle(),
      supabase.from('invoice_lines').select('line_no, particulars, gst_rate').eq('invoice_id', id).order('line_no'),
    ])
    if (inv) setRow(inv as InvoiceRow)
    // 17 Dec: the per-invoice item name and GST % are kept by the database only once SQL 1271 has run. Until then it saves the master's
    // name and GST %, so the screen shows what was really saved and says so.
    const sent = payload().lines
    const saved = ((kept as { line_no: number; particulars: string; gst_rate: number | string | null }[] | null) ?? [])
    const zero = taxType === 'ZERO_RATED_LUT'
    const treatOff = !!inv && (inv as InvoiceRow).tax_treatment !== taxType
    const lost = treatOff || saved.length === sent.length && saved.some((k, i) => (sent[i].particulars.trim() && k.particulars !== sent[i].particulars.trim()) || (!zero && Number(k.gst_rate) !== Number(sent[i].gst_rate)))
    if (lost) {
      setLines((ls) => ls.map((l, i) => (saved[i] ? { ...l, name: saved[i].particulars, gstRate: zero ? l.gstRate : Number(saved[i].gst_rate) } : l)))
      editsLost.current = true
      setMsg({ ok: false, text: treatOff
        ? `Saved, but the database worked out the tax as ${(inv as InvoiceRow).tax_treatment} instead of following this customer's GST treatment. A database update for this is still to be run: ask Ameya.`
        : 'Saved, but the changed item name or GST % was not kept: the database still uses the Invoice Items master. A database update for this is still to be run: ask Ameya. The lines now show what was saved.' })
      return id
    }
    if (lcSaid) { setMsg({ ok: false, text: `Saved, but not the reason for the rate: ${lcSaid}` }); return id }
    setMsg({ ok: true, text: `Saved ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` })
    return id
  }

  const sendIt = async (anyway = false) => {
    setSending(false); setFaults(null)
    if (!apprKind) return
    if (lc.reasonMissing) { document.querySelector<HTMLElement>('[data-testid="lc-reason"]')?.focus(); return setMsg({ ok: false, text: 'Write in a few words why a rate is under the agreed one (Local charges box above the lines), or press Use agreed rate. Then send it.' }) }
    const id = await save()
    if (!id) return
    if (isNote) {
      const r = await supabase.rpc('set_note_reason', { p_id: id, p_reason: noteReason || row?.note_reason || '', p_note: noteNote || row?.note_reason_note || null })
      if (r.error) return setMsg({ ok: false, text: r.error.message })
    }
    setBusy(true)
    // a purchase invoice chosen but not uploaded yet goes with it, so the approvers can compare
    if (purchasePending.current && !(await purchasePending.current(id))) { setBusy(false); return setMsg({ ok: false, text: 'Not sent: the purchase invoice could not be uploaded. Try again, or cancel the file and send without it.' }) }
    // Siddharth, 28 Dec: no pop-up of what differs from the booking before sending at RKS and Kinetic; the approvers see it on the approval
    const found = anyway || coKind !== 'fedrex' ? null : await checkInvoice(id)
    if (found?.faults.length) { setBusy(false); setFaults(found); return }
    const e = await sendForApproval(id, apprKind, sendNote.trim())
    setBusy(false)
    await reloadAppr()
    if (e) return setMsg({ ok: false, text: e })
    setSendNote('')
    setMsg({ ok: true, text: `Sent. It needs all ${setup?.people.length ?? 3} approvals.` })
  }

  const createTax = async () => {
    setConfirming(false)
    const id = sentLock && row ? row.id : await save() // approved and locked: what was approved is what becomes the tax invoice
    if (!id) return // 17 Dec: a tax invoice is created even when the database did not keep a changed name or GST % (before SQL 1271); it uses what was saved
    if (isNote) {
      const r = await supabase.rpc('set_note_reason', { p_id: id, p_reason: noteReason || row?.note_reason || '', p_note: noteNote || row?.note_reason_note || null })
      if (r.error) return setMsg({ ok: false, text: r.error.message })
      const approved = !!row?.note_approved_at
      const needs = docType === 'credit_note' || !isAdminUser
      if (cnAsk) {
        const q = await supabase.rpc('request_note_approval', { p_id: id, p_reason: [noteReason || row?.note_reason, noteNote || row?.note_reason_note].filter(Boolean).join(': ') })
        void loadCnState(id)
        return setMsg(q.error ? { ok: false, text: q.error.message } : { ok: true, text: 'Saved and sent to an Admin. Create the credit note once it is approved.' })
      }
      if (needs && !approved && !isAdminUser && !notesFree) { // Ameya 14 Dec: on RKS a note needs no approval (server: 0839)
        const q = await supabase.rpc('request_note_approval', { p_id: id })
        return setMsg(q.error ? { ok: false, text: q.error.message } : { ok: true, text: 'Saved and sent to an Admin for approval. Issue it once it is approved.' })
      }
    }
    setBusy(true)
    const { error } = await supabase.rpc('create_tax_invoice', { p_id: id })
    setBusy(false)
    if (error) return setMsg({ ok: false, text: error.message })
    const { data: inv } = await supabase.from('invoices').select('*').eq('id', id).maybeSingle()
    if (inv) setRow(inv as InvoiceRow)
    void reloadAppr() // the strip offered Take back on a tax invoice until the page was opened again
    if (!rksCo && featureOn('issued_copy')) void buildInvoicePdf(id).catch(() => undefined) // SQL 3670: kept now, not when somebody first opens it
    setMsg(editsLost.current
      ? { ok: true, text: 'Tax Invoice created with the names and GST % the database saved (the Invoice Items master), not the changed ones. A database update for per-line changes is still to be run: ask Ameya. Its figures are now locked.' }
      : { ok: true, text: `${(inv as InvoiceRow | null)?.doc_kind ?? (docType === 'credit_note' ? 'Credit Note' : docType === 'debit_note' ? 'Debit Note' : 'Tax Invoice')} created. Its figures are now locked.` })
  }

  const remove = async () => {
    if (!row?.id) return
    setBusy(true)
    const { error } = await supabase.rpc('delete_invoice', { p_id: row.id, p_reason: delReason })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    const delId = row.id; const delLabel = row.erp_ref ?? 'Draft'
    // Undo only for somebody who may bring an invoice back
    if (!adminDelete && !access.can('acc.invoice.restore.use')) toastOk(`${delLabel} deleted. An Admin can bring it back for 30 days.`)
    else useUndo.getState().offer(`${delLabel} deleted.`, async () => { const r = await supabase.rpc('restore_invoice', { p_id: delId }); return r.error ? r.error.message : null })
    setDeleting(false)
    onClose()
  }

  const askDiscount = async () => {
    if (!row?.id) return
    const { error } = await supabase.rpc('request_invoice_discount', { p_id: row.id, p_reason: reason })
    // 15 Dec: on RKS nothing in invoicing waits for an approval (server: Part D SQL 1161), so the reason is simply recorded
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: rksCo ? 'Discount reason saved. Press Create again.' : 'Discount sent to an Admin or Approver in Approvals.' })
  }

  /** a new line from the items list: at the end, or under the line `after` */
  const addItem = async (i: InvoiceItem, after?: string) => {
    touched.current = true
    // an SEZ customer's line starts at 0% (zero-rated under LUT); the IGST % box can still be typed
    const base0 = lineFromItem(i, currency)
    const base = isSezTreatment(party?.gstTreatment) ? { ...base0, gstRate: 0 } : base0
    const hit = await findRateCard({ name: i.name, code: i.item_code }, lane ?? {}, date)
    setLines((ls) => {
      let nl: EditorLine = hit ? { ...base, rate: hit.rate, currency: hit.currency, source: 'rate_card', validTo: hit.validTo } : base
      // the first line of a foreign-currency invoice starts in the invoice currency (the item's own default may be INR); its rate is typed
      if (lineFx && ls.length === 0 && !hit && currency !== 'INR' && nl.currency !== currency) nl = { ...nl, currency, rate: 0 }
      if (docType === 'sales' && coKind !== 'fedrex') nl = { ...nl, qty: startQty(nl, ls, boxes) }
      toQty.current = nl.key
      const put = lineFx ? { ...nl, exRate: rksEx(nl.currency, ls) } : nl, at = after ? ls.findIndex((x) => x.key === after) : -1
        return at < 0 ? [...ls, put] : [...ls.slice(0, at + 1), put, ...ls.slice(at + 1)]
    })
  }

  const fieldBox = 'rounded-input border border-line bg-surface-2/70 px-3 py-2 text-sm text-heading'
  const label = 'mb-1 block text-[10px] font-semibold uppercase tracking-wide text-muted'
  const input = 'w-full rounded-input border border-line bg-surface px-2 py-1 text-right font-mono tabular-nums text-[13px] text-heading focus:border-primary focus:outline-none disabled:bg-transparent'
  // calculated cells: a clearly darker grey than the white cells you can type in; they are plain text, so they cannot be focused or typed in
  const calc = 'bg-hov tabular-nums text-ink'
  // 28 Dec: Total and the last buttons stay in sight at the right when the table is wider than its card
  const stay = 'sticky z-[1] shadow-[inset_1px_0_0_var(--border)]'
  const stayTotal = 'sticky z-[1] shadow-[inset_1px_0_0_var(--border),-10px_0_10px_-7px_rgba(15,23,42,0.28)]' // the soft edge says that a figure goes on under it: 364 may be 364.50
  const flat = (c: string) => `linear-gradient(${c}, ${c})` // an image, because the row's hover colour wins over any background colour
  const solid = { backgroundImage: flat('var(--surface)') }, solidCalc = { backgroundImage: `${flat('var(--hov, var(--surface-2))')}, ${flat('var(--surface)')}` } // nothing shines through from the columns under them
  // the green button says what it makes: a Tax Invoice, a Credit Note or a Debit Note
  const createLabel = docType === 'credit_note' ? (cnAsk ? cnState?.status === 'Pending' ? 'Waiting for an Admin' : 'Send to an Admin' : 'Create Credit Note') : docType === 'debit_note' ? 'Create Debit Note' : 'Create Tax Invoice'
  const isIgst = taxType === 'IGST'
  const isSplit = taxType === 'CGST_SGST'
  // 17 Dec (Siddharth): IGST %, CGST % and SGST % can be changed on each line for this invoice only; the item's master GST % is only the
  // starting value. The line keeps one GST rate: IGST % is that rate, CGST % and SGST % are half of it each and always move together.
  const gstCell = (l: EditorLine, div: 1 | 2, which?: 'CGST' | 'SGST') => {
    const shown = Math.round((l.gstRate / div) * 100) / 100
    if (locked) return <span className="whitespace-nowrap font-mono tabular-nums text-[13px] text-ink">{money(shown)}</span>
    // siddharth, 30 Dec: GST is 18% or 5% in total, never more than 18%; what a line may carry instead is chosen, never typed (SQL 4054)
    if (coKind !== 'fedrex') {
      const may = gstChoices(l.name, sezParty, isNote ? (noteSrc?.lines ?? []).map((x) => x.gstRate) : [])
      const wrong = !may.includes(l.gstRate)
      if (may.length === 1 && !wrong || which === 'SGST') return <span className="whitespace-nowrap font-mono tabular-nums text-[13px] text-ink">{money(shown)}</span>
      return <select aria-label={`${which ?? 'IGST'} % on this invoice`} value={l.gstRate} onChange={(e) => patch(l.key, { gstRate: Number(e.target.value) })} className={`rounded-input border border-line bg-surface px-1.5 py-1 text-[13px] tabular-nums text-heading ${wrong ? NOTED : ''}`}>
        {(wrong ? [l.gstRate, ...may] : may).map((r) => <option key={r} value={r}>{money(r / div)}</option>)}</select>
    }
    return <input aria-label={`${which ?? 'IGST'} % on this invoice`} title={div === 2 ? 'Changes the rate on this invoice only. CGST and SGST stay equal, so the other one changes too.' : 'Changes the rate on this invoice only. The Invoice Items master is not changed.'} type="number" min={0} max={div === 2 ? 50 : 100} step="any" value={shown || ''} placeholder="0" onChange={(e) => patch(l.key, { gstRate: Math.min(100, Math.max(0, Math.round(num(e.target.value) * div * 100) / 100)) })} className={input} style={fitWidth(shown, 5)} />
  }
  const title = row ? (row.doc_kind === 'Proforma' ? 'Sales invoice' : row.doc_kind) : TITLE[docType]
  // kr/066: an open proforma says where its approval stands, not DRAFT beside "Approved"
  const pfWord = row?.doc_kind === 'Proforma' && !closed && coKind !== 'fedrex' && appr && !dirty ? (appr.request?.status === 'Approved' ? 'APPROVED' : appr.request?.status === 'Waiting' ? 'PENDING APPROVAL' : appr.request?.status === 'Rejected' ? 'REJECTED' : appr.hold ? 'NOT SENT FOR APPROVAL' : '') : ''
  const chip = pfWord ? [`PROFORMA, ${pfWord}`, pfWord === 'APPROVED' ? 'bg-oks text-ok' : 'bg-was text-wa'] : !row || !closed ? ['DRAFT', 'bg-was text-wa'] : [row.doc_kind.toUpperCase(), 'bg-oks text-ok']

  // 1520: a created Tax Invoice on a booking that waits for the customer's TDS letter is not shown (no lines, no PDF) until it is in
  if (tdsHeld && row) {
    return (
      <div className="space-y-4 rounded-card border border-line bg-surface p-5 shadow-card" data-testid="tax-invoice-held">
        <div>
          <button onClick={onClose} className="text-[11px] font-semibold uppercase tracking-wide text-muted hover:text-heading">← Invoicing</button>
          <h2 className="mt-1 flex items-center gap-3 text-xl font-bold text-heading">Tax Invoice {row.erp_ref ?? row.invoice_no ?? ''}<span className="rounded-badge bg-was px-2.5 py-0.5 text-[10px] font-bold text-wa">WAITING FOR TDS LETTER</span></h2>
          <p className="mt-1 text-sm text-body">{row.party_name ?? 'The customer'} cut TDS on this booking, so this Tax Invoice cannot be viewed or downloaded until their TDS letter is uploaded.</p>
        </div>
        <TdsLetterStrip ff={ff ?? (row.ff_shipment_id ? { id: row.ff_shipment_id } : null)} booking={booking ?? (row?.booking_id ? { id: row.booking_id } : null)} state={tds} onChanged={() => void reloadTds()} />
      </div>
    )
  }

  return (
    <div ref={leaving.box} onInputCapture={touch} onClickCapture={touch} onPasteCapture={touch} className="space-y-4 rounded-card border border-line bg-surface p-5 shadow-card">
      <LeaveAskBox open={!!leaving.asking} onStay={leaving.stay} onLeave={leaving.leave} isNew={!row}
        save={party && lines.length > 0 && !busy && !kycBlocksSave && !purchasePending.current ? async () => !!(await save()) && !editsLost.current : undefined} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button type="button" onClick={back} className="text-[11px] font-semibold uppercase tracking-wide text-muted hover:text-heading">← Invoicing</button>
          <h2 className="mt-1 flex items-center gap-3 text-xl font-bold text-heading">
            {row ? `${title} ${isRks && row.doc_kind === 'Tax Invoice' ? (row.erp_ref ?? row.invoice_no ?? '') : row.erp_ref ?? ''}` : isRks && docType === 'sales' ? 'New proforma' : `New ${TITLE[docType]}`}
            <span className={`rounded-badge px-2.5 py-0.5 text-[10px] font-bold ${chip[1]}`}>{chip[0]}</span>
            {paidStamp && <PaidStamp className="-my-2 ml-1" />}
          </h2>
          {isRks && (ff?.id ?? row?.ff_shipment_id) && <InvoiceBookingLine ffId={(ff?.id ?? row?.ff_shipment_id) as string} />}
          {agn && <p className="text-xs text-muted">Against invoice {agn.erp_ref ?? agn.invoice_no}{agn.zoho_invoice_number ? ` · Zoho ${agn.zoho_invoice_number}` : ''}</p>}
          {row && row.zoho_invoice_number && row.doc_kind !== 'Proforma' && <p className="text-xs text-muted">Zoho reference {row.zoho_invoice_number}</p>}
          {isNote && !locked && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select aria-label="Reason" value={noteReason || row?.note_reason || ''} onChange={(e) => setNoteReason(e.target.value)} className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading">
                <option value="">Choose a reason (required)</option>
                {NOTE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <input aria-label="Reason note" value={noteNote || row?.note_reason_note || ''} onChange={(e) => setNoteNote(e.target.value)} placeholder="Note (printed under the header)" className="min-w-[14rem] flex-1 rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading" />
              {isAdminUser && !notesFree && row?.id && !row.note_approved_at && <Button size="sm" variant="secondary" onClick={async () => { const r = await supabase.rpc('approve_note', { p_id: row.id }); if (r.error) setMsg({ ok: false, text: r.error.message }); else { const { data: inv } = await supabase.from('invoices').select('*').eq('id', row.id).maybeSingle(); if (inv) setRow(inv as InvoiceRow); setMsg({ ok: true, text: 'Approved.' }) } }}>Approve</Button>}
              {isCredit && !isAdminUser && cnState?.status && <span data-testid="credit-note-state" className={`rounded-badge px-2 py-0.5 text-[11px] font-semibold ${cnState.status === 'Approved' && !dirty ? 'bg-oks text-ok' : 'bg-was text-wa'}`}>{cnState.status === 'Pending' ? 'Waiting for an Admin' : cnState.status === 'Approved' && !dirty ? `Approved by ${cnState.by ?? 'an Admin'}` : cnState.status === 'Rejected' ? `Rejected: ${cnState.why ?? ''}` : 'Changed after the approval. Send it again'}</span>}
              {row?.note_approved_at && !notesFree && <span className="rounded-badge bg-oks px-2 py-0.5 text-[11px] font-semibold text-ok">Approved</span>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Access plan (Siddharth, 22 Dec): "only after approval from an admin can he go forward with the proforma download". At RKS a
              proforma held for approval (appr.hold) has no clean PDF for staff until the third approval; Admins (the approvers) still open it.
              Siddharth, 28 Dec: they read it before sending, with NOT APPROVED on it. */}
          {row && !(appr?.hold && !isAdminUser) && <InvoicePdfButton invoiceId={row.id} unsaved={dirty} />}
          {row && appr?.hold && !isAdminUser && <DraftPdfButton invoiceId={row.id} before={dirty ? async () => !!(await save()) : undefined} />}
          {row && <MakeReceiptButton invoiceId={row.id} docKind={row.doc_kind} status={row.status} />}
          {row && !locked && canDelete && !apprWaiting && <button className="px-2 text-[13px] font-semibold text-red-600 hover:underline" onClick={() => setDeleting(true)}>Delete</button>}
          {row && !!row.locked_at && isRks && isAdminUser && row.type === 'AR' && <button data-testid="admin-delete-invoice" className="px-2 text-[13px] font-semibold text-red-600 hover:underline" onClick={() => setAdminDeleting(true)}>Delete</button>}
          {!locked && <Button variant="secondary" size="sm" disabled={busy || !party || lines.length === 0 || !canEdit || kycBlocksSave} title={kycBlocksSave ? kycTitle : needsSay} className="disabled:opacity-50" onClick={() => void save()}>Save draft</Button>}
          {!closed && canCreate && (payFirst ? rksBlocked && !onlyLate && (rksPayOpen || unpaid || !!row?.ff_shipment_id) : unpaid) && row?.id && access.can('acc.receipts.use') && <Button size="sm" variant="secondary" className={payFirst ? PAID_GREEN : undefined} data-testid="mark-proforma-paid" onClick={() => setPaying(true)}>{payFirst ? payWord : 'Mark paid'}</Button>}
          {!closed && canCreate && apprKind && !apprWaiting && <Button size="sm" data-testid="send-for-approval" disabled={busy || !!zeroSay || kycBlocked || !party || lines.length === 0 || exPrompt || !(ctx && ctx.ok) || (isNote && !(noteReason || row?.note_reason))}
            why={kycBlocked ? kycTitle : isNote && !(noteReason || row?.note_reason) ? 'Choose a reason first' : needsSay ?? zeroSay} className="disabled:opacity-50" onClick={() => setSending(true)}>{`Send ${apprKind} for approval`}</Button>}
          {!closed && canCreate && !apprWaiting && (!apprKind || (apprKind === 'Proforma' && !!row)) && <span data-testid="create-tax-invoice-why" title={appr?.hold ? 'Send the proforma for approval first. The tax invoice then needs no approval.' : !payFirst && dmBlock && dm ? missingText(dm.missing) : payFirst && (rksBlocked || kycBlocked) ? ([rksBlocked ? (rksPending || 'Checking what is pending…') : '', kycBlocked ? kycTitle : ''].filter(Boolean).join(' · ')) : tdsBlocked ? 'Waiting for TDS letter: the customer cut TDS on this booking. Upload their TDS letter, then create the Tax Invoice.' : unpaid && !payFirst ? 'Mark the draft paid first (UTR and payment advice). A Tax Invoice is made only once it is paid in full.' : kycTitle}><Button size="sm" data-testid="create-tax-invoice" why={zeroSay} disabled={busy || !!zeroSay || cnAsk && cnState?.status === 'Pending' || !!appr?.hold || tdsBlocked || payBlocked || kycBlocked || (!payFirst && dmBlock) || !party || lines.length === 0 || exPrompt || !(ctx && ctx.ok) || (isNote && !(noteReason || row?.note_reason))} className="disabled:opacity-50" onClick={() => (cnAsk ? void createTax() : setConfirming(true))}>{createLabel}</Button></span>}
          {row && (isRksEd || klNvocc) && access.can('acc.zoho.use') && <ZohoPaymentSuggestions invoiceId={row.id} onChanged={async () => { const { data } = await supabase.from('invoices').select('*').eq('id', row.id).maybeSingle(); if (data) setRow(data as InvoiceRow) }} />}
          {row && (closed || !!row.zoho_invoice_id || role === 'admin') && <ZohoControls invoice={row} isAdmin={role === 'admin'} canPush={isRksEd ? access.can('acc.zoho.use') : canCreate} onChanged={async () => { const { data } = await supabase.from('invoices').select('*').eq('id', row.id).maybeSingle(); if (data) setRow(data as InvoiceRow) }} />}
        </div>
        {needsSay && <p role="status" data-testid="invoice-still-needed" className="-mt-1 basis-full text-right text-[13px] text-body max-md:text-left">{needsSay}.</p>}
      </div>

      {/* A refusal (save, create, approve) also shows here at the top, next to the buttons: at the bottom it was off screen and looked like nothing happened. */}
      {msg && !msg.ok && <p role="alert" data-testid="invoice-error" className="rounded-btn border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-surface-2">{msg.text}</p>}
      <ApprovalStrip state={appr} final={!!row?.locked_at} onChanged={() => void reloadAppr()} />
      {row?.locked_at && row.doc_kind === 'Credit Note' && coKind !== 'fedrex' && <CreditNoteDoLine noteId={row.id} />}
      {dirty && appr?.request && (apprWaiting || appr.request.status === 'Approved') && <p role="status" className="rounded-btn border border-line px-3 py-2 text-[13px] font-medium text-warning">{apprWaiting ? 'This is waiting for approval. ' : 'This is approved. '}If you save a change, it has to be sent for approval again.</p>}
      {gstGap && !closed && <p role="status" data-testid="gstin-gap" className="rounded-btn border border-accent-coral/50 bg-accent-coral/10 px-3 py-2 text-sm font-medium text-accent-coral">{gstGap}{party?.id && <a href={`/customers/${party.id}`} target="_blank" rel="noreferrer" className="ml-2 underline">Open the party</a>}{party?.id && /Confirm no GSTIN/.test(gstGap) && canFillBillTo && <ConfirmNoGstin partyId={party.id} onDone={() => { setGstGap(null); void loadParty(party.id) }} />}</p>}
      {/* 1500 (change 1): the bill-to party's KYC status and what is missing, on proformas, tax invoices and notes */}
      {party?.id && <KycNote partyId={party.id} />}
      {kycBlocked && kycParty && party?.id && (kycBlocksSave || !dmApplies || (!!dmBk && !dm)) && <KycBlockedLine partyId={party.id} partyName={party.name} status={kycParty.status} missing={kycParty.missing} what={kycBlocksSave ? 'A proforma and a tax invoice for this bill-to are' : 'The tax invoice is'} />}
      {/* 1530 (change 10): what is still missing before the Tax Invoice (papers, KYC when it holds, TDS letter) */}
      {/* on RKS the Paid-first strip below lists the papers from the same check, so the note shows only where that strip does not */}
      {dmApplies && !payFirst && <DocsMissingNote state={dm} ffId={dmFf} partyId={party?.id ?? null} docsTo={dmBk ? docsTabHref(dmTarget) : null} />}
      {billToDiffers && <p role="status" data-testid="bill-to-warning" className="rounded-btn border border-border bg-chip-customs-bg px-3 py-2 text-sm font-medium text-warning">This booking's customer is {bookingCustomerName || 'another party'}, but this invoice is billed to {party?.name}. Check this is right before you save.{!locked && <button type="button" className="ml-2 underline" onClick={billBooking}>Bill {bookingCustomerName || "the booking's customer"} instead</button>}</p>}
      {heldBy && <p className="rounded-btn border border-[#FDE68A] bg-was px-3 py-2 text-sm font-medium text-[#92400E]">Being edited by {heldBy}. You can read it; you cannot change it until they close it.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className={label}>{isRks ? 'Bill to (Customers)' : 'Bill to (Parties master)'}</span>
          {locked || agn ? <div className={fieldBox}>{party?.name ?? row?.party_name ?? '—'}</div> : (
            <>
              <PartySearchField value={party?.name ?? booked?.name ?? ''} roles={['Importer', 'Exporter']} commercialRole={docType === 'debit_note' ? undefined : 'Customer'} placeholder="Search customer..." onSelect={(p) => { fromBooking.current = null; setAddingParty(null); setBooked(null); void loadParty(p.id) }} onClear={() => { setParty(null); setBooked(null) }} onAddNew={canAddBillTo ? (t) => setAddingParty(t) : undefined} />
              {booked && !party && addingParty === null && <BillToBooked name={booked.name} many={booked.many} canAdd={canAddBillTo} onAdded={(id) => { setBooked(null); void loadParty(id) }} />}
              {!booked && !party && addingParty === null && noBookingParty && <p className="mt-1 text-[12px] text-muted" data-testid="bill-to-no-party">No booking party is filled in on this booking. Choose who to bill, or set the booking party on the booking and it comes here by itself.</p>}
              {addingParty !== null && <BillToAddForm initialName={addingParty} onCancel={() => setAddingParty(null)} onAdded={(id) => { setAddingParty(null); void loadParty(id) }} />}
            </>
          )}
        </div>
        <div><span className={label}>GSTIN</span><div className={fieldBox}>{party?.gstin ?? row?.party_gstin ?? '—'}</div></div>
        <div><span className={label}>Place of supply</span><div className={fieldBox}>{ctx?.ok ? `${ctx.placeOfSupply}${ctx.stateCode ? ` (${ctx.stateCode})` : ''}` : '—'}</div></div>
        <div>
          <span className={label}>Tax type (automatic)</span>
          <div className={fieldBox}>{ctx?.ok ? <span className="rounded-badge bg-ins px-2 py-0.5 text-[11px] font-semibold text-in">{(isRks || klNvocc) && currency === 'USD' ? 'No GST · USD invoice (export under LUT)' : ctx.chip}</span> : '—'}</div>
        </div>
        <div><span className={label}>Invoice date</span>{locked ? <div className={fieldBox}>{fmtDate(date)}</div> : <DateBox aria-label="Invoice date" value={date} onChange={(e) => setDate(e.target.value)} className={`${fieldBox} w-full bg-surface`} />}{dateSays && <FieldNote testId="date-hint">{dateSays}</FieldNote>}</div>
        <div>
          <span className={label}>{isRks ? 'Invoice currency' : 'Currency'}{isRks && <span title="The currency the invoice total is stated in. Every line still has its own currency and its own exchange rate (INR per unit)." className="ml-1.5 cursor-help text-muted">(?)</span>}</span>
          {locked || !!agn ? <div className={fieldBox}>{currency}</div> : (
            <select aria-label={isRks ? 'Invoice currency' : 'Currency'} value={currency} onChange={(e) => {
              const nc = e.target.value
              if (lineFx) { setCurrency(nc); return } // the lines keep their own currency and rate
              setCurrency(nc); setLines((ls) => ls.map((l) => (l.currency === nc ? { ...l, exRate: 1 } : l.exRate === 1 ? { ...l, exRate: 0 } : l)))
            }} className={`${fieldBox} w-full bg-surface`}>{currencies.map((c) => <option key={c}>{c}</option>)}</select>
          )}
        </div>
        {isRks && <div><span className={label}>Due date</span><div className={fieldBox} title={seesTerms && creditDays != null ? `${creditDays} credit days from the customer's terms` : undefined}>{dueDate ? fmtDate(dueDate) : '—'}{seesTerms && <span className="ml-1.5 text-[11px] text-muted">{creditDays != null ? `(${creditDays} credit days)` : '(no credit days on the customer)'}</span>}</div></div>}
        <div><span className={label}>Booking{pickBooking && !locked ? ' (optional)' : ''}</span>{pickBooking && !locked ? <BookingPick value={ff ?? null} nvocc={coKind === 'kinetic' && !invoiceId && !row} className={`${fieldBox} bg-surface`} onChange={(b) => {
          if (b?.nvocc) { leaving.ask(() => nav(newInvoiceOn(`/nvocc/${encodeURIComponent(b.ref)}`))); return } // its invoice is made on the booking, with its own rules
          const came = !!party && party.id === fromBooking.current
          if (!b) {
            if (came) setParty(null)
            fromBooking.current = null; setTookOut(null) // nor may Freight bring back what Local took out of the booking that is gone
            const go = row ? [] : startLeft(lines, started.current) // its ocean freight at its sell rate too, unless somebody changed it
            if (go.length) setLines((ls) => ls.filter((l) => !go.includes(l.key)))
          } else if (b.partyId && (!party || came)) { fromBooking.current = b.partyId; void loadParty(b.partyId) } // a customer picked by hand stays
          void pickBooking(b).then((start) => { if (start?.length) { started.current = start; setLines((ls) => (ls.length ? ls : start)) } })
        }} /> : <div className={fieldBox}>{booking?.ref ?? ff?.ref ?? (pickBooking ? 'No booking' : '—')}</div>}</div>
        {typed && <div><span className={label}>Invoice type</span>{locked ? <div className={fieldBox}>{BILL_NAME[billType]}</div>
          : <select aria-label="Invoice type" value={billType} onChange={(e) => pickBill(e.target.value as BillType)} data-testid="invoice-bill-type" title={nvTypes ? 'Files the invoice on that Lifecycle step. One freight invoice for each customer; local ones can be many. The DO waits for the freight and the local invoice, not for an additional local one.' : 'Files the invoice on that Lifecycle step. One freight invoice per booking; local ones can be many. The DO waits for the freight and the local invoice, not for an additional local one.'} className={`${fieldBox} w-full bg-surface`}><option value="freight">Freight invoice ({nvTypes ? 'one for each customer' : 'one per booking'})</option><option value="local">Local invoice</option><option value="additional_local">Additional local invoice</option>{nvTypes && <><option value="detention">Detention invoice</option><option value="repair">Repair recovery invoice</option></>}</select>}
          {!row && !locked && billType === 'freight' && hasFreight.some((p) => !nvTypes || (!!party && p === party.id)) && <p role="status" data-testid="freight-twice" className="mt-1 text-[12px] font-medium text-warning">{nvTypes ? 'This customer already has a freight invoice on this booking.' : 'This booking already has its freight invoice.'} A second one cannot be saved. Choose Local invoice, or open the first one.</p>}</div>}
        <div><span className={label}>Rate source</span><div className={fieldBox}>{rateSource}</div></div>
      </div>
      {isRks && row?.id && <InvoicePo invoiceId={row.id} number={(row as { customer_po_number?: string | null }).customer_po_number ?? null} docPath={(row as { customer_po_path?: string | null }).customer_po_path ?? null} docName={(row as { customer_po_name?: string | null }).customer_po_name ?? null} onSaved={() => { void supabase.from('invoices').select('*').eq('id', row.id).maybeSingle().then(({ data }) => { if (data) setRow(data as InvoiceRow) }) }} />}
      {ctx && !ctx.ok && !(party && !locked && !against && canFillBillTo && isIndian(party.country)) && <p className="text-xs text-red-600">{ctx.error}</p>}
      {party && !locked && !against && canFillBillTo && isIndian(party.country) && (!(party.gstin ?? '').trim() || !(party.state ?? '').trim()) && (
        <BillToFillTax party={party} needed={!!ctx && !ctx.ok} onSaved={() => void loadParty(party.id)} />
      )}

      {noteWrongParty && <p role="status" data-testid="note-wrong-party" className="rounded-btn border border-border bg-chip-customs-bg px-3 py-2 text-sm font-medium text-warning">This {row?.doc_kind.toLowerCase()} is made out to {row?.party_name ?? 'one customer'}, but invoice {agn?.erp_ref ?? agn?.invoice_no} is billed to {agn?.party_name ?? 'another'}. Check which one is right.</p>}
      {!locked && canEdit && (against || agn) && <NoteFromInvoice src={noteSrc} failed={noteSrcFailed} credit={isCredit} sell={fs.bring} note={noteLines} total={totals.grand} currency={currency} onAdd={(ls) => setLines((old) => [...old, ...ls.map((l) => ({ ...l, key: newKey() }))])} />}
      {lc.strip}{fs.strip}{cc.strip}{blFee}
      {/* Mobile pass (Ameya, 20 Dec: "Rework it"): on a phone each line is a card with the same fields, the same inputs and the same sums as the
          laptop table below (which a phone no longer shows). Nothing about how a line is worked out changes. */}
      <ul className="space-y-3 md:hidden" data-testid="invoice-line-cards">
        {lines.map((l, i) => {
          const c = calcLine(l, currency, taxType, rks)
          const same = lineFx ? l.currency === 'INR' : l.currency === currency
          const fig = (label: string, v: number) => (
            <div className="flex justify-between gap-3 py-0.5"><span className="text-[12px] text-muted">{label}</span><span className="whitespace-nowrap font-mono tabular-nums text-[13px] text-ink">{money(v)}</span></div>
          )
          const field = (label: string, el: ReactNode) => <label className="block min-w-0"><span className="mb-0.5 block text-[12px] text-muted">{label}</span>{el}</label>
          return (
            <li key={l.key} className={`rounded-card border border-line bg-surface p-3 ${newLine(l.key)}`}>
              <div className="flex items-start gap-2">
                <span className="mt-1 text-[12px] text-muted">{i + 1}.</span>
                <div className="min-w-0 flex-1">
                  {locked ? <p className="text-[14px] font-semibold text-heading">{l.name}</p> : <input aria-label="Item name on this invoice" title="Changes the name on this invoice only. The Invoice Items master is not changed." value={l.name} onChange={(e) => patch(l.key, { name: e.target.value })} className="w-full rounded-input border border-line bg-surface px-2 py-1 text-[14px] font-semibold text-heading focus:border-primary focus:outline-none" />}
                  {zohoTag(l)}{renamed(l)}{lc.note(l)}{fs.note(l)}{cc.note(l)}
                </div>
                {!locked && lineMenu(l, i, true)}
                {!locked && !fs.keeps(l) && <button type="button" aria-label={`Remove ${l.name || 'this line'}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="flex h-11 w-11 shrink-0 items-center justify-center text-muted hover:text-accent-coral"><X size={16} /></button>}
              </div>
              <div className="mt-2">{field('Narration', <input disabled={locked} value={l.narration} onChange={(e) => patch(l.key, { narration: e.target.value })} className="w-full rounded-input border border-line bg-surface px-2 py-1 text-[13px] focus:border-primary focus:outline-none disabled:bg-transparent" />)}</div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {field('Qty', <><input data-qty={l.key} disabled={locked || fs.fixedQty(l)} type="number" min={0} step="any" inputMode="decimal" value={l.qty || ''} onChange={(e) => patch(l.key, { qty: num(e.target.value) })} className={input} />{qtyNote(l)}</>)}
                {field('UOM', locked ? <p className="py-1 text-[13px] text-body">{l.uom}</p> : <UomSelect value={l.uom} onChange={(uom) => patch(l.key, { uom })} className="w-full text-[13px]" />)}
                {field('Currency', lineFx && !locked && !fs.held(l)
                  ? <select value={l.currency} onChange={(e) => { const nc = e.target.value; patch(l.key, { currency: nc, exRate: rksEx(nc, lines.filter((x) => x.key !== l.key)) }) }} className="w-full rounded-input border border-line bg-surface px-1.5 py-1 text-[13px] text-heading">{currencies.map((cu) => <option key={cu}>{cu}</option>)}</select>
                  : <p className="py-1 text-[13px] text-body">{l.currency}</p>)}
                {field('Rate', <><input disabled={locked || fs.held(l)} type="number" min={0} step="any" inputMode="decimal" value={l.rate || ''} onChange={(e) => patch(l.key, { rate: num(e.target.value), source: l.source === 'typed' ? 'typed' : l.source })} className={`${input} ${noRate(l) ? NOTED : ''}`} />{rateNote(l)}</>)}
                {field(lineFx ? (usdOnly ? 'Ex. rate (books)' : 'Ex. rate (INR)') : 'Ex. rate', same || locked
                  ? <p className="py-1 text-right font-mono tabular-nums text-[13px] text-body">{money(same ? 1 : l.exRate)}</p>
                  : <><input type="number" min={0} step="any" inputMode="decimal" value={l.exRate || ''} placeholder="INR per unit" onChange={(e) => patch(l.key, { exRate: num(e.target.value) })} className={`${input} ${exSays(l)?.warn ? NOTED : ''}`} /><RateNote hint={exSays(l)} /></>)}
                {field(pctDisc ? 'Discount %' : `Discount (${currency})`, pctDisc
                  ? <input disabled={locked || fs.held(l)} type="number" min={0} max={100} step="any" inputMode="decimal" value={l.discountPct || ''} placeholder="0.00" onChange={(e) => patch(l.key, { discountPct: Math.min(100, Math.max(0, Math.round(num(e.target.value) * 100) / 100)) })} className={input} />
                  : <input disabled={locked || fs.held(l)} type="number" min={0} step="any" inputMode="decimal" value={l.discount || ''} placeholder="0.00" onChange={(e) => patch(l.key, { discount: num(e.target.value) })} className={input} />)}
                {isIgst && field('IGST %', <>{gstCell(l, 1)}{gstNote(l)}</>)}
                {isSplit && field('CGST % / SGST %', <><div className="flex items-center gap-1">{gstCell(l, 2, 'CGST')}<span className="text-muted">/</span>{gstCell(l, 2, 'SGST')}</div>{gstNote(l)}</>)}
              </div>
              <div className="mt-2 rounded-input bg-hov px-2 py-1.5">
                {fig(`Amount${lineFx ? ` (${currency})` : ''}`, c.amount)}
                {fig('Taxable', c.taxable)}
                {isIgst && fig('IGST', c.igst)}
                {isSplit && <>{fig('CGST', c.cgst)}{fig('SGST', c.sgst)}</>}
                <div className="flex justify-between gap-3 border-t border-line pt-1"><span className="text-[13px] font-semibold text-heading">Line total</span><span className="whitespace-nowrap font-mono font-semibold tabular-nums text-[14px] text-heading">{money(c.total)}</span></div>
              </div>
            </li>
          )
        })}
        {lines.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No items yet.</li>}
      </ul>

      <div className="overflow-x-auto max-md:hidden">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-wide text-muted">
              <th className="px-2 py-2">Item</th><th className="px-2 py-2">Narration</th>
              <th className="px-2 py-2 text-right">Qty</th><th className={`px-2 py-2 ${locked ? calc : ''}`}>UOM</th>{lineFx ? <th className="px-2 py-2">Cur</th> : <th className={`px-2 py-2 ${calc}`}>Cur</th>}
              <th className="px-2 py-2 text-right" title={usdOnly ? 'Kept for the books and the printed invoice; not shown on screen as INR' : undefined}>{lineFx ? (usdOnly ? 'Ex. rate (books)' : 'Ex. rate (INR)') : 'Ex. rate'}</th><th className="px-2 py-2 text-right">Rate</th>
              <th className={`px-2 py-2 text-right ${calc}`}>Amount{lineFx ? ` (${currency})` : ''}</th><th className="px-2 py-2 text-right"><span title={pctDisc ? 'A percentage of the line' : `An amount in ${currency}, not a percentage`}>{pctDisc ? 'Discount %' : `Discount (${currency})`}</span></th><th className={`px-2 py-2 text-right ${calc}`}>Taxable</th>
              {isIgst && <><th className="px-2 py-2 text-right">IGST %</th><th className={`px-2 py-2 text-right ${calc}`}>IGST amt</th></>}
              {isSplit && <><th className="px-2 py-2 text-right" title="CGST and SGST are always the same rate: changing one changes the other">CGST %</th><th className={`px-2 py-2 text-right ${calc}`}>CGST amt</th><th className="px-2 py-2 text-right" title="CGST and SGST are always the same rate: changing one changes the other">SGST %</th><th className={`px-2 py-2 text-right ${calc}`}>SGST amt</th></>}
              <th className={`px-2 py-2 text-right ${calc} ${stayTotal} ${locked ? 'right-0' : 'right-[56px]'}`} style={solidCalc}>Total</th><th className={locked ? 'w-0' : `w-[56px] min-w-[56px] ${stay} right-0`} style={solid} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const c = calcLine(l, currency, taxType, rks)
              const same = lineFx ? l.currency === 'INR' : l.currency === currency
              return (
                <tr key={l.key} className={`border-b border-line ${tells ? 'align-baseline' : 'align-middle'} ${newLine(l.key)}`}>
                  <td className="px-2 py-2">
                    {/* 17 Dec (Siddharth): the item name can be changed for this invoice only; the Invoice Items master keeps its own name */}
                    {locked ? <p className="text-[13px] text-heading">{l.name}</p> : <input aria-label="Item name on this invoice" title="Changes the name on this invoice only. The Invoice Items master is not changed." value={l.name} onChange={(e) => patch(l.key, { name: e.target.value })} className="w-48 rounded-input border border-line bg-surface px-2 py-1 text-[13px] text-heading focus:border-primary focus:outline-none" />}
                  {zohoTag(l)}{renamed(l)}{lc.note(l)}{fs.note(l)}{cc.note(l)}
                  </td>
                  <td className="px-2 py-2"><input aria-label={`Narration of ${l.name}`} disabled={locked} value={l.narration} onChange={(e) => patch(l.key, { narration: e.target.value })} className="w-36 rounded-full border border-line bg-surface px-3 py-1 text-xs focus:border-primary focus:outline-none disabled:bg-transparent" /></td>
                  <td className="px-2 py-2"><input data-qty={l.key} aria-label={`Quantity of ${l.name}`} disabled={locked || fs.fixedQty(l)} type="number" min={0} step="any" value={l.qty || ''} onChange={(e) => patch(l.key, { qty: num(e.target.value) })} className={input} style={fitWidth(l.qty, 4)} />{qtyNote(l)}</td>
                  <td className={`px-2 py-2 text-[12px] text-body ${locked ? calc : ''}`}>{locked ? l.uom : <UomSelect value={l.uom} onChange={(uom) => patch(l.key, { uom })} className="w-[74px] text-[12px]" />}</td>
                  {lineFx
                    ? <td className="px-2 py-2">{locked || fs.held(l) ? <span className="text-[12px] text-body">{l.currency}</span> : <select aria-label={`Currency of ${l.name}`} value={l.currency} onChange={(e) => { const nc = e.target.value; patch(l.key, { currency: nc, exRate: rksEx(nc, lines.filter((x) => x.key !== l.key)) }) }} className="rounded-input border border-line bg-surface px-1.5 py-1 text-[12px] text-heading">{currencies.map((c) => <option key={c}>{c}</option>)}</select>}</td>
                    : <td className={`px-2 py-2 text-[12px] text-body ${calc}`}>{l.currency}</td>}
                  <td className={`px-2 py-2 text-right ${same || locked ? calc : ''}`}>{same || locked ? <span className="whitespace-nowrap font-mono tabular-nums text-[13px] text-body">{money(same ? 1 : l.exRate)}</span> : <input aria-label={`Exchange rate of ${l.name}`} type="number" min={0} step="any" value={l.exRate || ''} placeholder="INR per unit" onChange={(e) => patch(l.key, { exRate: num(e.target.value) })} className={`${input} ${exSays(l)?.warn ? NOTED : ''}`} style={fitWidth(l.exRate, 7)} />}{!same && !locked && <RateNote hint={exSays(l)} />}</td>
                  <td className="px-2 py-2"><input aria-label={`Rate of ${l.name}`} disabled={locked || fs.held(l)} type="number" min={0} step="any" value={l.rate || ''} onChange={(e) => patch(l.key, { rate: num(e.target.value), source: l.source === 'typed' ? 'typed' : l.source })} className={`${input} ${noRate(l) ? NOTED : ''}`} style={fitWidth(l.rate, 8)} />{rateNote(l)}</td>
                  <td className={`px-2 py-2 whitespace-nowrap text-right font-mono tabular-nums text-[13px] ${calc}`}>{money(c.amount)}</td>
                  <td className="px-2 py-2">{pctDisc
                    ? <input aria-label={`Discount % of ${l.name}`} disabled={locked || fs.held(l)} type="number" min={0} max={100} step="any" value={l.discountPct || ''} placeholder="0.00" onChange={(e) => patch(l.key, { discountPct: Math.min(100, Math.max(0, Math.round(num(e.target.value) * 100) / 100)) })} className={input} style={fitWidth(l.discountPct, 6)} />
                    : <input aria-label={`Discount of ${l.name}`} disabled={locked || fs.held(l)} type="number" min={0} step="any" value={l.discount || ''} placeholder="0.00" onChange={(e) => patch(l.key, { discount: num(e.target.value) })} className={input} style={fitWidth(l.discount, 7)} />}</td>
                  <td className={`px-2 py-2 whitespace-nowrap text-right font-mono tabular-nums text-[13px] ${calc}`}>{money(c.taxable)}</td>
                  {isIgst && <><td className={`px-2 py-2 text-right ${locked ? calc : ''}`}>{gstCell(l, 1)}{gstNote(l)}</td><td className={`px-2 py-2 whitespace-nowrap text-right font-mono tabular-nums text-[13px] ${calc}`}>{money(c.igst)}</td></>}
                  {isSplit && <><td className={`px-2 py-2 text-right ${locked ? calc : ''}`}>{gstCell(l, 2, 'CGST')}{gstNote(l)}</td><td className={`px-2 py-2 whitespace-nowrap text-right font-mono tabular-nums text-[13px] ${calc}`}>{money(c.cgst)}</td><td className={`px-2 py-2 text-right ${locked ? calc : ''}`}>{gstCell(l, 2, 'SGST')}</td><td className={`px-2 py-2 whitespace-nowrap text-right font-mono tabular-nums text-[13px] ${calc}`}>{money(c.sgst)}</td></>}
                  <td className={`px-2 py-2 whitespace-nowrap text-right font-mono tabular-nums text-[13px] ${calc} ${stayTotal} ${locked ? 'right-0' : 'right-[56px]'}`} style={solidCalc}>{money(c.total)}</td>
                  <td className={locked ? 'w-0 p-0' : `w-[56px] min-w-[56px] px-1 py-2 ${stay} right-0 has-[[aria-expanded=true]]:z-20`} style={solid}>{!locked && <span className="flex items-center">{lineMenu(l, i)}{!fs.keeps(l) && <button type="button" aria-label={`Remove ${l.name}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="p-1 text-muted hover:text-accent-coral"><X size={14} /></button>}</span>}</td>
                </tr>
              )
            })}
            {lines.length === 0 && <tr><td colSpan={16} className="px-3 py-8 text-center text-sm text-muted">No items yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {!locked && canEdit && (
        <ItemSearch
          hideGst={(isRks || klNvocc) && currency === 'USD'}
          onPick={(i) => addItem(i)}
        />
      )}
      <Modal open={!!pickFor} onClose={() => setPickFor(null)} title={pickFor?.how === 'swap' ? 'Change the item' : 'Add a line below'} subtitle={pickFor?.how === 'swap' ? 'The name, SAC and GST % change. Quantity, rate and currency stay.' : `Under ${lines.find((l) => l.key === pickFor?.key)?.name ?? 'this line'}`}>
        <div className="min-h-[19rem]">{pickFor && <ItemSearch key={pickFor.key} startOpen hideGst={(isRks || klNvocc) && currency === 'USD'} onPick={(i) => {
          const p = pickFor; setPickFor(null)
          if (p.how === 'below') return void addItem(i, p.key)
          touched.current = true
          patch(p.key, { itemId: i.id, name: i.name, sac: i.sac_hsn, gstRate: isSezTreatment(party?.gstTreatment) ? 0 : Number(i.gst_rate) })
        }} />}</div>
      </Modal>

      <div className="flex justify-end">
        <div className="w-full max-w-sm space-y-1 text-[13px]">
          <div className="flex justify-between gap-4 border-b border-line py-1"><span className="text-body">Taxable value</span><span className="whitespace-nowrap font-mono font-semibold">{money(totals.taxable)}</span></div>
          {isIgst && <div className="flex justify-between gap-4 border-b border-line py-1"><span className="text-body">IGST</span><span className="whitespace-nowrap font-mono font-semibold">{money(totals.igst)}</span></div>}
          {isSplit && <><div className="flex justify-between gap-4 border-b border-line py-1"><span className="text-body">CGST</span><span className="whitespace-nowrap font-mono font-semibold">{money(totals.cgst)}</span></div><div className="flex justify-between gap-4 border-b border-line py-1"><span className="text-body">SGST</span><span className="whitespace-nowrap font-mono font-semibold">{money(totals.sgst)}</span></div></>}
          <div className="flex justify-between gap-4 border-b border-line py-1"><span className="text-body">Round-off</span><span className="whitespace-nowrap font-mono font-semibold">{money(totals.roundOff)}</span></div>
          <div className="flex justify-between gap-4 py-1.5 text-lg"><span className="font-bold text-heading">Grand total</span><span data-fly-total={totals.grand} className="inline-block whitespace-nowrap font-mono font-bold text-heading">{currency === 'INR' ? '₹' : `${currency} `}{money(totals.grand)}</span></div>
          <p className="text-right text-xs text-muted">{amountInWords(totals.grand, currency)}</p>
          {tells && !needsSay && zeroSay && <p role="status" data-testid="zero-total" className="text-right text-[13px] font-medium text-amber-700 dark:text-amber-300">{zeroSay}. {isNote ? 'It cannot be created until then' : 'It cannot be sent or made into a tax invoice until then'}; Save draft works.</p>}
          {isRks && perCurrency.length > 1 && (
            <div className="mt-3 space-y-1 border-t border-line pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Lines by currency</p>
              {perCurrency.map((p) => <div key={p.currency} className="flex justify-between gap-4 py-0.5"><span className="text-body">{p.currency}</span><span className="whitespace-nowrap font-mono font-semibold">{p.currency === 'INR' ? '₹' : `${p.currency} `}{owedAmount(p.currency, p.amount)}</span></div>)}
            </div>
          )}
          {lineFx && currency !== 'INR' && !usdOnly && (
            <div className="mt-3 space-y-1 border-t border-line pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">GST stated in INR{rksRate > 0 && currency !== 'INR' ? ` (1 ${currency} = ${owedAmount('INR', rksRate)} INR)` : ''}</p>
              {rksRate > 0 ? (
                <>
                  <div className="flex justify-between gap-4 py-0.5"><span className="text-body">Taxable value</span><span className="whitespace-nowrap font-mono font-semibold">₹{owedAmount('INR', inr.taxable)}</span></div>
                  {isIgst && <div className="flex justify-between gap-4 py-0.5"><span className="text-body">IGST</span><span className="whitespace-nowrap font-mono font-semibold">₹{owedAmount('INR', inr.igst)}</span></div>}
                  {isSplit && <><div className="flex justify-between gap-4 py-0.5"><span className="text-body">CGST</span><span className="whitespace-nowrap font-mono font-semibold">₹{owedAmount('INR', inr.cgst)}</span></div><div className="flex justify-between gap-4 py-0.5"><span className="text-body">SGST</span><span className="whitespace-nowrap font-mono font-semibold">₹{owedAmount('INR', inr.sgst)}</span></div></>}
                  <div className="flex justify-between gap-4 border-t border-line py-0.5"><span className="font-semibold text-heading">Total in INR</span><span className="whitespace-nowrap font-mono font-bold text-heading">₹{owedAmount('INR', inr.total)}</span></div>
                </>
              ) : <p className="text-xs text-red-600">Add a {currency} line with its Ex. rate (INR per {currency}). It is saved on the line.</p>}
            </div>
          )}
        </div>
      </div>

      {pastLocals && <PastLocals rows={pastLocals} />}

      <div className="border-l-4 border-accent-orange bg-[#FFF7ED] px-4 py-3 text-[13px] text-body dark:bg-surface-2">
        <b className="text-heading">Shaded cells are calculated and cannot be typed.</b> The item name and the GST % can be changed on each line for this invoice only; the Invoice Items master stays as it is. For a customer in Maharashtra the IGST columns become CGST % / CGST amt and SGST % / SGST amt. For a customer outside India the tax columns disappear and the invoice shows zero-rated export.
      </div>

      {!closed && row && msg && !msg.ok && /needs Admin approval/i.test(msg.text) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`Why is this ${row.doc_kind.toLowerCase()} needed? (required)`} className="min-w-[16rem] flex-1 rounded-input border border-line bg-surface px-3 py-1.5" />
          <Button size="sm" variant="secondary" disabled={!reason.trim()} className="disabled:opacity-50" title={reason.trim() ? undefined : 'Write the reason first'} onClick={async () => {
            const { error } = await supabase.rpc('request_note_approval', { p_id: row.id, p_reason: reason })
            setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Sent to an Admin in Approvals. Press Create again once it is approved.' })
          }}>Request Admin approval</Button>
        </div>
      )}
      {!closed && row && msg && !msg.ok && /discount/i.test(msg.text) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={rksCo ? 'Reason for the discount (required)' : 'Reason, if a line discount needs approval'} className="min-w-[16rem] flex-1 rounded-input border border-line bg-surface px-3 py-1.5" />
          <Button size="sm" variant="secondary" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void askDiscount()}>{rksCo ? 'Save discount reason' : 'Request discount approval'}</Button>
          {row.discount_approved_by && <span className="text-primary">Discount approved by {row.discount_approved_by}</span>}
        </div>
      )}
      {payFirst && !!rksCheck?.tds_late?.length && !closed && <div role="status" data-testid="tds-late" className="rounded-btn border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:bg-surface-2 dark:text-amber-200"><p className="font-semibold">The Tax Invoice waits for {rksCheck.tds_late.length === 1 ? 'a TDS declaration' : `${rksCheck.tds_late.length} TDS declarations`} from this customer</p><p className="mt-0.5">Not received within 3 days of the Tax Invoice. This proforma can still be sent.</p><ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{rksCheck.tds_late.map((l) => <li key={l.id}><a className="font-semibold underline" href={l.ff ? `/freight/${l.ff}?tab=invoicing` : `/nvocc/${encodeURIComponent(l.ref ?? l.booking ?? '')}?tab=invoicing`}>{l.no}</a>{l.ref ? ` · ${l.ref}` : ''} · {fmtDate(l.made_on)}</li>)}</ul></div>}
      {payFirst && rksBlocked && !onlyLate && (
        <p className="rounded-btn border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="pay-before-tax">
          {!row?.id ? isRks && apprKind === 'Proforma' ? 'Save the proforma, then send it for approval. The tax invoice is made once the customer has paid it.' : `Save the draft, then press ${payWord}. A Tax Invoice is made only once the draft is paid with the UTR and the payment advice.`
            : `Pending for the Tax Invoice: ${(rksCheck ? pendingLine({ ...rksCheck, tds_late: null }) : rksPending) || 'checking…'}${pfDue != null && pfDue > 0.005 ? ` (${currency} ${pfDue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} due)` : ''}. ${[rksPayOpen ? ((rksCheck?.docs ?? []).length > 0 ? `Press ${payWord} for the payment items` : `Press ${payWord} to add them`) : '', rksPapers.length > 0 ? 'the papers go on the booking' : '', rksKyc.length > 0 ? "the customer's KYC is completed on their party" : ''].filter(Boolean).join('; ').replace(/^./, (c) => c.toUpperCase()) || `Press ${payWord} to add them`}.`}
          {/* 1530 (change 10): the papers on the company's list are added on the booking's Documents tab */}
          {row?.id && rksPapers.length > 0 && dmFf && <Link to={`/freight/${dmFf}?tab=documents`} className="ml-2 font-semibold underline">Open Documents</Link>}
          {row?.id && dm?.kyc && party?.id && <span className="ml-2"><KycOverrideForm partyId={party.id} compact /></span>}
        </p>
      )}
      {payFirst && rksCheck?.override && !closed && (
        <p className="rounded-btn border border-line px-3 py-2 text-xs text-muted" data-testid="tax-override-note">
          An Admin allowed the Tax Invoice without payment ({rksCheck.override.by ?? 'Admin'}: {rksCheck.override.reason}). It stays on the No payment list until it comes in.
        </p>
      )}
      {paying && row?.id && <ReceiptsDialog invoice={{ id: row.id, ref: row.erp_ref ?? row.invoice_no ?? 'Draft', currency: row.currency ?? currency, total: Number(row.grand_total ?? row.total_inr ?? 0), party: row.party_name ?? party?.name ?? null }} onClose={() => setPaying(false)} onChanged={() => { void loadPfDue(); void reloadRksCheck(); void reloadTds() }} />}
      {tdsWait && <TdsLetterStrip ff={ff ?? (row?.ff_shipment_id ? { id: row.ff_shipment_id } : null)} booking={booking ?? (row?.booking_id ? { id: row.booking_id } : null)} state={tds} onChanged={() => { void reloadTds(); void reloadRksCheck() }} />}
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-red-600'}`}>{msg.text}</p>}

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={createLabel}
        subtitle="This cannot be undone"
        footer={<><Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button><Button onClick={() => void createTax()}>{createLabel}</Button></>}
      >
        {coKind !== 'fedrex' && <dl data-testid="create-check" className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-btn border border-line px-3 py-2 text-sm">
          {isNote && <><dt className="text-muted">{TITLE[docType]}</dt><dd data-testid="note-confirm" className="font-semibold text-heading">{[row?.erp_ref, agn ? `against invoice ${agn.erp_ref ?? agn.invoice_no}` : ''].filter(Boolean).join(', ') || 'New'}</dd></>}
          <dt className="text-muted">Bill to</dt><dd className="font-semibold text-heading">{party?.name ?? row?.party_name ?? '—'}</dd>
          <dt className="text-muted">Invoice date</dt><dd className="font-semibold text-heading">{fmtDate(date)}{dateSays && <FieldNote testId="create-date-hint">{dateSays}</FieldNote>}</dd>
          <dt className="text-muted">Total</dt><dd className="font-semibold tabular-nums text-heading">{currency === 'INR' ? '₹' : `${currency} `}{money(sentLock ? Number(row?.grand_total ?? totals.grand) : totals.grand)}</dd>
        </dl>}
        {isNote && coKind === 'fedrex' && <p data-testid="note-confirm" className="mb-3 rounded-btn border border-line bg-surface-2/50 px-3 py-2 text-sm text-heading"><b>{row?.erp_ref ? `${TITLE[docType]} ${row.erp_ref}` : TITLE[docType]}: {currency} {money(totals.grand)}</b><br />To {party?.name ?? row?.party_name ?? 'the customer'}{agn ? `, against invoice ${agn.erp_ref ?? agn.invoice_no}` : ''}</p>}
        <p className="text-sm text-body">The figures, the customer, the date and the currency are locked from now on{docType === 'sales' ? ', and the title changes to TAX INVOICE' : ''}. {docType === 'sales' || notesFree ? '' : 'It needs an approved request. '}{docType === 'sales' ? 'A mistake after this is corrected with a credit note, not by editing.' : 'Check them first: after this the note cannot be changed.'}</p>
      </Modal>
      <Modal
        open={sending}
        onClose={() => setSending(false)}
        title={`Send ${apprKind ?? 'invoice'} for approval`}
        subtitle={setup ? setup.people.join(', ') : undefined}
        footer={<><Button variant="ghost" onClick={() => setSending(false)}>Cancel</Button><Button data-testid="send-for-approval-yes" onClick={() => void sendIt()}>Send for approval</Button></>}
      >
        <p className="mb-3 text-sm text-body">{apprKind === 'Proforma' ? 'It can go to the customer after the last approval.' : 'It can go to the customer after the last approval.'}{coKind !== 'fedrex' ? ' It is locked once sent: to change it, press Take back.' : ' If you change it after sending, all three approvals start again.'}</p>
        <label className="block text-xs font-medium text-text">Note to the approvers (optional)
          <textarea value={sendNote} onChange={(e) => setSendNote(e.target.value)} rows={2} maxLength={1000} className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-[16px] text-heading md:text-sm" />
        </label>
      </Modal>
      <Modal open={!!faults} onClose={() => setFaults(null)} title={`Check before you send: ${faults?.faults.length ?? 0} thing${faults?.faults.length === 1 ? '' : 's'}`} subtitle="Saved, not sent yet"
        footer={<div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" data-testid="send-anyway" onClick={() => void sendIt(true)}>Send anyway</Button><Button onClick={() => setFaults(null)} data-testid="send-fix">Go back and fix</Button></div>}>
        {faults && <div className="space-y-3"><FaultList faults={faults.faults} /><CheckedRest c={faults} />
          <p className="text-[13px] text-text-muted">The approvers see these too.</p></div>}
      </Modal>
      {adminDeleting && row && <AdminDeleteInvoiceDialog invoiceId={row.id} onClose={() => setAdminDeleting(false)} onDeleted={() => { setAdminDeleting(false); onClose() }} onCreditNote={onCreditNote && (() => { setAdminDeleting(false); onCreditNote() })} />}
      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete this draft"
        subtitle="It is removed from every list and kept in the history with your reason."
        footer={<><Button variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button><Button disabled={!delReady || busy} className="disabled:opacity-50" onClick={() => void remove()}>Delete</Button></>}
      >
        <label className="mb-1 block text-xs font-medium text-text">Reason</label>
        <select aria-label="Reason for deleting" value={delPick} onChange={(e) => setDelPick(e.target.value)} className="mb-2 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm">
          <option value="">Pick a reason</option>
          {DELETE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <label className="mb-1 block text-xs font-medium text-text">Note{delPick === 'Other' ? ' (required)' : ' (optional)'}</label>
        <input aria-label="Note" value={delNote} onChange={(e) => setDelNote(e.target.value)} placeholder="What happened, in a few words" className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" />
      </Modal>
      {/* 23 Dec (Siddharth, SQL 2850): the vendor's invoice kept with this sales invoice; it also shows under the booking's purchases */}
      {docType === 'sales' && (isRks || klNvocc || !!ff) && (row?.doc_kind ?? 'Proforma') !== 'Credit Note' && <PurchaseDocs onlyInvoice invoiceId={row?.id ?? null} ffId={ff?.id ?? row?.ff_shipment_id ?? null} bookingId={booking?.id ?? row?.booking_id ?? null} saveFirst={save} pending={purchasePending} />}
      {docType === 'sales' && (row?.doc_kind ?? 'Proforma') !== 'Credit Note' && <DitFiles invoiceId={row?.id ?? null} saveFirst={save} />}
      {row && (isRks || klNvocc) && <InvoicePayments invoiceId={row.id} savedAt={`${row.saved_at ?? ''}${row.locked_at ?? ''}`} onChanged={() => { void supabase.from('invoices').select('*').eq('id', row.id).maybeSingle().then(({ data }) => { if (data) setRow(data as InvoiceRow) }); void loadPfDue(); void reloadRksCheck(); void reloadTds() }} />}
      {row && isRks && <details className="rounded-card border border-line bg-surface p-4"><summary className="cursor-pointer text-sm font-semibold text-heading">Comments</summary><RecordComments table="invoices" recordId={row.id} /></details>}
      {row && (isRks || klNvocc) && !appr?.hold && <div><SendButton kind={row.doc_kind} refNo={row.erp_ref ?? 'draft'} company={brandShort} customer={party?.name ?? row.party_name} recordTable="invoices" recordId={row.id} systemCheck={isRks || klNvocc} /></div>}
      {row && role === 'admin' && <details className="rounded-card border border-line bg-surface p-4"><summary className="cursor-pointer text-sm font-semibold text-heading">History</summary><RecordHistory table="invoices" recordId={row.id} /></details>}
    </div>
  )
}
