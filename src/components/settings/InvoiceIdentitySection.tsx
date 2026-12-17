import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { askText } from '../ui/askText'
import { useCurrentUser } from '../../store/useAuthStore'
import { loadAdminIdentity } from '../../lib/identity'
import { termLines, SUB_MARK } from '../../lib/pdf/termsText'

/**
 * What the invoice PDF prints from Company settings (REQ-173): the two-line address under the company name, the LUT
 * number used for zero-rated exports, and the numbered terms. {company} in a term is replaced by the legal name.
 * Bank details, GSTIN and PAN are already held elsewhere in these settings. Admin only (row-level security agrees).
 */
export function InvoiceIdentitySection() {
  // 7 Dec (Phase 24): an Admin saves directly (audited). Finance's changes become an "Invoice identity" approval and apply when an Admin approves.
  const isAdmin = useCurrentUser()?.role === 'admin'
  const [id, setId] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [lut, setLut] = useState('')
  const [bank, setBank] = useState({ name: '', account: '', ifsc: '' })
  const [terms, setTerms] = useState<string[]>([])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void (async () => {
      // R1: Admin only. The values come through a server function that refuses everyone else; they are never in the page for anyone else.
      const [{ data: row }, ident] = await Promise.all([supabase.from('company_settings').select('id').maybeSingle(), loadAdminIdentity()])
      if (!row) return
      setId(row.id as string)
      setAddress(ident.invoice_address ?? '')
      setLut(ident.lut_number ?? '')
      setBank({ name: ident.bank_name ?? '', account: ident.bank_account ?? '', ifsc: ident.bank_ifsc ?? '' })
      setTerms(ident.invoice_terms ?? [])
    })()
  }, [])

  const save = async () => {
    if (!id) return
    setBusy(true)
    setMsg('')
    const lines = address.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length > 2) { setBusy(false); return setMsg('The address prints on two lines. Use at most two lines.') }
    const values = { invoice_address: lines.join('\n'), lut_number: lut.trim() || null, bank_name: bank.name.trim() || null, bank_account: bank.account.trim() || null, bank_ifsc: bank.ifsc.trim() || null, invoice_terms: terms.map((t) => t.trim()).filter(Boolean) }
    if (!isAdmin) {
      const why = await askText('Changes to the invoice identity need an Admin’s approval.', { label: 'Reason for the change', okLabel: 'Send for approval' })
      if (!why) { setBusy(false); setMsg('Not sent: a reason is required.'); return }
      const { error } = await supabase.rpc('request_invoice_identity_change', { p_changes: values, p_reason: why })
      setBusy(false)
      setMsg(error ? error.message : 'Sent to an Admin for approval. The invoice keeps the current details until it is approved.')
      return
    }
    const { error } = await supabase.from('company_settings').update(values).eq('id', id)
    setBusy(false)
    setMsg(error ? error.message : 'Saved. New invoice PDFs use these.')
  }

  const marks = termLines(terms)
  const cls = 'w-full rounded-input border border-line bg-surface px-3 py-2 text-sm text-heading focus:border-primary focus:outline-none'
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><FileText size={16} className="text-primary" /> Invoice identity</span>} />
      <div className="space-y-4 px-5 pb-5">
        <label className="block text-xs text-muted">
          Address under the company name (two lines)
          <textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} className={`${cls} mt-1`} />
        </label>
        <label className="block text-xs text-muted">
          LUT number (for zero-rated exports)
          <input value={lut} onChange={(e) => setLut(e.target.value)} placeholder="e.g. AD271025013720M" className={`${cls} mt-1`} />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block text-xs text-muted">Bank<input value={bank.name} onChange={(e) => setBank({ ...bank, name: e.target.value })} className={`${cls} mt-1`} /></label>
          <label className="block text-xs text-muted">Account no.<input value={bank.account} onChange={(e) => setBank({ ...bank, account: e.target.value })} className={`${cls} mt-1`} /></label>
          <label className="block text-xs text-muted">IFSC / RTGS<input value={bank.ifsc} onChange={(e) => setBank({ ...bank, ifsc: e.target.value })} className={`${cls} mt-1`} /></label>
        </div>
        <div className="space-y-2">
          <p className="text-xs text-muted">Terms and conditions, in order, printed exactly as typed. {'{company}'}, {'{gstin}'}, {'{pan}'}, {'{cin}'}, {'{bank_name}'}, {'{bank_account}'} and {'{bank_ifsc}'} print the values held in these settings. Start a term with “○ ” to print it as a sub-point with no number; put **two stars** around words to print them bold. When the terms hold {'{bank_account}'}, the separate bank box is left off the invoice.</p>
          {terms.map((t, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="mt-2 w-5 text-xs text-muted">{marks[i]?.num ?? SUB_MARK}</span>
              <textarea rows={2} value={t} onChange={(e) => setTerms((ts) => ts.map((x, j) => (j === i ? e.target.value : x)))} className={cls} />
              <button type="button" onClick={() => setTerms((ts) => ts.filter((_, j) => j !== i))} className="mt-2 text-xs text-accent-coral">Remove</button>
            </div>
          ))}
          <Button size="sm" variant="secondary" onClick={() => setTerms((ts) => [...ts, ''])}>Add a term</Button>
        </div>
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : isAdmin ? 'Save' : 'Ask an Admin to approve'}</Button>
          {msg && <span className="text-xs text-muted">{msg}</span>}
        </div>
      </div>
    </Card>
  )
}
