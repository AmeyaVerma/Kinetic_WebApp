import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useAuthStore } from '../../store/useAuthStore'
import { uploadProblem } from '../../lib/uploadRules'
import { signedUrl } from '../../lib/ffDocs'
import { openInTab } from '../../lib/openFile'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { Button } from '../ui/Button'
import { docsMissingChanged } from '../../lib/docsMissing'

/**
 * Change 2 (19 Dec 2026, SQL 1520). His approved rule: when the customer's receipt is short by about the TDS rate on the taxable amount,
 * the booking shows "TDS deducted · Waiting for TDS letter", and the Tax Invoice cannot be made, viewed or downloaded until the
 * customer's TDS letter is uploaded on that booking. This strip shows that state on the booking's Invoicing tab (and on a held invoice)
 * with the upload. Nothing shows when no TDS was cut. Amounts show only to people who read invoices (the database leaves them out).
 */
export interface TdsLetterState {
  cut: boolean
  pending: boolean
  letter: { id: string; name: string; path: string; at: string; by: string | null } | null
  receipts: { invoice: string; kind: string; currency: string; tds: number; on: string; auto: boolean }[] | null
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

export function TdsLetterStrip({ ff, booking, state, onChanged }: { ff?: { id: string } | null; booking?: { id: string } | null; state: TdsLetterState | null; onChanged: () => void }) {
  const access = useAccess()
  const finance = access.can('acc.receipts.use')
  const docs = access.can('rb.documents.upload.use')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (!state || !state.cut) return null

  const upload = async (file: File | null) => {
    if (!file || !ff?.id) return
    setMsg('')
    const p = uploadProblem(file); if (p) { setMsg(p); return }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) { setMsg('Only PDF, JPG or PNG files can be uploaded.'); return }
    setBusy(true)
    const tenant = useAuthStore.getState().activeCompanyId
    // Finance keeps it with the receipts; anyone else who uploads booking documents keeps it in the booking's folder (the database checks which)
    const path = finance ? `${tenant}/receipts/tds-letters/${ff.id}/${Date.now()}-${safeName(file.name)}` : `${tenant}/${ff.id}/TDS_LETTER/${Date.now()}-${safeName(file.name)}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
    if (up.error) { setBusy(false); setMsg(up.error.message); return }
    const { error } = await supabase.rpc('add_tds_letter', { p_ff: ff.id, p_path: path, p_name: file.name, p_size: file.size, p_type: file.type })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg('TDS letter uploaded. The Tax Invoice can now be made, viewed and downloaded.')
    docsMissingChanged()
    onChanged()
  }

  const totals = new Map<string, number>()
  for (const r of state.receipts ?? []) totals.set(r.currency, (totals.get(r.currency) ?? 0) + Number(r.tds))
  const amount = [...totals].map(([c, v]) => `${c} ${money(v)}`).join(' + ')

  if (!state.pending) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/50 px-3 py-2 text-xs" data-testid="tds-letter-in">
        <span className="rounded-badge bg-oks px-2 py-0.5 text-[10px] font-bold text-ok">TDS LETTER IN</span>
        <span className="text-body">TDS deducted{amount ? ` (${amount})` : ''}. Letter uploaded{state.letter?.at ? ` on ${fmtDate(state.letter.at)}` : ''}{state.letter?.by ? ` by ${state.letter.by}` : ''}.</span>
        {state.letter?.path && <button className="font-semibold text-link hover:underline" onClick={async () => { if (!(await openInTab(() => signedUrl(state.letter?.path as string)))) setMsg('You cannot open this file.') }}>View letter</button>}
        {msg && <span className="text-primary">{msg}</span>}
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-btn border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="tds-letter-pending">
      <p className="text-[13px] font-semibold">TDS deducted · Waiting for TDS letter</p>
      <p>
        The customer cut TDS{amount ? ` of ${amount}` : ''} on this booking
        {(state.receipts ?? []).length ? ` (${(state.receipts ?? []).map((r) => `${r.invoice}, ${fmtDate(r.on)}${r.auto ? ', found from the short payment' : ''}`).join('; ')})` : ''}.
        The Tax Invoice cannot be made, viewed or downloaded until their TDS letter is uploaded here.
      </p>
      {ff?.id && (finance || docs) ? (
        <label className="inline-flex items-center gap-2">
          <Button size="sm" disabled={busy} className="pointer-events-none disabled:opacity-50">{busy ? 'Uploading…' : 'Upload TDS letter'}</Button>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" disabled={busy} onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; void upload(f) }} data-testid="tds-letter-file" />
          <span className="text-muted">PDF, JPG or PNG, up to 15 MB</span>
        </label>
      ) : (
        <p className="text-muted">{booking?.id ? 'Upload it in Documents as "TDS_LETTER".' : 'Ask Finance or someone who uploads booking documents to upload it.'}</p>
      )}
      {msg && <p className={/uploaded\./.test(msg) ? 'text-primary' : 'text-red-600'}>{msg}</p>}
    </div>
  )
}
