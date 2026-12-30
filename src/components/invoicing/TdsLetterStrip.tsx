import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useAuthStore } from '../../store/useAuthStore'
import { uploadProblem } from '../../lib/uploadRules'
import { signedUrl, uploadFiles } from '../../lib/ffDocs'
import { checkTdsLetter, type TdsAnswer } from '../../lib/tdsLetter'
import { TdsRefused } from './TdsRefused'
import { TdsFormatButton } from './TdsFormatButton'
import { openInTab } from '../../lib/openFile'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { UploadButton } from '../ui/UploadButton'
import { askText } from '../ui/askText'
import { toastError, toastOk } from '../ui/Toast'
import { docsMissingChanged } from '../../lib/docsMissing'
import { useCompanyKind } from '../../lib/company'

/**
 * Change 2 (19 Dec 2026, SQL 1520). His approved rule: when the customer's receipt is short by about the TDS rate on the taxable amount,
 * the booking shows "TDS deducted · Waiting for TDS letter", and the Tax Invoice cannot be made, viewed or downloaded until the
 * customer's TDS letter is uploaded on that booking. This strip shows that state on the booking's Invoicing tab (and on a held invoice)
 * with the upload. 24 Dec (Siddharth, SQL 3220): on RKS and Kinetic it is optional and holds nothing back; the strip is then a note, "TDS declaration not received".
 * 30 Dec (SQL 4056): it is due 3 days after the Tax Invoice; later than that the customer's next Tax Invoice waits.
 * Nothing shows when no TDS was cut. Amounts show only to people who read invoices (the database leaves them out).
 */
export interface HeldLetter { src: 'ff' | 'nv' | 'inv'; id: string; name: string | null; path: string; at: string | null; by: string | null; can: boolean }
export interface TdsLetterState {
  cut: boolean
  pending: boolean
  letter: { id: string; name: string; path: string; at: string; by: string | null } | null
  /** SQL 4066: every declaration that is in, and whether this person may take it off */ letters?: HeldLetter[] | null
  receipts: { invoice: string; kind: string; currency: string; tds: number; on: string; auto: boolean; /** 4056: this invoice's own declaration is in; the day it is due (Tax Invoices only) */ in?: boolean; due?: string | null }[] | null
}

/** Reads the TDS letter state of one booking (ff = RKS/Kinetic freight booking, booking = Kinetic NVOCC booking). */
export function useTdsLetter(ff?: string | null, booking?: string | null) {
  const [state, setState] = useState<TdsLetterState | null>(null)
  const load = useCallback(async () => {
    if (!ff && !booking) { setState(null); return }
    const { data } = await supabase.rpc('tds_letter_status', { p_ff: ff ?? null, p_booking: booking ?? null })
    setState((data as TdsLetterState | null) ?? null)
  }, [ff, booking])
  useEffect(() => { void load() }, [load])
  return { state, reload: load }
}

const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
/** A Kinetic NVOCC booking's letter sits in booking-documents (the Document centre's bucket), not in ff-doc-files. */
async function nvSignedUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('booking-documents').createSignedUrl(path, 120)
  return data?.signedUrl ?? null
}

/** SQL 4066 (siddharth, 30 Dec): takes off a declaration uploaded by mistake, with a reason. True when it is off. */
export async function removeTdsLetter(l: Pick<HeldLetter, 'src' | 'id'>): Promise<boolean> {
  const why = await askText('Remove this TDS declaration? The invoice goes back to "declaration not received". The file is kept with your reason.', { label: 'Why is it removed?', okLabel: 'Remove' })
  if (!why) return false
  const { error } = await supabase.rpc('remove_tds_letter', { p_src: l.src, p_id: l.id, p_reason: why })
  if (error) { toastError(error.message); return false }
  toastOk('TDS declaration removed. It is pending again.')
  docsMissingChanged()
  return true
}

/** The declarations that are in, each with View and Remove. */
export function TdsHeld({ letters, noView, onChanged }: { letters: HeldLetter[]; noView?: boolean; onChanged: () => void }) {
  return (
    <ul className="w-full space-y-1" data-testid="tds-letters">
      {letters.map((l) => (
        <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
          <span className="min-w-0 break-words">{l.name || 'TDS declaration'}{l.at ? `, ${fmtDate(l.at)}` : ''}{l.by ? ` by ${l.by}` : ''}</span>
          {!noView && <button type="button" className="font-semibold text-link hover:underline max-sm:min-h-10" onClick={async () => { if (!(await openInTab(() => (l.src === 'nv' ? nvSignedUrl(l.path) : signedUrl(l.path))))) toastError('You cannot open this file.') }}>View</button>}
          {l.can && <button type="button" className="font-semibold text-red-700 hover:underline dark:text-red-300 max-sm:min-h-10" onClick={async () => { if (await removeTdsLetter(l)) onChanged() }} data-testid="tds-remove">Remove</button>}
        </li>
      ))}
    </ul>
  )
}

export function TdsLetterStrip({ ff, booking, state, onChanged, noView, closed = false }: {
  /** the booking is closed for this person: only Accounts still add to it (SQL 4027) */ closed?: boolean
  ff?: { id: string } | null; booking?: { id: string } | null; state: TdsLetterState | null; onChanged: () => void
  /** Kinetic NVOCC status-only readers: the letter states the amounts, so they see that it is in but cannot open it */
  noView?: boolean
}) {
  const access = useAccess()
  const finance = access.can('acc.receipts.use')
  const docs = access.can('rb.documents.upload.use')
  // Kinetic NVOCC booking (19 Dec, change 2 at Kinetic): the letter is a booking_documents row of type TDS_LETTER, the type the
  // database reads (_tds_letter_in). The file goes to the booking's own folder in booking-documents, so the person needs what any
  // NVOCC document upload needs: the documents tick and the NVOCC write tick (Admin has both). The database checks the same.
  const nvBooking = !ff?.id && booking?.id ? booking.id : null
  const nvDocs = access.can('kb.documents.use') && (access.can('kb.shipment.use') || access.can('kbookings.nvocc_new.use') || access.can('kb.overview.use'))
  const kind = useCompanyKind()
  const optional = kind !== 'fedrex'
  const isAdmin = useAuthStore((s) => String(s.profile?.role ?? '')) === 'admin'
  // F105, RKS: the payment advice has its own upload beside this one (the booking's Payment proof), and one picked here by mistake is offered there
  const adviceHere = kind !== 'fedrex' && !!ff?.id && access.can('rb.lifecycle.invoice_steps.use') && (finance || !closed)
  // 28 Dec (SQL 4014): the file is read first, and only a TDS letter goes up
  const [no, setNo] = useState<{ file: File; answer: TdsAnswer } | null>(null)
  const doc = optional ? 'TDS declaration' : 'TDS letter'
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const held = optional ? state?.letters ?? [] : []
  if (!state || !state.cut && !held.length) return null

  /** True when the file may go up to this place. Fedrex's letters are not read. */
  const passes = async (file: File, path: string, at: { ff?: string; booking?: string }, reason: string): Promise<boolean> => {
    if (!optional) return true
    try {
      const a = await checkTdsLetter(file, path, at, { say: setMsg, reason: reason || undefined })
      setMsg('')
      if (!a.ok) setNo({ file, answer: a })
      return a.ok
    } catch (e) { setMsg(e instanceof Error ? e.message : 'The file could not be checked. Try again.'); return false }
  }
  const uploadNv = async (file: File, bookingId: string, reason: string) => {
    setBusy(true)
    const path = `${bookingId}/TDS_LETTER/${Date.now()}_${safeName(file.name)}`
    if (!(await passes(file, path, { booking: bookingId }, reason))) { setBusy(false); return }
    const up = await supabase.storage.from('booking-documents').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) { setBusy(false); setMsg(up.error.message); return }
    const me = useAuthStore.getState().profile?.name ?? null
    const { error } = await supabase.from('booking_documents').insert({ booking_id: bookingId, doc_type: 'TDS_LETTER', status: 'uploaded', storage_path: path, uploaded_by: me, uploaded_at: new Date().toISOString() })
    if (error) { await supabase.storage.from('booking-documents').remove([path]); setBusy(false); setMsg(`The letter could not be filed on the booking: ${error.message}`); return }
    setBusy(false)
    setMsg(optional ? 'TDS declaration uploaded.' : 'TDS letter uploaded. The Tax Invoice can now be made, viewed and downloaded.')
    onChanged()
  }

  const uploadAdvice = async (file: File | null) => {
    setNo(null)
    if (!file || !ff?.id) return
    setMsg(''); setBusy(true)
    const e = await uploadFiles(ff.id, 'PAYMENT_PROOF', [file])
    setBusy(false)
    setMsg(e ?? 'Payment advice uploaded. It is on the booking, under Payment received.')
    if (!e) onChanged()
  }
  const upload = async (file: File | null, reason = '') => {
    if (!file || (!ff?.id && !nvBooking)) return
    setMsg(''); setNo(null)
    const p = uploadProblem(file); if (p) { setMsg(p); return }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { setMsg('Only PDF, JPG or PNG files can be uploaded.'); return }
    if (nvBooking) { await uploadNv(file, nvBooking, reason); return }
    if (!ff?.id) return
    setBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    // Finance keeps it with the receipts; anyone else who uploads booking documents keeps it in the booking's folder (the database checks which)
    const path = finance ? `${tenant}/receipts/tds-letters/${ff.id}/${Date.now()}-${safeName(file.name)}` : `${tenant}/${ff.id}/TDS_LETTER/${Date.now()}-${safeName(file.name)}`
    if (!(await passes(file, path, { ff: ff.id }, reason))) { setBusy(false); return }
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) { setBusy(false); setMsg(up.error.message); return }
    const { error } = await supabase.rpc('add_tds_letter', { p_ff: ff.id, p_path: path, p_name: file.name, p_size: file.size, p_type: file.type })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(optional ? 'TDS declaration uploaded.' : 'TDS letter uploaded. The Tax Invoice can now be made, viewed and downloaded.')
    docsMissingChanged()
    onChanged()
  }

  const totals = new Map<string, number>()
  for (const r of (state.receipts ?? []).filter((r) => !state.pending || !r.in)) totals.set(r.currency, (totals.get(r.currency) ?? 0) + Number(r.tds))
  const waits = (state.receipts ?? []).filter((r) => !r.in), due = waits.map((r) => r.due).filter((d): d is string => !!d).sort()[0]
  const late = !!due && due < new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const amount = [...totals].map(([c, v]) => `${c} ${money(v)}`).join(' + ')

  if (!state.pending) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/50 px-3 py-2 text-xs" data-testid="tds-letter-in">
        <span className="rounded-badge bg-oks px-2 py-0.5 text-[10px] font-bold text-ok">{doc.toUpperCase()} IN</span>
        {held.length ? <><span className="text-body">{state.cut ? `TDS deducted${amount ? ` (${amount})` : ''}.` : 'No TDS is entered on this booking.'}</span><TdsHeld letters={held} noView={noView} onChanged={onChanged} /></> : <>
        <span className="text-body">TDS deducted{amount ? ` (${amount})` : ''}. Letter uploaded{state.letter?.at ? ` on ${fmtDate(state.letter.at)}` : ''}{state.letter?.by ? ` by ${state.letter.by}` : ''}.</span>
        {state.letter?.path && !noView && <button className="font-semibold text-link hover:underline" onClick={async () => { if (!(await openInTab(() => (nvBooking && !state.letter?.path.includes('/receipts/') ? nvSignedUrl(state.letter?.path as string) : signedUrl(state.letter?.path as string))))) setMsg('You cannot open this file.') }}>View letter</button>}
        </>}
        {msg && <span className="text-primary">{msg}</span>}
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-btn border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="tds-letter-pending">
      <p className="text-[13px] font-semibold">{optional ? 'TDS declaration not received' : 'TDS deducted · Waiting for TDS letter'}</p>
      <p>
        The customer cut TDS{amount ? ` of ${amount}` : ''} on this booking
        {waits.length ? ` (${waits.map((r) => `${r.invoice}, ${fmtDate(r.on)}${r.auto ? ', found from the short payment' : ''}`).join('; ')})` : ''}.{' '}
        {optional ? !due ? 'It is due within 3 days of the Tax Invoice. This invoice does not wait for it.' : late ? `It was due on ${fmtDate(due)}. This customer's next Tax Invoice waits until it is uploaded here; their proformas do not.` : `It is due by ${fmtDate(due)}. After that, this customer's next Tax Invoice waits until it is uploaded here.` : 'The Tax Invoice cannot be made, viewed or downloaded until their TDS letter is uploaded here.'}
      </p>
      {held.length > 0 && <div><p className="font-semibold">Already in for another invoice of this booking:</p><TdsHeld letters={held} noView={noView} onChanged={onChanged} /></div>}
      {(ff?.id && (finance || docs && !closed)) || (nvBooking && nvDocs) ? (
        <div className="flex flex-wrap items-center gap-2">
          <UploadButton busy={busy} onFile={(f) => void upload(f)} testId="tds-letter-file">Upload {doc}</UploadButton>
          {optional && <TdsFormatButton ff={ff?.id} booking={nvBooking} />}
          {adviceHere && <UploadButton variant="secondary" busy={busy} onFile={(f) => void uploadAdvice(f)} testId="payment-advice-file">Upload payment advice</UploadButton>}
          <span className="text-muted">{optional ? 'Our format on the customer\'s letterhead, filled in, signed and stamped; or Form 16A. ' : ''}PDF, JPG or PNG, up to 15 MB</span>
        </div>
      ) : (
        <p className="text-muted">{nvBooking ? (finance ? 'You can add it with the payment: press Add declaration beside the invoice under Payment.' : 'Ask an Admin or someone who uploads this booking\'s documents to upload it here.') : booking?.id ? 'Upload it in Documents as "TDS_LETTER".' : 'Ask Finance or someone who uploads booking documents to upload it.'}</p>
      )}
      {no && <TdsRefused file={no.file} kind={no.answer.kind} why={no.answer.why ?? 'This is not the TDS declaration.'} busy={busy} isAdmin={isAdmin} onAdvice={adviceHere ? () => void uploadAdvice(no.file) : undefined} onAnyway={(r) => void upload(no.file, r)} onCancel={() => setNo(null)} />}
      {msg && <p role="status" className={/uploaded\./.test(msg) ? 'text-primary' : busy ? 'text-muted' : 'text-red-600'}>{msg}</p>}
    </div>
  )
}
