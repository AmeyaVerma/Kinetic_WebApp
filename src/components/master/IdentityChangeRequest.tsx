import { useCallback, useEffect, useState } from 'react'
import { FileSignature } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { fmtDate } from '../../lib/dates'

const FIELDS: Record<'party' | 'agent', { key: string; label: string }[]> = {
  party: [
    { key: 'legal_name', label: 'Legal name' },
    { key: 'gstin', label: 'GSTIN' },
    { key: 'pan', label: 'PAN' },
  ],
  agent: [
    { key: 'name', label: 'Legal name' },
    { key: 'pan', label: 'PAN' },
    { key: 'bank_name', label: 'Bank name' },
    { key: 'bank_account', label: 'Bank account' },
    { key: 'bank_ifsc', label: 'Bank IFSC' },
    { key: 'bank_swift', label: 'Bank SWIFT' },
  ],
}

interface Change {
  id: string
  field: string
  old_value: string | null
  new_value: string
  status: 'Pending' | 'Approved' | 'Rejected'
  created_at: string
  reject_reason: string | null
}
const TONE: Record<Change['status'], BadgeTone> = { Pending: 'attention', Approved: 'success', Rejected: 'danger' }

/**
 * Change the legal name, GSTIN, PAN or bank details of a customer or agent (REQ-133):
 * the supporting document is uploaded first, then an approval is raised holding the old
 * value, the new value and the document. The record changes only when someone else approves.
 */
export function IdentityChangeRequest({ subject, id }: { subject: 'party' | 'agent'; id: string }) {
  const fields = FIELDS[subject]
  const [field, setField] = useState(fields[0].key)
  const [value, setValue] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [history, setHistory] = useState<Change[]>([])

  const load = useCallback(async () => {
    const { data } = await supabase.from('identity_changes').select('id, field, old_value, new_value, status, created_at, reject_reason').eq('subject_id', id).order('created_at', { ascending: false })
    setHistory((data as Change[]) ?? [])
  }, [id])
  useEffect(() => {
    void load()
  }, [load])

  const send = async () => {
    if (!file) return setMsg('Choose the supporting document first.')
    setBusy(true)
    setMsg('')
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${id}/identity/${Date.now()}_${safe}`
    const { error: upErr } = await supabase.storage.from('party-documents').upload(path, file, { contentType: file.type || undefined })
    if (upErr) {
      setBusy(false)
      return setMsg(upErr.message)
    }
    const { error } = await supabase.rpc('request_identity_change', { p_subject: subject, p_id: id, p_field: field, p_new: value, p_doc: path })
    setBusy(false)
    if (error) {
      await supabase.storage.from('party-documents').remove([path])
      return setMsg(error.message)
    }
    setMsg('Sent for approval. The record keeps its current value until it is approved.')
    setValue('')
    setFile(null)
    await load()
  }

  const cls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
  return (
    <section className="rounded-card border border-line bg-surface p-5 shadow-card">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-heading"><FileSignature size={16} /> Request a change to name, tax or bank details</h3>
      <p className="mt-1 text-xs text-muted">These fields cannot be edited directly. Upload the supporting document, then someone else approves the change.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <select value={field} onChange={(e) => setField(e.target.value)} className={cls}>{fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select>
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="New value" className={`${cls} w-56`} />
        <label className="cursor-pointer rounded-btn border border-line px-2.5 py-1.5 text-xs font-medium text-body hover:bg-surface-2">
          {file ? file.name : 'Choose document (PDF, JPG, PNG)'}
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <Button size="sm" disabled={busy || !value.trim() || !file} className="disabled:opacity-50" onClick={() => void send()}>{busy ? 'Sending…' : 'Send for approval'}</Button>
      </div>
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
      <div className="mt-3 space-y-1 text-xs">
        {history.map((h) => (
          <p key={h.id} className="flex flex-wrap items-center gap-2">
            <span className="text-muted">{fmtDate(h.created_at)}</span>
            <span className="font-medium text-heading">{h.field.replace(/_/g, ' ')}</span>
            <span className="text-muted line-through">{h.old_value ?? '—'}</span> → <span>{h.new_value}</span>
            <Badge tone={TONE[h.status]} label={h.status} />
            {h.reject_reason && <span className="text-accent-coral">{h.reject_reason}</span>}
          </p>
        ))}
      </div>
    </section>
  )
}
