import { useCallback, useEffect, useMemo, useState, type ClipboardEvent } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { uploadProblem } from '../../lib/uploadRules'
import { balanceOf, settledOf, type ReceiptLike } from '../../lib/receipts'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { signedUrl } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { useTdsLetter } from './TdsLetterStrip'
import type { ReceiptInvoice } from './ReceiptsDialog'

/**
 * RKS "Paid" sidebar (SQL 1611, Ameya 19 Dec 2026, mockup v2 approved). Opens from Paid on the invoice, on the booking's invoice list,
 * on the Invoicing list and in the reports. Two ways to be paid:
 *  - Paid without TDS (red): the customer cut 2% TDS on the taxable amount. Their TDS declaration must be on the booking before the draft
 *    counts as paid and before a Tax Invoice can be made.
 *  - Paid with TDS (green): the customer paid the whole amount, TDS included.
 * Either way the payment needs the UTR (cash: the cash receipt no.), the payment advice (paste a screenshot with Ctrl+V or pick a file) and a
 * confirmation that the money came in (pick the matching bank line, or tick it by hand). Paid records it; Pending saves what is there and
 * leaves the job on the pending lists. The database (1611) refuses a receipt with no UTR or no payment advice, and refuses the Tax Invoice
 * while anything is missing, unless an Admin allows it with a reason (it then still shows on the No payment / No TDS declaration lists).
 */
interface Receipt extends ReceiptLike {
  id: string; received_on: string; currency: string; mode: string; reference: string | null
  proof_path: string | null; proof_name: string | null; note: string | null; created_by_name: string | null; void_reason: string | null
  tds_auto?: boolean | null
}
interface InvRow { id: string; subtotal: number | null; currency: string | null; doc_kind: string | null; ff_shipment_id: string | null; locked_at: string | null }
interface Check { missing: string[]; docs: string[]; balance: number; tds_cut: boolean; letter_in: boolean; override: { at: string; by: string | null; reason: string | null } | null }
interface BankLine { zoho_txn_id: string; txn_date: string | null; amount: number; reference: string | null; payee: string | null; description: string | null }

const MODES = ['Bank transfer', 'UPI', 'Cheque', 'Cash', 'Other']
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const r2 = (v: number) => Math.round(v * 100) / 100

/** The list of what a draft still needs before its Tax Invoice, as one line (used for the hover on a grey Create Tax Invoice). */
export function pendingLine(c: Check | null | undefined): string {
  if (!c) return ''
  return [...(c.missing ?? []), ...(c.docs ?? [])].join(', ')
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
export const PAID_GREEN = '!border-green-600 !bg-green-600 !text-white hover:!bg-green-700 hover:!border-green-700 font-semibold'

export function RksPaidSidebar({ invoice, onClose, onChanged }: { invoice: ReceiptInvoice; onClose: () => void; onChanged: () => void }) {
  const user = useCurrentUser()
  const isAdmin = String(user?.role ?? '') === 'admin'
  const access = useAccess()
  const canRecord = access.can('acc.receipts.use')
  const [inv, setInv] = useState<InvRow | null>(null)
  const [rows, setRows] = useState<Receipt[] | null>(null)
  const { check, reload: reloadCheck } = useRksTaxCheck(invoice.id)
  const { state: letter, reload: reloadLetter } = useTdsLetter(inv?.ff_shipment_id ?? null, null)

  const [how, setHow] = useState<'without' | 'with' | null>(null)
  const [rate, setRate] = useState('2')
  const [amount, setAmount] = useState('')
  const [amountTouched, setAmountTouched] = useState(false)
  const [on, setOn] = useState(todayIst())
  const [mode, setMode] = useState('Bank transfer')
  const [utr, setUtr] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [confirmedBy, setConfirmedBy] = useState<'' | 'hand' | string>('')
  const [lines, setLines] = useState<BankLine[]>([])
  const [dupes, setDupes] = useState(0)
  const [busy, setBusy] = useState(false)
  const [letterBusy, setLetterBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const [allowWhy, setAllowWhy] = useState('')
  const [allowing, setAllowing] = useState(false)

  const load = useCallback(async () => {
    const [{ data: i }, { data: r }] = await Promise.all([
      supabase.from('invoices').select('id, subtotal, currency, doc_kind, ff_shipment_id, locked_at').eq('id', invoice.id).maybeSingle(),
      supabase.from('invoice_receipts').select('id, received_on, amount, tds_amount, tds_auto, currency, mode, reference, proof_path, proof_name, note, created_by_name, voided_at, void_reason').eq('invoice_id', invoice.id).order('received_on').order('created_at'),
    ])
    setInv((i as InvRow | null) ?? null)
    setRows((r as Receipt[]) ?? [])
  }, [invoice.id])
  useEffect(() => { void load() }, [load])

  // Escape closes the sidebar
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])

  const live = useMemo(() => (rows ?? []).filter((r) => !r.voided_at), [rows])
  const balance = balanceOf(invoice.total, rows ?? [])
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
  const full = Math.abs(cash + tdsNow - balance) < 0.01
  const letterIn = letter?.cut ? !letter.pending : (!!check?.letter_in || !!letter?.letter)
  const needLetter = how === 'without' && tdsNow > 0
  const hasAdvice = !!file
  const hasUtr = utr.trim().length > 0
  const confirmed = confirmedBy !== ''
  const canPaid = canRecord && !!how && cash > 0 && full && hasUtr && hasAdvice && confirmed && (!needLetter || letterIn)
  // Pending saves the payment only when it is confirmed (then only the TDS declaration can be left); otherwise it just closes and nothing is saved
  const pendingSaves = canRecord && !!how && cash > 0 && hasUtr && hasAdvice && confirmed

  // amount-matching suggestions: unmatched bank credits (from Zoho) for about the amount to be received
  useEffect(() => {
    if (!how || toReceive <= 0) { setLines([]); return }
    let live = true
    void supabase.from('zoho_bank_lines').select('zoho_txn_id, txn_date, amount, reference, payee, description').eq('status', 'Unmatched')
      .gte('amount', toReceive - 1).lte('amount', toReceive + 1).order('txn_date', { ascending: false }).limit(5)
      .then(({ data, error }) => { if (live) setLines(error ? [] : ((data as BankLine[]) ?? [])) })
    return () => { live = false }
  }, [how, toReceive])

  // has this UTR already been used? (fine when one transfer paid several invoices)
  useEffect(() => {
    const ref = utr.trim()
    if (ref.length < 4) { setDupes(0); return }
    let live = true
    const t = setTimeout(() => {
      void supabase.from('invoice_receipts').select('id', { count: 'exact', head: true }).eq('reference', ref).is('voided_at', null)
        .then(({ count }) => { if (live) setDupes(count ?? 0) })
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [utr])

  const onPaste = (e: ClipboardEvent) => {
    const item = Array.from(e.clipboardData.items).find((i) => i.kind === 'file' && /^image\/(png|jpe?g)$/.test(i.type))
    const blob = item?.getAsFile()
    if (!blob) return
    e.preventDefault()
    setFile(new File([blob], `payment-advice-${Date.now()}.${blob.type === 'image/png' ? 'png' : 'jpg'}`, { type: blob.type }))
  }

  const pickLine = (l: BankLine) => {
    setConfirmedBy(l.zoho_txn_id)
    if (l.txn_date) setOn(l.txn_date)
    setAmount(String(l.amount)); setAmountTouched(true)
    if (!utr.trim() && l.reference) setUtr(l.reference.slice(0, 60))
  }

  const uploadLetter = async (f: File | null) => {
    if (!f || !inv?.ff_shipment_id) return
    setMsg(null)
    const p = uploadProblem(f); if (p) { setMsg({ ok: false, text: p }); return }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(f.type)) { setMsg({ ok: false, text: 'Only PDF, JPG or PNG files can be uploaded.' }); return }
    setLetterBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    const path = `${tenant}/receipts/tds-letters/${inv.ff_shipment_id}/${Date.now()}-${safeName(f.name)}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type, upsert: false })
    if (up.error) { setLetterBusy(false); setMsg({ ok: false, text: up.error.message }); return }
    const { error } = await supabase.rpc('add_tds_letter', { p_ff: inv.ff_shipment_id, p_path: path, p_name: f.name, p_size: f.size, p_type: f.type })
    setLetterBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: 'TDS declaration uploaded.' })
    await Promise.all([reloadLetter(), reloadCheck()])
    onChanged()
  }

  const save = async (asPaid: boolean) => {
    setMsg(null)
    if (!hasUtr) { setMsg({ ok: false, text: mode === 'Cash' ? 'Enter the cash receipt no.' : 'Enter the UTR / reference no.' }); return }
    if (!file) { setMsg({ ok: false, text: 'Attach the payment advice: paste a screenshot (Ctrl+V) or pick a PDF, JPG or PNG.' }); return }
    const p = uploadProblem(file); if (p) { setMsg({ ok: false, text: p }); return }
    if (!confirmed) { setMsg({ ok: false, text: 'Confirm the payment came in: pick the matching bank line or tick it by hand.' }); return }
    if (asPaid && needLetter && !letterIn) { setMsg({ ok: false, text: 'Upload the TDS declaration first, or press Pending.' }); return }
    setBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    const path = `${tenant}/receipts/${invoice.id}/${Date.now()}-${safeName(file.name)}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false })
    if (up.error) { setBusy(false); setMsg({ ok: false, text: up.error.message }); return }
    const line = lines.find((l) => l.zoho_txn_id === confirmedBy)
    const note = confirmedBy === 'hand' ? `${how === 'without' ? 'Paid without TDS' : 'Paid with TDS'}. Confirmed by hand.`
      : line ? `${how === 'without' ? 'Paid without TDS' : 'Paid with TDS'}. Matched to bank line ${fmtDate(line.txn_date ?? '')} ${money(line.amount)}.`
      : `${how === 'without' ? 'Paid without TDS' : 'Paid with TDS'}.`
    const { error } = await supabase.rpc('record_receipt', {
      p_invoice: invoice.id, p_on: on, p_amount: cash, p_mode: mode, p_reference: utr.trim(), p_tds: r2(tdsNow), p_tds_cert: '',
      p_proof_path: path, p_proof_name: file.name, p_note: note.slice(0, 120),
    })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setUtr(''); setFile(null); setConfirmedBy(''); setAmountTouched(false); setDupes(0)
    await Promise.all([load(), reloadCheck(), reloadLetter()])
    onChanged()
    const { data } = await supabase.rpc('rks_tax_invoice_check', { p_invoice: invoice.id })
    const left = ((data as Check | null)?.missing ?? [])
    setMsg({ ok: true, text: left.length === 0 ? 'Paid. The Tax Invoice can be made now.' : `Saved. Still pending: ${left.join(', ')}.` })
  }

  const voidIt = async (id: string) => {
    setMsg(null)
    const { error } = await supabase.rpc('void_receipt', { p_id: id, p_reason: why })
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setVoiding(null); setWhy('')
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
    setMsg({ ok: true, text: yes ? 'Allowed. The Tax Invoice can be made; it stays on the No payment / No TDS declaration lists until those come in.' : 'Taken back.' })
  }

  const openFile = async (path: string) => { if (!(await openInTab(() => signedUrl(path)))) setMsg({ ok: false, text: 'The file could not be opened.' }) }

  const cur = invoice.currency
  const isDraft = (inv?.doc_kind ?? 'Proforma') === 'Proforma' && !inv?.locked_at
  const pending = [...(check?.missing ?? []), ...(check?.docs ?? [])]

  const step = (n: number, done: boolean, title: string) => (
    <p className="mb-3 flex items-center gap-2.5 text-[14px] font-semibold text-heading">
      <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[12px] ${done ? 'bg-primary text-white' : 'bg-surface-2 text-muted'}`}>{done ? '✓' : n}</span>{title}
    </p>
  )

  return (
    <div className="fixed inset-0 z-50" data-testid="rks-paid-sidebar">
      <div className="absolute inset-0" onClick={onClose} />
      <aside className="absolute right-0 top-0 flex h-full w-full flex-col border-l border-line bg-surface shadow-none md:w-[min(900px,62vw)]" onPaste={onPaste}>
        <header className="flex items-start justify-between border-b border-line px-6 py-5 md:px-10 md:py-6">
          <div>
            <h3 className="text-lg font-semibold text-heading">Paid: {invoice.ref}</h3>
            <p className="mt-1 text-[13px] text-muted">{invoice.party ?? ''}</p>
          </div>
          <button onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--icon)] hover:bg-surface-2" aria-label="Close"><X size={16} /></button>
        </header>

        {rows === null || !inv ? <div className="p-6 md:p-10"><Loading /></div> : (
          <div className="flex-1 space-y-8 overflow-y-auto px-6 py-6 text-sm md:px-10 md:py-8">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-btn border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-muted">Invoice total</p><p className="mt-1 font-mono text-[15px] font-bold text-heading">{cur} {money(invoice.total)}</p></div>
              <div className="rounded-btn border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-muted">Received + TDS</p><p className="mt-1 font-mono text-[15px] font-bold text-heading">{cur} {money(settled)}</p></div>
              <div className="rounded-btn border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-muted">Balance</p><p className={`mt-1 font-mono text-[15px] font-bold ${balance > 0.005 ? 'text-accent-coral' : 'text-primary'}`}>{cur} {money(balance)}</p></div>
            </div>

            {pending.length > 0 && (
              <p className="rounded-btn border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="paid-pending-list">
                <b>Pending for the Tax Invoice:</b> {pending.join(', ')}
              </p>
            )}

            {canRecord && balance > 0.005 && (
              <>
                <div>
                  {step(1, !!how, 'How did the customer pay?')}
                  <div className="grid grid-cols-2 gap-3">
                    <button type="button" onClick={() => { setHow('without'); setAmountTouched(false) }} data-testid="paid-without-tds"
                      className={`rounded-btn border-2 p-4 text-left outline-none focus-visible:outline-none focus-visible:border-heading ${how === 'without' ? 'border-red-500 bg-red-50 dark:bg-surface-2' : 'border-line hover:border-red-300'}`}>
                      <p className="text-[14px] font-semibold text-red-700 dark:text-red-300">Paid without TDS</p>
                      <p className="mt-1 text-[12px] leading-snug text-muted">Customer cut TDS. Needs their TDS declaration.</p>
                    </button>
                    <button type="button" onClick={() => { setHow('with'); setAmountTouched(false) }} data-testid="paid-with-tds"
                      className={`rounded-btn border-2 p-4 text-left outline-none focus-visible:outline-none focus-visible:border-heading ${how === 'with' ? 'border-green-600 bg-green-50 dark:bg-surface-2' : 'border-line hover:border-green-300'}`}>
                      <p className="text-[14px] font-semibold text-green-700 dark:text-green-300">Paid with TDS</p>
                      <p className="mt-1 text-[12px] leading-snug text-muted">Customer paid the full amount.</p>
                    </button>
                  </div>
                </div>

                {how && (
                  <div className={`rounded-btn border px-4 py-3.5 text-[13px] ${how === 'without' ? 'border-red-300 bg-red-50 text-red-900 dark:bg-surface-2 dark:text-red-200' : 'border-green-300 bg-green-50 text-green-900 dark:bg-surface-2 dark:text-green-200'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span>TDS at <input type="number" min="0" max="10" step="0.1" value={rate} onChange={(e) => { setRate(e.target.value); setAmountTouched(false) }} className="w-12 rounded border border-line bg-surface px-1 text-right font-mono text-body" aria-label="TDS rate" />% of taxable {cur} {money(taxable)}</span>
                      <b className="font-mono">{cur} {money(tdsFull)}</b>
                    </div>
                    <p className="mt-1">{how === 'without'
                      ? (tdsBefore > 0 ? `TDS already recorded ${cur} ${money(tdsBefore)}; cut now ${cur} ${money(tdsNow)}. ` : 'Cut by the customer. ') + 'A TDS certificate (declaration) is needed.'
                      : 'Included in the payment. No TDS declaration needed.'}</p>
                    <div className="mt-2 flex items-center justify-between border-t border-current/20 pt-2 text-[13px]"><span className="font-semibold">Amount to be received</span><b className="font-mono" data-testid="paid-to-receive">{cur} {money(toReceive)}</b></div>
                  </div>
                )}

                {how === 'without' && (
                  <div>
                    {step(2, letterIn, 'TDS declaration')}
                    {letterIn ? (
                      <p className="text-xs text-primary">On file{letter?.letter?.at ? ` since ${fmtDate(letter.letter.at)}` : ''}.{letter?.letter?.path && <button className="ml-2 text-link hover:underline" onClick={() => void openFile(letter.letter?.path as string)}>View</button>}</p>
                    ) : inv.ff_shipment_id ? (
                      <label className="inline-flex items-center gap-2 text-xs">
                        <Button size="sm" variant="secondary" disabled={letterBusy} className="pointer-events-none disabled:opacity-50">{letterBusy ? 'Uploading…' : 'Upload TDS declaration'}</Button>
                        <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" disabled={letterBusy} onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; void uploadLetter(f) }} data-testid="paid-tds-letter" />
                        <span className="text-muted">Or press Pending and add it later.</span>
                      </label>
                    ) : <p className="text-xs text-muted">This invoice is not on a booking, so the declaration cannot be filed here.</p>}
                  </div>
                )}

                {how && (
                  <div>
                    {step(how === 'without' ? 3 : 2, hasAdvice && hasUtr, 'Payment advice and UTR')}
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                      <Field label={`Amount received (${cur})`} required><TextInput type="number" min="0" step="any" value={amount} onChange={(e) => { setAmount(e.target.value); setAmountTouched(true) }} /></Field>
                      <Field label="Date received" required><TextInput type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
                      <Field label="Mode" required><Select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Field>
                      <Field label={mode === 'Cash' ? 'Cash receipt no.' : 'UTR / reference no.'} required>
                        <TextInput value={utr} onChange={(e) => setUtr(e.target.value)} maxLength={60} data-testid="paid-utr" />
                        {dupes > 0 && <span className="mt-1 block text-[11px] text-amber-800">Already on {dupes} other receipt{dupes === 1 ? '' : 's'}. Fine if one transfer paid several invoices.</span>}
                      </Field>
                    </div>
                    <div className="mt-3 rounded-btn border border-dashed border-line p-4 text-[13px]">
                      <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs" data-testid="paid-advice" />
                      <span className="mt-1 block text-muted">{file ? <span className="text-primary">Payment advice attached: {file.name}</span> : 'Payment advice: pick a file, or paste a screenshot with Ctrl+V.'}</span>
                    </div>
                    {cash > 0 && !full && <p className="mt-2 text-[11px] text-muted">This is a part payment: {cur} {money(r2(balance - tdsNow - cash))} will still be due.</p>}
                  </div>
                )}

                {how && (
                  <div>
                    {step(how === 'without' ? 4 : 3, confirmed, 'Payment confirmed')}
                    {lines.length > 0 && (
                      <div className="mb-2 space-y-1">
                        <p className="text-[11px] text-muted">Bank credits for about {cur} {money(toReceive)}:</p>
                        {lines.map((l) => (
                          <div key={l.zoho_txn_id} className={`flex items-center justify-between gap-2 rounded-btn border px-2 py-1.5 text-xs ${confirmedBy === l.zoho_txn_id ? 'border-primary bg-surface-2' : 'border-line'}`}>
                            <span className="min-w-0 truncate">{fmtDate(l.txn_date ?? '')} · <b className="font-mono">{money(l.amount)}</b> · {l.payee || l.reference || l.description || '—'}</span>
                            {confirmedBy === l.zoho_txn_id ? <span className="text-primary">Confirmed</span> : <Button size="sm" variant="secondary" onClick={() => pickLine(l)}>Confirm</Button>}
                          </div>
                        ))}
                      </div>
                    )}
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={confirmedBy === 'hand'} onChange={(e) => setConfirmedBy(e.target.checked ? 'hand' : '')} data-testid="paid-confirm-hand" />
                      I checked the money is in the bank account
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
                        <span>{r.proof_path ? <button className="text-link hover:underline" onClick={() => void openFile(r.proof_path as string)}>Payment advice</button> : 'No payment advice'}{r.created_by_name ? ` · ${r.created_by_name}` : ''}</span>
                        {r.voided_at ? <span className="no-underline">Voided: {r.void_reason}</span> : isAdmin && (voiding === r.id ? (
                          <span className="flex items-center gap-1"><TextInput value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason" /><Button size="sm" onClick={() => void voidIt(r.id)}>Void</Button></span>
                        ) : <button className="text-link hover:underline" onClick={() => { setVoiding(r.id); setWhy('') }}>Void</button>)}
                      </div>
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
                  <div className="mt-2 flex items-center gap-2"><TextInput value={allowWhy} onChange={(e) => setAllowWhy(e.target.value)} placeholder="Reason" maxLength={200} /><Button size="sm" onClick={() => void allow(true)}>Allow</Button></div>
                ) : (
                  <p className="mt-1 text-muted">It will still show on the No payment / No TDS declaration lists. <button className="text-link hover:underline" onClick={() => setAllowing(true)}>Make Tax Invoice anyway</button></p>
                )}
              </div>
            )}

            {msg && <p className={`text-xs ${msg.ok ? 'text-primary' : 'text-accent-coral'}`} data-testid="paid-msg">{msg.text}</p>}
          </div>
        )}

        {canRecord && balance > 0.005 && how && (
          <footer className="flex items-center justify-end gap-3 border-t border-line px-6 py-4 md:px-10 md:py-5">
            <span className="mr-auto text-[12px] text-muted">{!canPaid ? (needLetter && !letterIn ? 'Paid needs the TDS declaration.' : !full && cash > 0 ? 'Part payment: use Pending.' : 'Paid needs every step.') : ''}</span>
            <Button size="sm" variant="secondary" disabled={busy} className="disabled:opacity-50" title={pendingSaves ? 'Save this payment; the job stays pending until the rest comes in' : 'Close without saving; the job stays pending'} onClick={() => { if (pendingSaves) void save(false); else onClose() }} data-testid="paid-pending">Pending</Button>
            <Button size="sm" disabled={busy || !canPaid} className={`${PAID_GREEN} disabled:opacity-50`} onClick={() => void save(true)} data-testid="paid-paid">{busy ? 'Saving…' : 'Paid'}</Button>
          </footer>
        )}
      </aside>
    </div>
  )
}
