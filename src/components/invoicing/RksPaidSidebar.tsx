import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { docsMissingTarget, docsTabHref } from '../../lib/docsMissing'
import { loadSameRef, refLooksShort, sameRefWords, type SameRef } from '../../lib/sameRef'
import { isTopDialog, useDialogKeys } from '../ui/useDialogKeys'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { uploadProblem } from '../../lib/uploadRules'
import { balanceOf, saysCash, settledOf, type ReceiptLike } from '../../lib/receipts'
import { creditsAgainst } from '../../lib/creditNotes'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { signedUrl } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { Button } from '../ui/Button'
import { UploadButton } from '../ui/UploadButton'
import { Field, Select, TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { TdsRefused } from './TdsRefused'
import { TdsFormatButton } from './TdsFormatButton'
import { checkTdsLetter, type TdsAnswer } from '../../lib/tdsLetter'
import { type HeldLetter, TdsHeld, TdsLetterStrip, useTdsLetter } from './TdsLetterStrip'
import type { ReceiptInvoice } from './ReceiptsDialog'
import { noTdsRoundOff, roundOffTds } from '../finance/section/bankSeveral'
import { useFeature } from '../../lib/features'
import { mayClose, useLeaveGuard } from '../../lib/leaveGuard'
import { payRpc, stampPaid } from '../../lib/payRpc'
import { notPaidNow } from '../../lib/doneMotion'
import { PaidStamp, usePaidStamp } from '../ui/doneMotion'
import { approvalStates, type ApprovalState } from '../../lib/invoiceApprovalStates'
import { PayReason } from './PayReason'
import { HistoryFold } from '../admin/HistoryFold'
import { ZohoPayButton } from './ZohoPayButton'

const BankMatchPanel = lazy(() => import('../finance/section/BankMatch').then((m) => ({ default: m.BankMatchPanel })))

/**
 * RKS "Paid" sidebar (SQL 1611, Ameya 19 Dec 2026, mockup v2 approved). Opens from Paid on the invoice, on the booking's invoice list,
 * on the Invoicing list and in the reports. Two ways to be paid:
 *  - Paid after TDS deduction (red; called "Paid without TDS" until 23 Dec): the customer cut 2% TDS on the taxable amount. Their TDS declaration is not needed
 *    now (Siddharth, 24 Dec, SQL 3220): "TDS declaration not received" stays on the invoice until it is uploaded. 30 Dec (SQL 4056): it is due 3 days after the
 *    Tax Invoice; later than that, the customer's next Tax Invoice waits for it (their proformas do not).
 *  - Paid in full, no TDS deducted (green; called "Paid with TDS" until 23 Dec): the customer paid the whole amount.
 * Either way the payment needs the UTR (cash: the cash receipt no.), the payment advice (paste a screenshot with Ctrl+V or pick a file) and a
 * confirmation that the money came in (pick the matching bank line, or tick it by hand). Paid records it; Pending saves what is there and
 * leaves the job on the pending lists. The database (1611) refuses a receipt with no UTR or no payment advice, and refuses the Tax Invoice
 * while anything is missing, unless an Admin allows it with a reason (it then still shows on the No payment list).
 *
 * 19 Dec (Ameya, SQL 2010): the bank line is picked from the live bank feed's money in that is not matched yet, best match for this invoice first
 * (amount, invoice or booking no. in the bank text, customer name). Paid then records the payment matched to that line, and "if we match a
 * payment from the live bank, there is no need to upload a payment advise file". Without a bank line the advice file is still needed.
 */
interface Receipt extends ReceiptLike {
  id: string; received_on: string; currency: string; mode: string; reference: string | null
  proof_path: string | null; proof_name: string | null; note: string | null; created_by_name: string | null; void_reason: string | null
  tds_auto?: boolean | null; check_reason?: string | null
}
/** SQL 3302: the bank line a typed UTR is on, and what that transfer already paid. */
interface UtrLine { date: string; amount: number; payee: string; used: number; left: number; on: string[]; txn_id: string }
interface InvRow { id: string; subtotal: number | null; currency: string | null; doc_kind: string | null; ff_shipment_id: string | null; booking_id: string | null; tds_letter: { path: string; at: string } | null; locked_at: string | null; invoice_date: string | null }
export interface LateTds { id: string; no: string; ref: string | null; ff: string | null; booking: string | null; made_on: string }
interface Check { missing: string[]; docs: string[]; balance: number; tds_cut: boolean; letter_in: boolean; /** 4056: this customer's Tax Invoices of other bookings whose declaration is more than 3 days late */ tds_late?: LateTds[] | null; override: { at: string; by: string | null; reason: string | null } | null }
interface BankLine { txn_id: string; date: string; amount: number; left: number; reference: string; payee: string; description: string; score: number; confidence: string | null; reasons: string | null }

const MODES = ['Bank transfer', 'UPI', 'Cheque', 'Cash', 'Other']
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const r2 = (v: number) => Math.round(v * 100) / 100

/** The list of what a draft still needs before its Tax Invoice, as one line (used for the hover on a grey Create Tax Invoice). */
export function pendingLine(c: Check | null | undefined): string {
  if (!c) return ''
  return [...(c.missing ?? []), ...(c.docs ?? []), ...(c.tds_late?.length ? [`TDS declaration of ${c.tds_late.map((l) => l.no).join(', ')}`] : [])].join(', ')
}
export type { Check as RksTaxCheck }

/** Reads rks_tax_invoice_check for one RKS invoice (null elsewhere). */
export function useRksTaxCheck(invoiceId?: string | null, enabled = true) {
  const [check, setCheck] = useState<Check | null>(null)
  // failed: the check is not on this database (SQL 1611 not applied); screens then keep the 1610 rule (paid in full)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    if (!invoiceId || !enabled) { setCheck(null); return }
    const { data, error } = await supabase.rpc('rks_tax_invoice_check', { p_invoice: invoiceId })
    setFailed(!!error)
    setCheck(error ? null : ((data as Check | null) ?? null))
  }, [invoiceId, enabled])
  useEffect(() => { void load() }, [load])
  return { check, failed, reload: load }
}

/** 19 Dec (Ameya): "the paid button should be green". Solid green with white text, used by the invoice's Paid button and the sidebar's own. */
/** The two ways a payment comes in, in Siddharth's words (23 Dec); the reports use the same. */
export const TDS_CUT = 'Paid after TDS deduction', TDS_NONE = 'Paid in full (No TDS deducted)'

export const PAID_GREEN = '!border-green-600 !bg-green-600 !text-white hover:!bg-green-700 hover:!border-green-700 font-semibold'

export function RksPaidSidebar({ invoice, onClose, onChanged }: { invoice: ReceiptInvoice; onClose: () => void; onChanged: () => void }) {
  const user = useCurrentUser()
  const isAdmin = String(user?.role ?? '') === 'admin'
  const access = useAccess()
  const canRecord = access.can('acc.receipts.use')
  const [inv, setInv] = useState<InvRow | null>(null)
  const [credits, setCredits] = useState(0) // issued credit notes against it (RKS)
  const [rows, setRows] = useState<Receipt[] | null>(null)
  const { check, reload: reloadCheck } = useRksTaxCheck(invoice.id)
  const { state: letter, reload: reloadLetter } = useTdsLetter(inv?.ff_shipment_id ?? null, inv?.ff_shipment_id ? null : inv?.booking_id ?? null)

  const [how, setHow] = useState<'without' | 'with' | null>(null)
  const [rate, setRate] = useState('2')
  const [amount, setAmount] = useState('')
  const [amountTouched, setAmountTouched] = useState(false)
  const [on, setOn] = useState(invoice.told?.on ?? todayIst())
  const [mode, setMode] = useState('Bank transfer')
  const [utr, setUtr] = useState(invoice.told?.reference ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [confirmedBy, setConfirmedBy] = useState<'' | 'hand' | string>('')
  const [lines, setLines] = useState<BankLine[]>([])
  const rks = useFeature('payment_checks') // RKS, and Kinetic since SQL 3664: the date check, the round-off and credit notes are the same there
  const [allLines, setAllLines] = useState(false)
  const [lineQ, setLineQ] = useState('')
  const [same, setSame] = useState<SameRef | null>(null) // the other payments that carry this reference
  const [dateN, setDateN] = useState(0) // a picked bank line brings its own date: the date box starts afresh
  const cashRule = useFeature('cash_limit')
  const [cashNo, setCashNo] = useState('') // SQL 3665: why this cash cannot be taken
  const [utrLine, setUtrLine] = useState<UtrLine | null>(null)
  const [appr, setAppr] = useState<ApprovalState | null>(null)
  const [ask, setAsk] = useState<'' | 'anyone' | 'admin'>('') // SQL 3302: the payment was stopped, a reason passes it
  const [busy, setBusy] = useState(false)
  const [letterBusy, setLetterBusy] = useState(false)
  const [notTds, setNotTds] = useState<{ file: File; answer: TdsAnswer } | null>(null) // 28 Dec (SQL 4014): the file picked as the TDS declaration is not one
  const [many, setMany] = useState<BankLine | null>(null) // one bank payment for several invoices (24 Dec)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const [allowWhy, setAllowWhy] = useState('')
  const [allowing, setAllowing] = useState(false)

  const load = useCallback(async () => {
    const [{ data: i }, { data: r }, cr] = await Promise.all([
      supabase.from('invoices').select('id, subtotal, currency, doc_kind, ff_shipment_id, booking_id, tds_letter, locked_at, invoice_date').eq('id', invoice.id).maybeSingle(),
      supabase.from('invoice_receipts').select('id, received_on, amount, tds_amount, round_off, check_reason, tds_auto, currency, mode, reference, proof_path, proof_name, note, created_by_name, voided_at, void_reason').eq('invoice_id', invoice.id).order('received_on').order('created_at'),
      rks ? creditsAgainst([invoice.id]) : null,
    ])
    setCredits(cr?.get(invoice.id) ?? 0)
    // no answer (the internet is gone): what is on the screen stays
    setInv((v) => (i as InvRow | null) ?? v)
    setRows((v) => (r as Receipt[] | null) ?? v ?? [])
  }, [invoice.id, rks])
  useEffect(() => { void load() }, [load])
  useEffect(() => { let on = true; void approvalStates([invoice.id]).then((m) => { if (on) setAppr(m.get(invoice.id) ?? null) }); return () => { on = false } }, [invoice.id])

  // Pay now on the portal: the customer's payment advice comes in with their UTR; Finance still ticks that the money is in
  const proof = invoice.told?.proof
  useEffect(() => {
    if (!proof) return
    let live = true
    void supabase.storage.from('portal-payment-proofs').download(proof).then(({ data }) => {
      if (live && data) setFile((f) => f ?? new File([data], proof.split('/').pop() ?? 'payment-advice', { type: data.type }))
    })
    return () => { live = false }
  }, [proof])

  // The keyboard goes into the sidebar, stays in it, and goes back to the button that opened it. Escape closes it, unless another window lies on top.
  const panel = useRef<HTMLElement>(null), askClose = useRef(onClose)
  useDialogKeys(panel, true, 'window')
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !many && isTopDialog(panel.current)) { e.preventDefault(); askClose.current() } }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [many])

  const live = useMemo(() => (rows ?? []).filter((r) => !r.voided_at), [rows])
  const balance = balanceOf(invoice.total, rows ?? [], credits)
  const stamp = usePaidStamp(invoice.id) && !!rows && balance <= 0.005
  const settled = settledOf(rows ?? [])
  const tdsBefore = live.reduce((a, r) => a + Number(r.tds_amount || 0), 0)
  const taxable = Number(inv?.subtotal ?? 0)
  const rateN = Number(rate || 0)
  const tdsFull = r2(taxable * rateN / 100)
  // TDS still to be cut now (TDS already recorded on an earlier part payment is not cut again), never more than the balance
  const tdsNow = how === 'without' ? Math.max(0, Math.min(r2(tdsFull - tdsBefore), balance)) : 0
  const toReceive = r2(Math.max(0, balance - tdsNow))

  // the amount starts at what is to be received, until the user types their own
  useEffect(() => { if (!amountTouched && how) setAmount(toReceive > 0 ? String(toReceive) : '') }, [toReceive, how, amountTouched])

  const cash = Number(amount || 0)
  // 24 Dec (Siddharth): the customer cuts TDS in whole rupees, so the money can be up to a rupee off; that round-off goes into the TDS
  const tdsSave = cash > 0 ? r2(roundOffTds(balance, cash, tdsNow)) : tdsNow
  const roundOff = r2(tdsSave - tdsNow)
  // F69: up to a rupee short with no TDS is given up as round-off, so the invoice is settled (the database does the same)
  const given = rks && (inv?.currency ?? 'INR') === 'INR' ? noTdsRoundOff(balance, cash, tdsSave) : 0
  const full = Math.abs(cash + tdsSave + given - balance) < 0.01
  const over = !full && cash > 0 ? Math.max(0, r2(cash + tdsSave - balance)) : 0
  const part = !full && cash > 0 && !over
  const overWords = over > 0 ? `More than the balance due by ${invoice.currency} ${money(over)}. Check the amount.` : ''
  const tooOld = rks && (inv?.doc_kind ?? '') === 'Proforma' && !!inv?.invoice_date && !!on && Date.parse(on) < Date.parse(inv.invoice_date) - 60 * 86_400_000
  // 4056: a declaration counts for the invoice it names, so each invoice has its own answer
  const letterIn = check?.tds_late !== undefined ? !!check?.letter_in : letter?.cut ? !letter.pending : (!!check?.letter_in || !!letter?.letter)
  // SQL 4066: what is in can be taken off again; an invoice with no booking has its own
  const heldLetters: HeldLetter[] = letter?.letters ?? (inv?.tds_letter && !inv.ff_shipment_id && !inv.booking_id ? [{ src: 'inv', id: inv.id, name: 'TDS declaration', path: inv.tds_letter.path, at: inv.tds_letter.at, by: null, can: canRecord }] : [])
  const letterGone = () => { void load(); void reloadLetter(); void reloadCheck(); onChanged() }
  const needLetter = how === 'without' && tdsNow > 0
  const fromBank = confirmedBy !== '' && confirmedBy !== 'hand'
  // a payment matched to a live bank line needs no payment advice file (SQL 2010)
  const hasAdvice = !!file || fromBank
  const hasUtr = utr.trim().length > 0
  const confirmed = confirmedBy !== ''
  const canPaid = canRecord && !!how && cash > 0 && full && hasUtr && hasAdvice && confirmed
  // Pending saves a part payment when it is confirmed; otherwise it says what is missing, or closes when nothing was entered
  const pendingSaves = canRecord && !over && !!how && cash > 0 && hasUtr && hasAdvice && confirmed
  // 24 Dec: Pending used to close the panel and lose what was typed when a step was not done. Now it says which step; it closes only when nothing was entered.
  const stepsLeft = [cash > 0 ? '' : 'the amount received', hasUtr ? '' : mode === 'Cash' ? 'the cash receipt no.' : 'the UTR / reference no.', hasAdvice ? '' : 'the payment advice (or pick the bank line)', confirmed ? '' : 'the tick that the payment came in'].filter(Boolean)
  const touched = (hasUtr && utr !== (invoice.told?.reference ?? '')) || (!!file && !proof) || confirmed || amountTouched
  askClose.current = () => { if (mayClose(touched && !busy)) onClose() }
  useLeaveGuard(touched && !busy)
  const savePending = () => {
    if (pendingSaves) { void save(); return }
    if (!touched) { onClose(); return }
    setMsg({ ok: false, text: `Not saved yet. Still needed: ${stepsLeft.join(', ')}.` })
  }

  // the live bank feed's money in that is not matched yet, best for this invoice first (SQL 2010; empty for people who cannot see bank lines)
  const loadLines = useCallback(async () => {
    const { data, error } = await supabase.rpc('bank_lines_for_invoice', { p_invoice: invoice.id })
    setLines(error ? [] : (((data as { lines?: BankLine[] } | null)?.lines) ?? []))
  }, [invoice.id])
  useEffect(() => { if (how) void loadLines() }, [how, loadLines])
  const lineNeedle = lineQ.trim().toLowerCase()
  const linesShown = useMemo(() => {
    const hit = lines.filter((l) => !lineNeedle || `${l.payee} ${l.description} ${l.reference} ${l.amount}`.toLowerCase().includes(lineNeedle))
    const near = hit.filter((l) => l.score >= 45 || Math.abs(l.left - toReceive) <= 1)
    return allLines || lineNeedle ? hit : (near.length ? near : hit).slice(0, 5)
  }, [lines, lineNeedle, allLines, toReceive])

  // cash of Rs 2,00,000 or more is refused: said under the amount before anything is saved. The database counts and refuses by itself.
  useEffect(() => {
    if (!cashRule || mode !== 'Cash' || !(cash > 0)) { setCashNo(''); return }
    let live = true
    const t = setTimeout(() => { void supabase.rpc('cash_problem', { p_invoice: invoice.id, p_amount: cash, p_on: on || null }).then(({ data, error }) => { if (live) setCashNo(error ? '' : String(data ?? '')) }) }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [cashRule, mode, cash, on, invoice.id, rows])
  const cashWords = cashRule && saysCash(mode, utr) ? 'This says cash. Choose Cash as the mode.' : mode === 'Cash' ? cashNo : ''

  // has this UTR already been used? (fine when one transfer paid several invoices)
  useEffect(() => {
    const ref = utr.trim()
    if (ref.length < 4) { setSame(null); setUtrLine(null); return }
    let live = true
    const t = setTimeout(() => {
      void loadSameRef(ref).then((x) => { if (live) setSame(x) })
      void supabase.rpc('bank_line_for_utr', { p_ref: ref, p_on: on || null }).then(({ data, error }) => { if (live) setUtrLine(error ? null : ((data as UtrLine | null) ?? null)) })
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [utr, on, rows])

  const onPaste = (e: ClipboardEvent) => {
    const item = Array.from(e.clipboardData.items).find((i) => i.kind === 'file' && /^image\/(png|jpe?g)$/.test(i.type))
    const blob = item?.getAsFile()
    if (!blob) return
    e.preventDefault()
    setFile(new File([blob], `payment-advice-${Date.now()}.${blob.type === 'image/png' ? 'png' : 'jpg'}`, { type: blob.type }))
  }

  const pickLine = (l: BankLine) => {
    setConfirmedBy(l.txn_id)
    if (l.date) { setOn(l.date > todayIst() ? todayIst() : l.date); setDateN((n) => n + 1) }
    // one transfer can pay several invoices: take what is to be received, never more than is free on the line
    setAmount(String(r2(toReceive > 0 && !(tdsNow > 0 && Math.abs(l.left - toReceive) <= 1.001) ? Math.min(l.left, toReceive) : l.left))); setAmountTouched(true)
    if (!utr.trim() && l.reference) setUtr(l.reference.slice(0, 60))
  }

  const uploadLetter = async (f: File | null, reason = '') => {
    if (!f || !inv) return
    setMsg(null); setNotTds(null)
    const p = uploadProblem(f); if (p) { setMsg({ ok: false, text: p }); return }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(f.type)) { setMsg({ ok: false, text: 'Only PDF, JPG or PNG files can be uploaded.' }); return }
    setLetterBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    const path = `${tenant}/receipts/tds-letters/${inv.ff_shipment_id ?? inv.id}/${Date.now()}-${safeName(f.name)}`
    try {
      const a = await checkTdsLetter(f, path, { ff: inv.ff_shipment_id, invoice: inv.id }, { say: (text) => setMsg({ ok: true, text }), reason: reason || undefined })
      setMsg(null)
      if (!a.ok) { setLetterBusy(false); setNotTds({ file: f, answer: a }); return }
    } catch (e) { setLetterBusy(false); setMsg({ ok: false, text: e instanceof Error ? e.message : 'The file could not be checked. Try again.' }); return }
    const up = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type, upsert: false })
    if (up.error) { setLetterBusy(false); setMsg({ ok: false, text: up.error.message }); return }
    // a freight booking keeps it on the booking; a Kinetic NVOCC invoice and one with no booking on the invoice (SQL 2910)
    const file = { p_path: path, p_name: f.name, p_size: f.size, p_type: f.type }
    const { error } = inv.ff_shipment_id ? await supabase.rpc('add_tds_letter', { p_ff: inv.ff_shipment_id, ...file }) : await supabase.rpc('add_invoice_tds_letter', { p_invoice: inv.id, ...file })
    setLetterBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: 'TDS declaration uploaded.' })
    await Promise.all([load(), reloadLetter(), reloadCheck()])
    onChanged()
  }

  const save = async (reason = '') => {
    setMsg(null); setAsk('')
    if (overWords) { setMsg({ ok: false, text: overWords }); return }
    if (!hasUtr) { setMsg({ ok: false, text: mode === 'Cash' ? 'Enter the cash receipt no.' : 'Enter the UTR / reference no.' }); return }
    if (cashWords) { setMsg({ ok: false, text: cashWords }); return }
    if (!file && !fromBank) { setMsg({ ok: false, text: 'Attach the payment advice (paste a screenshot with Ctrl+V or pick a file), or pick the bank line it came in on.' }); return }
    if (file) { const p = uploadProblem(file); if (p) { setMsg({ ok: false, text: p }); return } }
    if (!confirmed) { setMsg({ ok: false, text: 'Confirm the payment came in: pick the matching bank line or tick it by hand.' }); return }
    setBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    let path: string | null = null
    if (file) {
      path = `${tenant}/receipts/${invoice.id}/${Date.now()}-${safeName(file.name)}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false })
      if (up.error) { setBusy(false); setMsg({ ok: false, text: up.error.message }); return }
    }
    const line = lines.find((l) => l.txn_id === confirmedBy)
    const note = confirmedBy === 'hand' ? `${how === 'without' ? TDS_CUT : TDS_NONE}. Confirmed by hand.`
      : line ? `${how === 'without' ? TDS_CUT : TDS_NONE}. Matched to bank line ${fmtDate(line.date)} ${money(line.amount)}.`
      : `${how === 'without' ? TDS_CUT : TDS_NONE}.`
    const args = {
      p_invoice: invoice.id, p_on: on, p_amount: cash, p_mode: mode, p_reference: utr.trim(), p_tds: tdsSave,
      p_proof_path: path, p_proof_name: file?.name ?? null, p_note: note.slice(0, 120),
    }
    // matched to a live bank line: recorded and linked in one step (SQL 2010), so the line cannot be used twice
    const { error, ask: who } = line
      ? await payRpc('bank_record_receipt', { ...args, p_txn: line.txn_id }, reason)
      : await payRpc('record_receipt', { ...args, p_tds_cert: '' }, reason)
    setBusy(false)
    // no answer is not "not saved": the payments above are read again, and the same payment sent twice is refused (SQL 4028)
    if (error) { setMsg({ ok: false, text: /fetch|network|load failed|timed? ?out|abort/i.test(error) ? 'No answer from the server. Look at the payments recorded above before you press again.' : error }); setAsk(who); void load(); return }
    void stampPaid([invoice.id])
    setUtr(''); setFile(null); setConfirmedBy(''); setAmountTouched(false); setSame(null)
    await Promise.all([load(), reloadCheck(), reloadLetter(), loadLines()])
    onChanged()
    const { data } = await supabase.rpc('rks_tax_invoice_check', { p_invoice: invoice.id })
    const now = data as Check | null, left = now?.missing ?? [], papers = (now?.docs ?? []).map((d) => d.replace(/ pending$/, ''))
    const due = Number(now?.balance ?? 0)
    if (left.length && due > 0.005) { setMsg({ ok: true, text: `Part payment saved. ${invoice.currency} ${money(due)} is still due.` }); return }
    setMsg({ ok: true, text: left.length === 0 ? `Paid. ${!isDraft ? '' : papers.length ? `Still needed for the Tax Invoice: ${papers.join(', ')}.` : appr?.hold ? 'The Tax Invoice can be made once the proforma is approved.' : 'The Tax Invoice can be made now.'}${needLetter && !letterIn ? ' TDS declaration not received yet: upload it here when it comes.' : ''}`.trim() : `Saved. Still pending: ${left.join(', ')}.` })
  }

  const voidIt = async (id: string) => {
    setMsg(null)
    const { error } = await supabase.rpc('void_receipt', { p_id: id, p_reason: why })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setVoiding(null); setWhy(''); notPaidNow(invoice.id)
    await Promise.all([load(), reloadCheck()])
    onChanged()
  }

  const allow = async (yes: boolean) => {
    setMsg(null)
    const { error } = await supabase.rpc('rks_tax_override', { p_invoice: invoice.id, p_reason: allowWhy, p_allow: yes })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setAllowing(false); setAllowWhy('')
    await reloadCheck()
    onChanged()
    setMsg({ ok: true, text: yes ? 'Allowed. The Tax Invoice can be made; it stays on the No payment list until the payment comes in.' : 'Taken back.' })
  }

  const openFile = async (path: string) => { if (!(await openInTab(() => signedUrl(path)))) setMsg({ ok: false, text: 'The file could not be opened.' }) }

  const cur = invoice.currency
  const isDraft = (inv?.doc_kind ?? 'Proforma') === 'Proforma' && !inv?.locked_at
  const pending = [...(check?.missing ?? []), ...(check?.docs ?? [])]
  const papersAt = check?.docs?.length ? docsTabHref(docsMissingTarget({ ffId: inv?.ff_shipment_id, bookingId: inv?.booking_id, kinetic: true })) : null // where the papers are added

  const step = (n: number, done: boolean, title: string) => (
    <p className="mb-3 flex items-center gap-2.5 text-[14px] font-semibold text-heading">
      <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[12px] ${done ? 'bg-primary text-white' : 'bg-surface-2 text-muted'}`}>{done ? '✓' : n}</span>{title}
    </p>
  )

  // drawn on the page itself: inside a glass card the panel was squeezed into the card on the booking page
  return createPortal(
    <div className="fixed inset-0 z-50" data-testid="rks-paid-sidebar">
      <div className="absolute inset-0" onClick={() => askClose.current()} />
      <aside ref={panel} role="dialog" aria-modal="true" aria-label={`Paid: ${invoice.ref}`} tabIndex={-1} style={{ outline: 'none' }} className="absolute right-0 top-0 flex h-full w-full flex-col border-l border-line bg-surface shadow-none md:w-[min(900px,62vw)]" onPaste={onPaste}>
        <header className="flex items-start justify-between border-b border-line px-6 py-5 md:px-10 md:py-6">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-heading">Paid: {invoice.ref}</h3>
            <p className="mt-1 text-[13px] text-muted">{invoice.party ?? ''}</p>
          </div>
          {stamp && <PaidStamp className="ml-auto mr-4 mt-1" />}
          <button onClick={() => askClose.current()} className="flex h-11 w-11 items-center justify-center rounded-full sm:h-8 sm:w-8 text-[var(--icon)] hover:bg-surface-2" aria-label="Close"><X size={16} /></button>
        </header>

        {rows === null || !inv ? <div className="p-6 md:p-10"><Loading /></div> : (
          <div className="flex-1 space-y-8 overflow-y-auto px-6 py-6 text-sm md:px-10 md:py-8">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-btn border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-muted">Invoice total</p><p className="mt-1 font-mono text-[15px] font-bold text-heading">{cur} {money(invoice.total)}</p>{credits > 0 && <p className="mt-0.5 text-[11px] text-muted">less credit note {money(credits)}</p>}</div>
              <div className="rounded-btn border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-muted">Received + TDS</p><p className="mt-1 font-mono text-[15px] font-bold text-heading">{cur} {money(settled)}</p></div>
              <div className="rounded-btn border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-muted">Balance</p><p className={`mt-1 font-mono text-[15px] font-bold ${balance > 0.005 ? 'text-accent-coral' : 'text-primary'}`}>{cur} {money(balance)}</p></div>
            </div>

            {pending.length > 0 && (
              <p className="rounded-btn border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="paid-pending-list">
                <b>Pending for the Tax Invoice:</b> {pending.join(', ')}
                {papersAt && <a href={papersAt} className="ml-2 font-semibold underline" data-testid="paid-papers">Open the papers</a>}
              </p>
            )}

            {/* the payment is in and only the declaration is left: it is uploaded here */}
            {balance <= 0.005 && !inv.ff_shipment_id && tdsBefore > 0 && !letterIn && (
              <div className="flex flex-wrap items-center gap-2 rounded-btn border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="paid-tds-note">
                <b className="text-[13px] font-semibold">TDS declaration not received</b>
                {canRecord && <UploadButton variant="secondary" busy={letterBusy} onFile={(f) => void uploadLetter(f)} testId="paid-tds-letter-after">Upload TDS declaration</UploadButton>}
                <TdsFormatButton invoice={inv.id} />
              </div>
            )}
            {balance <= 0.005 && !(letter?.pending && inv.ff_shipment_id) && heldLetters.length > 0 && <div className="rounded-btn border border-line bg-surface-2/50 px-3 py-2 text-xs" data-testid="paid-tds-held"><p className="font-semibold text-heading">TDS declaration received</p><TdsHeld letters={heldLetters} onChanged={letterGone} /></div>}
            {balance <= 0.005 && letter?.pending && inv.ff_shipment_id && <TdsLetterStrip ff={{ id: inv.ff_shipment_id }} state={letter} onChanged={() => { void load(); void reloadLetter(); void reloadCheck(); onChanged() }} />}

            {notTds && <TdsRefused file={notTds.file} kind={notTds.answer.kind} why={notTds.answer.why ?? 'This is not the TDS declaration.'} busy={letterBusy} isAdmin={isAdmin} onAdvice={balance > 0.005 ? () => { setFile(notTds.file); setNotTds(null) } : undefined} onAnyway={(r) => void uploadLetter(notTds.file, r)} onCancel={() => setNotTds(null)} />}

            {isDraft && appr?.hold && balance > 0.005 && (
              <p className="rounded-btn border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="paid-not-approved">
                <b>{appr.request?.status === 'Waiting' ? 'This proforma is still waiting for approval.' : appr.request?.status === 'Rejected' ? 'This proforma was rejected.' : 'This proforma is not approved yet.'}</b> You can still record the payment.
              </p>
            )}

            {canRecord && balance > 0.005 && (
              <>
                <div>
                  {step(1, !!how, 'How did the customer pay?')}
                  <div className="grid grid-cols-2 gap-3">
                    <button type="button" onClick={() => { setHow('without'); setAmountTouched(false) }} data-testid="paid-without-tds"
                      className={`rounded-btn border-2 p-4 text-left outline-none focus-visible:outline-none focus-visible:border-heading ${how === 'without' ? 'border-red-500 bg-red-50 dark:bg-surface-2' : 'border-line hover:border-red-300'}`}>
                      <p className="text-[14px] font-semibold text-red-700 dark:text-red-300">{TDS_CUT}</p>
                      <p className="mt-1 text-[12px] leading-snug text-muted">Customer deducted TDS. The TDS declaration can come after the Tax Invoice.</p>
                    </button>
                    <button type="button" onClick={() => { setHow('with'); setAmountTouched(false) }} data-testid="paid-with-tds"
                      className={`rounded-btn border-2 p-4 text-left outline-none focus-visible:outline-none focus-visible:border-heading ${how === 'with' ? 'border-green-600 bg-green-50 dark:bg-surface-2' : 'border-line hover:border-green-300'}`}>
                      <p className="text-[14px] font-semibold text-green-700 dark:text-green-300">{TDS_NONE}</p>
                      <p className="mt-1 text-[12px] leading-snug text-muted">Customer paid the full invoice amount.</p>
                    </button>
                  </div>
                </div>

                {how && (
                  <div className={`rounded-btn border px-4 py-3.5 text-[13px] ${how === 'without' ? 'border-red-300 bg-red-50 text-red-900 dark:bg-surface-2 dark:text-red-200' : 'border-green-300 bg-green-50 text-green-900 dark:bg-surface-2 dark:text-green-200'}`}>
                    {how === 'without' && <div className="flex items-center justify-between gap-2">
                      <span>TDS at <select value={rate} onChange={(e) => { setRate(e.target.value); setAmountTouched(false) }} className="h-10 rounded border border-line bg-surface px-1.5 font-mono text-body sm:h-7" aria-label="TDS rate">{['0.1', '1', '2', '10'].map((x) => <option key={x} value={x}>{x}%</option>)}</select> of taxable {cur} {money(taxable)}</span>
                      <b className="font-mono">{cur} {money(tdsFull)}</b>
                    </div>}
                    <p className="mt-1">{how === 'without'
                      ? (tdsBefore > 0 ? `TDS already recorded ${cur} ${money(tdsBefore)}; cut now ${cur} ${money(tdsNow)}. ` : 'Deducted by the customer. ') + 'Their TDS declaration is due within 3 days of the Tax Invoice.'
                      : 'No TDS deducted, so no TDS certificate is needed.'}</p>
                    {roundOff !== 0 && <div className="mt-2 flex items-center justify-between gap-2" data-testid="paid-round-off"><span>Round off, taken into the TDS (now {cur} {money(tdsSave)})</span><b className="font-mono">{roundOff > 0 ? '−' : '+'} {cur} {money(Math.abs(roundOff))}</b></div>}
                    {given > 0 && <div className="mt-2 flex items-center justify-between gap-2" data-testid="paid-given"><span>Round-off, up to ₹1: the invoice is settled</span><b className="font-mono">− {cur} {money(given)}</b></div>}
                    <div className="mt-2 flex items-center justify-between border-t border-current/20 pt-2 text-[13px]"><span className="font-semibold">Amount to be received</span><b className="font-mono" data-testid="paid-to-receive">{cur} {money(r2(toReceive - roundOff - given))}</b></div>
                  </div>
                )}

                {how === 'without' && (
                  <div>
                    {step(2, letterIn, 'TDS declaration (not needed now)')}
                    {letterIn ? (
                      <div className="text-xs"><p className="text-primary">On file.</p><TdsHeld letters={heldLetters} onChanged={letterGone} /></div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <UploadButton variant="secondary" busy={letterBusy} onFile={(f) => void uploadLetter(f)} testId="paid-tds-letter">Upload TDS declaration</UploadButton>
                        <TdsFormatButton invoice={inv.id} />
                        <span className="text-muted">Our format, filled in, signed and stamped, or Form 16A: PDF, JPG or PNG. The payment and this Tax Invoice go on without it. If it is not in within 3 days of the Tax Invoice, this customer's next Tax Invoice waits.</span>
                      </div>
                    )}
                  </div>
                )}

                {how && (
                  <div>
                    {step(how === 'without' ? 3 : 2, hasAdvice && hasUtr, 'Payment advice and UTR')}
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                      <Field label={`Amount received (${cur})`} required><TextInput type="number" min="0" step="any" value={amount} onChange={(e) => { setAmount(e.target.value); setAmountTouched(true) }} aria-invalid={!!cashWords || over > 0 || undefined} aria-describedby={cashWords ? 'paid-cash-no' : over > 0 ? 'paid-over' : undefined} />{overWords && <span id="paid-over" role="alert" className="mt-1 block text-[12px] text-accent-coral" data-testid="paid-over">{overWords}</span>}{cashWords && <span id="paid-cash-no" role="alert" className="mt-1 block text-[12px] text-accent-coral" data-testid="paid-cash-no">{cashWords}</span>}</Field>
                      <Field label="Date received" required><TextInput key={dateN} type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} />{tooOld && <span className="mt-1 block text-[11px] text-amber-800 dark:text-amber-200" data-testid="paid-too-old">More than 60 days before this proforma ({fmtDate(inv.invoice_date)}). Check the date.</span>}</Field>
                      <Field label="Mode" required><Select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Field>
                      <Field label={mode === 'Cash' ? 'Cash receipt no.' : 'UTR / reference no.'} required>
                        <TextInput value={utr} onChange={(e) => setUtr(e.target.value)} maxLength={60} data-testid="paid-utr" />
                        {!fromBank && utrLine ? <span className={`mt-1 block text-[11px] ${cash > utrLine.left + 1 ? 'font-medium text-accent-coral' : 'text-muted'}`} data-testid="paid-utr-line">
                          On the bank line of {fmtDate(utrLine.date)}, {money(utrLine.amount)} from {utrLine.payee}.{utrLine.on.length > 0 ? ` ${money(utrLine.used)} is already on ${utrLine.on.join(', ')}; ${money(utrLine.left)} is left.` : ' Pick it in the list below and no payment advice is needed.'}</span>
                          : same && same.count > 0 && <span className="mt-1 block text-[12px] text-amber-800 dark:text-amber-200" data-testid="paid-same-ref">{sameRefWords(same, { invoiceId: invoice.id, party: invoice.party ?? '' })}</span>}
                        {mode === 'Bank transfer' && !fromBank && !utrLine && refLooksShort(utr) && <span className="mt-1 block text-[12px] text-amber-800 dark:text-amber-200" data-testid="paid-short-ref">A UTR usually has 12 to 22 letters and digits. Check that this is all of it.</span>}
                      </Field>
                    </div>
                    <div className="mt-3 rounded-btn border border-dashed border-line p-4 text-[13px]">
                      <input key={live.length} type="file" aria-label="Payment advice" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs" data-testid="paid-advice" />
                      <span className="mt-1 block text-muted">{file ? <span className="text-primary">Payment advice attached: {file.name}</span>
                        : fromBank ? <span className="text-primary">Not needed: the payment is matched to the bank line below. You can still attach it.</span>
                        : 'Payment advice: pick a file, or paste a screenshot with Ctrl+V. Not needed if you pick the bank line below.'}</span>
                    </div>
                    {part && r2(balance - tdsNow - cash) > 0 && <p className="mt-2 text-[11px] text-muted">This is a part payment: {cur} {money(r2(balance - tdsNow - cash))} will still be due.</p>}
                  </div>
                )}

                {how && (
                  <div>
                    {step(how === 'without' ? 4 : 3, confirmed, 'Payment confirmed')}
                    {lines.length > 0 && (
                      <div className="mb-3 space-y-1" data-testid="paid-bank-lines">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] text-muted">Money in from the live bank, not matched yet. Best match for this invoice first:</p>
                          <input type="search" value={lineQ} onChange={(e) => setLineQ(e.target.value)} placeholder="Search payee, ref, amount" aria-label="Search bank lines"
                            className="h-7 w-48 rounded-btn border border-line bg-surface px-2 text-[11.5px] text-body" />
                        </div>
                        {linesShown.map((l) => (
                          <div key={l.txn_id} className={`flex items-center justify-between gap-2 rounded-btn border px-2 py-1.5 text-xs ${confirmedBy === l.txn_id ? 'border-primary bg-surface-2' : 'border-line'}`} data-testid="paid-bank-line">
                            <span className="min-w-0">
                              <span className="block truncate">{fmtDate(l.date)} · <b className="font-mono">{money(l.amount)}</b>{l.left < l.amount - 0.005 ? <span className="text-muted"> ({money(l.left)} free)</span> : null} · {l.payee || l.description || '—'}{l.reference ? ` · Ref ${l.reference}` : ''}</span>
                              {l.confidence && <span className="block truncate text-[11px] text-muted"><b className={l.confidence === 'High' ? 'text-primary' : ''}>{l.confidence}</b>: {l.reasons}</span>}
                            </span>
                            {confirmedBy === l.txn_id ? <span className="shrink-0 text-primary">Picked</span> : <span className="flex shrink-0 gap-1.5">{l.left > balance + 1 && <Button size="sm" variant="secondary" title="This payment is for more than this invoice" onClick={() => setMany(l)} data-testid="paid-several">Several invoices</Button>}<Button size="sm" variant="secondary" onClick={() => pickLine(l)}>Pick</Button></span>}
                          </div>
                        ))}
                        {!lineNeedle && lines.length > linesShown.length && <button type="button" className="text-[11px] text-link hover:underline" onClick={() => setAllLines(true)}>Show all {lines.length} lines</button>}
                        {allLines && !lineNeedle && <button type="button" className="ml-3 text-[11px] text-link hover:underline" onClick={() => setAllLines(false)}>Show fewer</button>}
                      </div>
                    )}
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={confirmedBy === 'hand'} onChange={(e) => setConfirmedBy(e.target.checked ? 'hand' : '')} data-testid="paid-confirm-hand" />
                      {lines.length > 0 ? 'Not in the list: I checked the money is in the bank account' : 'I checked the money is in the bank account'}
                    </label>
                  </div>
                )}
              </>
            )}
            {!canRecord && balance > 0.005 && <p className="text-xs text-muted">Only Finance and Admin mark payments.</p>}

            {rows.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Payments recorded</p>
                <div className="space-y-1">
                  {rows.map((r) => (
                    <div key={r.id} className={`rounded-btn border border-line px-2.5 py-2 text-xs ${r.voided_at ? 'text-muted line-through' : ''}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span>{fmtDate(r.received_on)} · {r.mode} · <span className="font-mono">{r.reference ?? '—'}</span></span>
                        <span className="font-mono">{money(Number(r.amount))}{Number(r.tds_amount) ? <span className="ml-1 text-red-700 dark:text-red-300">+ TDS {money(Number(r.tds_amount))}</span> : null}</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-muted">
                        <span>{r.proof_path ? <button className="text-link hover:underline" onClick={() => void openFile(r.proof_path as string)}>Payment advice</button> : 'No payment advice'}{r.created_by_name ? ` · ${r.created_by_name}` : ''}{Number(r.round_off) > 0 ? ` · Round-off ${money(Number(r.round_off))}` : ''}{r.check_reason && <span className="block">Reason: {r.check_reason}</span>}</span>
                        {r.voided_at ? <span className="no-underline">Voided: {r.void_reason}</span> : isAdmin && (voiding === r.id ? (
                          <span className="flex items-center gap-1"><TextInput aria-label="Reason for voiding" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason" /><Button size="sm" onClick={() => void voidIt(r.id)}>Void</Button></span>
                        ) : <button className="text-link hover:underline" onClick={() => { setVoiding(r.id); setWhy('') }}>Void</button>)}
                      </div>
                      {!r.voided_at && <ZohoPayButton invoiceId={invoice.id} receiptId={r.id} isAdmin={isAdmin} />}
                      <HistoryFold table="invoice_receipts" recordId={r.id} className="mt-1 no-underline" />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {isAdmin && isDraft && (pending.length > 0 || check?.override) && (
              <div className="rounded-btn border border-line p-4 text-[13px]" data-testid="paid-admin-override">
                <p className="font-semibold text-heading">Admin: Tax Invoice without these</p>
                {check?.override ? (
                  <p className="mt-1">Allowed by {check.override.by ?? 'Admin'} on {fmtDate(check.override.at)}: {check.override.reason}. <button className="text-link hover:underline" onClick={() => void allow(false)}>Take back</button></p>
                ) : allowing ? (
                  <div className="mt-2 flex items-center gap-2"><TextInput aria-label="Reason for allowing it" value={allowWhy} onChange={(e) => setAllowWhy(e.target.value)} placeholder="Reason" maxLength={200} /><Button size="sm" onClick={() => void allow(true)}>Allow</Button></div>
                ) : (
                  <p className="mt-1 text-muted">It will still show on the No payment list. <button className="text-link hover:underline" onClick={() => setAllowing(true)}>Make Tax Invoice anyway</button></p>
                )}
              </div>
            )}

            {msg && !(canRecord && balance > 0.005 && how) && <p className={`text-xs ${msg.ok ? 'text-primary' : 'text-accent-coral'}`} data-testid="paid-msg">{msg.text}</p>}
          </div>
        )}

        {canRecord && balance > 0.005 && how && (
          <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-6 py-4 md:px-10 md:py-5">
            {ask && msg ? <div className="mr-auto min-w-0 basis-full"><PayReason text={msg.text} ask={ask} isAdmin={isAdmin} onGo={(w) => save(w)} onCancel={() => { setAsk(''); setMsg(null) }} /></div>
              : msg ? <span role="status" className={`mr-auto text-[12.5px] ${msg.ok ? 'text-primary' : 'font-medium text-accent-coral'}`} data-testid="paid-msg">{msg.text}</span> : <span className="mr-auto text-[12px] text-muted">{canPaid ? '' : overWords || (stepsLeft.length ? `Still needed: ${stepsLeft.join(', ')}.` : part ? `Part payment: ${cur} ${money(r2(balance - tdsSave - cash))} will still be due.` : '')}</span>}
            <Button size="sm" variant="secondary" disabled={busy || over > 0} className="disabled:opacity-50" title={over > 0 ? 'Correct the amount first' : pendingSaves ? 'Save this payment; the job stays pending until the rest comes in' : 'Says what is still needed; closes if nothing was entered'} onClick={savePending} data-testid="paid-pending">{part ? 'Save part payment' : 'Pending'}</Button>
            <Button size="sm" disabled={busy || !canPaid} className={`${PAID_GREEN} disabled:opacity-50`} onClick={() => void save()} data-testid="paid-paid">{busy ? 'Saving…' : 'Paid'}</Button>
          </footer>
        )}
      </aside>
      {many && <Suspense fallback={null}><BankMatchPanel several preTick={invoice.id} isAdmin={isAdmin} m={{ left: many.left, links: [], suggestions: [] }}
        line={{ txn_id: many.txn_id, date: many.date, amount: many.amount, direction: 'in', payee: many.payee, description: many.description, reference: many.reference, currency: invoice.currency || 'INR' }}
        onClose={() => setMany(null)} onChanged={() => { void load(); void reloadCheck(); void reloadLetter(); void supabase.rpc('bank_lines_for_invoice', { p_invoice: invoice.id }).then(({ data }) => { const ls = ((data as { lines?: BankLine[] } | null)?.lines) ?? []; setLines(ls); setMany((c) => (c ? ls.find((x) => x.txn_id === c.txn_id) ?? { ...c, left: 0 } : c)) }); onChanged() }} /></Suspense>}
    </div>, document.body)
}
