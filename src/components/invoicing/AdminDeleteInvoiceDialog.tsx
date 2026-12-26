import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { useUndo } from '../ui/UndoBar'
import { money } from '../../lib/invoiceCalc'
import { cur, paymentsLine, type DeletePreview as Preview } from '../../lib/invoiceDelete'
import { fmtDate } from '../../lib/dates'

/**
 * SQL 1940 (Ameya 19 Dec: "add an option for the admin to delete an invoice"). An Admin deletes a created RKS invoice (Tax Invoice,
 * Debit Note or Credit Note). The database checks the role and refuses an invoice that is in Zoho, has an e-invoice, has a note
 * against it or is in a closed period; the box shows why and points to the Credit Note instead. It is a soft delete: the invoice
 * moves to Accounts > Deleted with a full record of who, when and why, and an Admin can restore it there.
 * SQL 3667: a Tax Invoice only on the day it was made and only when it was never sent; else the box offers the Credit Note.
 */
const ADMIN_DELETE_REASONS = ['Raised in error', 'Duplicate of another invoice', 'Wrong customer (bill-to)', 'Wrong booking', 'Wrong charges or amounts', 'Customer cancelled the job', 'Other'] as const

export function AdminDeleteInvoiceDialog({ invoiceId, onClose, onDeleted, onCreditNote }: { invoiceId: string; onClose: () => void; onDeleted: () => void; /** starts a Credit Note against this invoice */ onCreditNote?: () => void }) {
  const [p, setP] = useState<Preview | null>(null)
  const [err, setErr] = useState('')
  const [pick, setPick] = useState('')
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<'void' | 'credit'>('void')
  const [busy, setBusy] = useState(false)
  const [notSent, setNotSent] = useState(false)

  useEffect(() => {
    let live = true
    void (async () => {
      const { data, error } = await supabase.rpc('rks_invoice_delete_preview', { p_id: invoiceId })
      if (!live) return
      if (error) setErr(error.message)
      else setP(data as Preview)
    })()
    return () => { live = false }
  }, [invoiceId])

  const reason = pick ? (note.trim() ? `${pick}: ${note.trim()}` : pick) : ''
  const ready = !!p && !p.blocked && (!p.ask_not_sent || notSent) && !!pick && (pick !== 'Other' || note.trim().length >= 3) && reason.length >= 5
  const paid = (p?.receipts ?? []).some((r) => !r.from_advance && Number(r.amount) > 0)

  const remove = async () => {
    if (!p) return
    setBusy(true)
    const { error } = await supabase.rpc('rks_admin_delete_invoice', { p_id: invoiceId, p_reason: reason, p_payments: choice, ...(p.ask_not_sent ? { p_not_sent: notSent } : {}) })
    setBusy(false)
    if (error) { setErr(error.message); return }
    const label = p.number
    useUndo.getState().offer(`${label} deleted.`, async () => { const r = await supabase.rpc('restore_invoice', { p_id: invoiceId }); return r.error ? r.error.message : null })
    onDeleted()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={p ? `Delete ${p.number}?` : 'Delete invoice'}
      subtitle="Admin only. It moves to Accounts > Deleted with your reason, and an Admin can restore it there for 30 days."
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        {p?.blocked && p.credit_note && onCreditNote && <Button data-testid="admin-delete-credit-note" onClick={onCreditNote}>Make a Credit Note</Button>}
        {p && !p.blocked && <Button data-testid="admin-delete-confirm" disabled={!ready || busy} className="disabled:opacity-50" onClick={() => void remove()}>{busy ? 'Deleting…' : `Delete ${p.number}`}</Button>}
      </>}
    >
      {!p && !err && <p className="text-sm text-muted">Reading the invoice…</p>}
      {p && (
        <div className="space-y-3 text-sm">
          <dl className="grid grid-cols-[7rem_1fr] gap-y-1 rounded-card border border-line bg-surface-2 p-3">
            <dt className="text-muted">Invoice</dt><dd className="font-semibold text-heading">{p.number}{p.doc_kind ? ` · ${p.doc_kind}` : ''}</dd>
            <dt className="text-muted">Customer</dt><dd className="text-heading">{p.party || '—'}</dd>
            <dt className="text-muted">Amount</dt><dd className="font-mono text-heading">{cur(p.currency)}{money(Number(p.total))}</dd>
          </dl>
          {p.blocked ? (
            <p data-testid="admin-delete-blocked" className="rounded-card border border-er/40 bg-ers p-3 text-er">{p.blocked}</p>
          ) : (
            <>
              <div>
                <p className="mb-1 text-xs font-medium text-text">Payments on it</p>
                {p.receipts.length === 0 ? <p className="text-muted">None.</p> : (
                  <ul className="mb-2 space-y-0.5 text-[13px]">
                    {p.receipts.map((r) => <li key={r.id}>{fmtDate(r.received_on)} · {cur(r.currency)}{money(Number(r.amount))}{Number(r.tds) > 0 ? ` + TDS ${money(Number(r.tds))}` : ''} · {r.mode}{r.reference ? ` · ${r.reference}` : ''}{r.from_advance ? ' · from an advance' : ''}</li>)}
                  </ul>
                )}
                {paid && (
                  <div className="space-y-1" role="radiogroup" aria-label="What happens to the payments">
                    <label className="flex items-start gap-2"><input type="radio" name="pay" checked={choice === 'void'} onChange={() => setChoice('void')} className="mt-1" /><span><b>Void the payments</b> with the invoice</span></label>
                    <label className={`flex items-start gap-2 ${p.has_party ? '' : 'opacity-50'}`}><input type="radio" name="pay" disabled={!p.has_party} checked={choice === 'credit'} onChange={() => setChoice('credit')} className="mt-1" /><span><b>Keep them as customer credit</b> to use on another invoice{p.has_party ? '' : ' (no customer on this invoice)'}</span></label>
                  </div>
                )}
                <p data-testid="admin-delete-payments" className="mt-1 text-[13px] text-muted">{paymentsLine(p.receipts, choice, p.currency)}</p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-text">Reason</label>
                <select aria-label="Reason for deleting" value={pick} onChange={(e) => setPick(e.target.value)} className="mb-2 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm">
                  <option value="">Pick a reason</option>
                  {ADMIN_DELETE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <label className="mb-1 block text-xs font-medium text-text">Note{pick === 'Other' ? ' (required)' : ' (optional)'}</label>
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened, in a few words" className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" />
              </div>
              {p.ask_not_sent && <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={notSent} onChange={(e) => setNotSent(e.target.checked)} className="mt-1" data-testid="admin-delete-not-sent" /><span>It was not sent to the customer in any other way (WhatsApp, mail, print)</span></label>}
              <p className="text-[12px] text-muted">The number {p.number} is not reused. If this invoice was already sent to the customer or filed in a GST return, cancel it with a Credit Note instead.</p>
            </>
          )}
        </div>
      )}
      {err && <p className="mt-2 text-sm text-er">{err}</p>}
    </Modal>
  )
}
