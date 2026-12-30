import { useCallback, useEffect, useState, type ClipboardEvent } from 'react'
import { useAccess } from '../../lib/access'
import { Modal } from '../ui/Modal'
import { payRpc } from '../../lib/payRpc'
import { PayReason } from './PayReason'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { uploadProblem } from '../../lib/uploadRules'
import { balanceOf, settledOf, type ReceiptLike } from '../../lib/receipts'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { signedUrl } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { useCompanyKind } from '../../lib/company'
import { RksPaidSidebar } from './RksPaidSidebar'

/**
 * Receipts on one Tax Invoice (E1.5). Finance records each receipt (part-payments allowed): date, amount, mode, reference, the TDS amount
 * and certificate reference, and a proof file. The balance shown is the invoice total less cash and TDS received. The database refuses a
 * receipt that is dated in the future, before the invoice, or larger than the balance; this screen only explains it. Admin can void one.
 * 1520 (change 2, 19 Dec 2026): receipts can also go on a Proforma. When cash is entered with no TDS and the rest is about the TDS rate on the
 * taxable amount (party's TDS section, +/- Rs 10), the database records the rest as "TDS deducted"; this screen shows that before saving.
 * The customer's TDS declaration is not needed for it (SQL 3220); it is due 3 days after the Tax Invoice (SQL 4056).
 * 1610 (RKS, 19 Dec 2026): on RKS this is "Mark paid". The amount starts at the balance, a bank or UPI payment needs the UTR and the
 * payment advice (a screenshot can be pasted with Ctrl+V), and a UTR already used on another receipt is shown (fine when one transfer paid
 * several invoices). Kinetic and Fedrex keep the screen as it was.
 */
export interface ReceiptInvoice {
  id: string; ref: string; currency: string; total: number; party: string | null
  /** What the customer reported with Pay now on the portal (SQL 3800): the UTR, date and payment advice are filled in from it, still to be checked. */
  told?: { on: string | null; amount: number | null; reference: string | null; proof: string | null }
}
interface Receipt extends ReceiptLike {
  id: string; received_on: string; currency: string; mode: string; reference: string | null; tds_cert_ref: string | null
  proof_path: string | null; proof_name: string | null; note: string | null; created_by_name: string | null; void_reason: string | null; voided_by_name: string | null
  tds_auto?: boolean | null
}
/** What tds_short_check (SQL 1520) says about the rest left unpaid after this cash. */
interface TdsHint { short: number; section: string; taxable: number; match_rate: number | null; tds: number | null; expected: { rate: number; tds: number }[] }
const MODES = ['Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other']
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** 1611 (RKS, 19 Dec 2026): on RKS every Paid / Receipts button opens the Paid sidebar (with or without TDS); other companies keep this dialog.
    Kinetic too from 21 Dec (Siddharth: match RKS). Needs SQL 2600 on the database first, or the sidebar's saves are refused at Kinetic. */
export function ReceiptsDialog(props: { invoice: ReceiptInvoice; onClose: () => void; onChanged: () => void }) {
  return useCompanyKind() !== 'fedrex' ? <RksPaidSidebar {...props} /> : <ReceiptsModal {...props} />
}

function ReceiptsModal({ invoice, onClose, onChanged }: { invoice: ReceiptInvoice; onClose: () => void; onChanged: () => void }) {
  const user = useCurrentUser()
  const role = String(user?.role ?? '')
  const access = useAccess()
  const canRecord = access.can('acc.receipts.use')
  const isAdmin = role === 'admin'
  const rks = useCompanyKind() === 'rks'
  const [rows, setRows] = useState<Receipt[] | null>(null)
  const [on, setOn] = useState(todayIst())
  const [amount, setAmount] = useState('')
  const [mode, setMode] = useState('Bank transfer')
  const [reference, setReference] = useState('')
  const [tds, setTds] = useState('')
  const [tdsCert, setTdsCert] = useState('')
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [ask, setAsk] = useState<'' | 'anyone' | 'admin'>('') // SQL 3302: the payment was stopped, a reason passes it
  const [voiding, setVoiding] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const [hint, setHint] = useState<TdsHint | null>(null)
  const [dupes, setDupes] = useState<number>(0)
  const [prefilled, setPrefilled] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('invoice_receipts').select('id, received_on, amount, tds_amount, round_off, tds_auto, currency, mode, reference, tds_cert_ref, proof_path, proof_name, note, created_by_name, voided_at, void_reason, voided_by_name').eq('invoice_id', invoice.id).order('received_on').order('created_at')
    setRows((data as Receipt[]) ?? [])
  }, [invoice.id])
  useEffect(() => { void load() }, [load])

  const balance = balanceOf(invoice.total, rows ?? [])
  const settled = settledOf(rows ?? [])

  // RKS: start the amount at the balance once the receipts have loaded, so a full payment is one click
  useEffect(() => {
    if (!rks || prefilled || rows === null) return
    setPrefilled(true)
    if (balance > 0.005) setAmount(String(balance))
  }, [rks, prefilled, rows, balance])

  // RKS: has this UTR already been used on another receipt? (allowed: one transfer can pay several invoices)
  useEffect(() => {
    const ref = reference.trim()
    if (!rks || ref.length < 4) { setDupes(0); return }
    let live = true
    const t = setTimeout(() => {
      void supabase.from('invoice_receipts').select('id', { count: 'exact', head: true }).eq('reference', ref).is('voided_at', null)
        .then(({ count }) => { if (live) setDupes(count ?? 0) })
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [rks, reference])

  const needsAdvice = rks && Number(amount || 0) > 0 && mode !== 'Cash'
  const fullPay = Math.abs(Number(amount || 0) + Number(tds || 0) - balance) < 0.005

  // RKS: a payment advice screenshot pasted anywhere in the form becomes the proof file
  const onPaste = (e: ClipboardEvent) => {
    if (!rks) return
    const item = Array.from(e.clipboardData.items).find((i) => i.kind === 'file' && /^image\/(png|jpe?g)$/.test(i.type))
    const blob = item?.getAsFile()
    if (!blob) return
    e.preventDefault()
    const ext = blob.type === 'image/png' ? 'png' : 'jpg'
    setFile(new File([blob], `payment-advice-${Date.now()}.${ext}`, { type: blob.type }))
  }

  // 1520: with cash typed and no TDS, ask the database whether the rest counts as TDS (same rule record_receipt uses)
  useEffect(() => {
    const cash = Number(amount || 0)
    if (!cash || Number(tds || 0) || cash >= balance - 0.005) { setHint(null); return }
    let live = true
    const t = setTimeout(() => {
      void supabase.rpc('tds_short_check', { p_invoice: invoice.id, p_cash: cash }).then(({ data }) => { if (live) setHint((data as TdsHint | null) ?? null) })
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [amount, tds, balance, invoice.id])

  const record = async (reason = '') => {
    setMsg(''); setAsk('')
    if (file) { const p = uploadProblem(file); if (p) { setMsg(p); return } }
    if (needsAdvice && !reference.trim()) { setMsg('Enter the UTR / reference no. of the payment.'); return }
    if (needsAdvice && !file) { setMsg('Attach the payment advice: paste a screenshot (Ctrl+V) or pick a PDF, JPG or PNG.'); return }
    const paying = rks && fullPay
    setBusy(true)
    let path: string | null = null
    if (file) {
      const tenant = useAuthStore.getState().activeCompanyId
      path = `${tenant}/receipts/${invoice.id}/${Date.now()}-${safeName(file.name)}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false })
      if (up.error) { setBusy(false); setMsg(up.error.message); return }
    }
    const { data: res, error, ask: who } = await payRpc('record_receipt', { p_invoice: invoice.id, p_on: on, p_amount: Number(amount || 0), p_mode: mode, p_reference: reference, p_tds: Number(tds || 0), p_tds_cert: tdsCert, p_proof_path: path, p_proof_name: file?.name ?? null, p_note: note }, reason)
    setBusy(false)
    if (error) { setMsg(error); setAsk(who); return }
    setAmount(''); setReference(''); setTds(''); setTdsCert(''); setNote(''); setFile(null); setDupes(0)
    await load()
    onChanged()
    const r = (res ?? {}) as { tds?: number; tds_auto?: boolean; tds_letter_pending?: boolean }
    setMsg(r.tds_auto ? `Receipt recorded. The rest, ${invoice.currency} ${money(Number(r.tds))}, was recorded as TDS deducted.${r.tds_letter_pending ? ' TDS declaration not received yet: upload it on the booking when it comes.' : ''}`
      : r.tds_letter_pending ? 'Receipt recorded. TDS deducted: TDS declaration not received yet.' : paying ? 'Marked paid.' : 'Receipt recorded.')
  }

  const voidIt = async (id: string) => {
    setMsg('')
    const { error } = await supabase.rpc('void_receipt', { p_id: id, p_reason: why })
    if (error) { setMsg(error.message); return }
    setVoiding(null); setWhy('')
    await load()
    onChanged()
  }

  const open = async (path: string) => {
    const ok = await openInTab(() => signedUrl(path))
    if (!ok) setMsg('The proof file could not be opened.')
  }

  return (
    <Modal open onClose={onClose} wide title={rks ? `Payment: ${invoice.ref}` : `Receipts: ${invoice.ref}`} subtitle={`${invoice.party ?? ''} · invoice total ${invoice.currency} ${money(invoice.total)}`}>
      {rows === null ? <Loading /> : (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-btn border border-line p-3"><p className="text-[11px] uppercase text-muted">Invoice total</p><p className="font-mono font-bold text-heading">{invoice.currency} {money(invoice.total)}</p></div>
            <div className="rounded-btn border border-line p-3"><p className="text-[11px] uppercase text-muted">Cash and TDS received</p><p className="font-mono font-bold text-heading">{invoice.currency} {money(settled)}</p></div>
            <div className="rounded-btn border border-line p-3"><p className="text-[11px] uppercase text-muted">Balance due</p><p className={`font-mono font-bold ${balance > 0 ? 'text-accent-coral' : 'text-primary'}`}>{invoice.currency} {money(balance)}</p></div>
          </div>

          {rows.length === 0 ? <p className="text-xs text-muted">No receipt recorded yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-2 pr-3">Date</th><th className="pr-3">Mode</th><th className="pr-3">Reference</th><th className="pr-3 text-right">Received</th><th className="pr-3 text-right">TDS</th><th className="pr-3">TDS certificate</th><th className="pr-3">Proof</th><th className="pr-3">By</th><th /></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={`border-b border-line last:border-0 ${r.voided_at ? 'text-muted line-through' : ''}`}>
                      <td className="py-2 pr-3">{fmtDate(r.received_on)}</td><td className="pr-3">{r.mode}</td><td className="pr-3 font-mono">{r.reference ?? '—'}</td>
                      <td className="pr-3 text-right font-mono">{money(Number(r.amount))}</td><td className="pr-3 text-right font-mono">{Number(r.tds_amount) ? <>{money(Number(r.tds_amount))}{r.tds_auto && <span className="ml-1 rounded bg-amber-100 px-1 font-sans text-[10px] text-amber-800" title="Found from a short payment: the rest matched the TDS rate on the taxable amount">TDS deducted</span>}</> : '—'}</td>
                      <td className="pr-3 font-mono">{Number(r.tds_amount) ? r.tds_cert_ref ?? 'pending' : '—'}</td>
                      <td className="pr-3">{r.proof_path ? <button className="text-link hover:underline" onClick={() => void open(r.proof_path as string)}>{r.proof_name ?? 'View'}</button> : '—'}</td>
                      <td className="pr-3">{r.created_by_name ?? '—'}</td>
                      <td className="text-right">
                        {r.voided_at ? <span className="no-underline">Voided: {r.void_reason}</span> : isAdmin && (voiding === r.id ? (
                          <span className="flex items-center gap-1"><TextInput value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason" /><Button size="sm" onClick={() => void voidIt(r.id)}>Void</Button></span>
                        ) : <button className="text-link hover:underline" onClick={() => { setVoiding(r.id); setWhy('') }}>Void</button>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canRecord && balance > 0.005 && (
            <div className="rounded-btn border border-line p-3" onPaste={onPaste}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{rks ? 'Mark paid (part payments are fine)' : 'Record a receipt (part-payments are fine)'}</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Date received" required><TextInput type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} /></Field>
                <Field label={`Amount received (${invoice.currency})`} required help="Cash actually received in the bank. Leave blank if only TDS is being recorded."><TextInput type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
                <Field label="Mode" required><Select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Field>
                <Field label={rks ? 'UTR / reference no.' : 'Reference (UTR / cheque no.)'} required={mode !== 'Cash'}><TextInput value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} />{dupes > 0 && <span className="mt-1 block text-[11px] text-amber-800">Already on {dupes} other receipt{dupes === 1 ? '' : 's'}. Fine if one transfer paid several invoices.</span>}</Field>
                <Field label={`TDS deducted (${invoice.currency})`} help="Tax the customer deducted at source. It settles part of the invoice, like cash."><TextInput type="number" min="0" step="any" value={tds} onChange={(e) => setTds(e.target.value)} /></Field>
                <Field label="TDS certificate reference" help="From the customer's Form 16A. If it has not arrived yet, leave it blank: the receipt shows pending."><TextInput value={tdsCert} onChange={(e) => setTdsCert(e.target.value)} maxLength={60} /></Field>
                {rks ? (
                  <Field label="Payment advice (screenshot or PDF)" required={needsAdvice}>
                    <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs" />
                    <span className="mt-1 block text-[11px] text-muted">{file ? `Attached: ${file.name}` : 'Or paste a screenshot here with Ctrl+V.'}</span>
                  </Field>
                ) : <Field label="Proof (PDF, JPG, PNG)"><input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs" /></Field>}
                <Field label="Note"><TextInput value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} /></Field>
              </div>
              {hint && (hint.match_rate != null ? (
                <p className="mt-3 rounded-btn border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  The rest, {invoice.currency} {money(Number(hint.tds))}, is {hint.match_rate}% of the taxable amount ({invoice.currency} {money(Number(hint.taxable))}, TDS section {hint.section}).
                  It will be recorded as <b>TDS deducted</b>. Their TDS declaration can be added any time.
                </p>
              ) : (
                <p className="mt-3 text-xs text-muted">
                  The rest, {invoice.currency} {money(Number(hint.short))}, does not match TDS for section {hint.section}
                  {hint.expected.length ? ` (${hint.expected.map((e) => `${e.rate}% = ${money(Number(e.tds))}`).join(', ')}, within Rs 10)` : ''}, so it stays a part payment.
                </p>
              ))}
              <div className="mt-3 flex items-center gap-3">
                <Button size="sm" disabled={busy || (!Number(amount) && !Number(tds))} className="disabled:opacity-50" onClick={() => void record()}>{busy ? 'Saving…' : rks ? (fullPay ? 'Mark paid' : 'Record part payment') : 'Record receipt'}</Button>
                <span className="text-xs text-muted">The balance is {invoice.currency} {money(balance)}; a receipt cannot be more than that.</span>
              </div>
            </div>
          )}
          {!canRecord && <p className="text-xs text-muted">Only Finance and Admin record receipts.</p>}
          {ask ? <PayReason text={msg} ask={ask} isAdmin={isAdmin} onGo={(w) => record(w)} onCancel={() => { setAsk(''); setMsg('') }} /> : msg && <p className={`text-xs ${msg === 'Receipt recorded.' || msg === 'Marked paid.' ? 'text-primary' : 'text-accent-coral'}`}>{msg}</p>}
        </div>
      )}
    </Modal>
  )
}
