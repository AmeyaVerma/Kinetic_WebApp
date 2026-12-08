import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'

interface Row { id: string; name: string; code: string | null; operator: string | null; mail_to: string | null; mail_cc: string | null; contact_names: string | null; mail_body: string | null }

/** R6: what the job order mail to each CFS says and who it goes to. Admin only (the database refuses anyone else). */
export function CfsMailSettings() {
  const user = useCurrentUser()
  const [rows, setRows] = useState<Row[]>([])
  const [id, setId] = useState('')
  const [f, setF] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('cfs').select('id, name, code, operator, mail_to, mail_cc, contact_names, mail_body').order('name')
    setRows((data as Row[] | null) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { setF(rows.find((r) => r.id === id) ?? null); setMsg('') }, [id, rows])
  if (user?.role !== 'admin') return null
  const set = (k: keyof Row, v: string) => setF((p) => (p ? { ...p, [k]: v } : p))
  const save = async () => {
    if (!f) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('set_cfs_mail', { p_id: f.id, p_code: f.code, p_operator: f.operator, p_to: f.mail_to, p_cc: f.mail_cc, p_contacts: f.contact_names, p_body: f.mail_body })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg('Saved.'); void load()
  }
  return (
    <div className="mt-6 rounded-card border border-line bg-surface p-4">
      <h3 className="text-sm font-semibold text-heading">Job order mail settings</h3>
      <p className="mt-1 text-xs text-muted">Who the job order mail goes to for each CFS, and what it says. Placeholders: {'{CFS short code}'}, {'{count} x {size}\''}, {'{CFS contact names}'}, {'{sender name}'}, {'{sender phone}'}.</p>
      <select className="mt-3 w-full max-w-sm rounded-btn border border-line bg-surface px-2 py-1.5 text-sm" value={id} onChange={(e) => setId(e.target.value)}>
        <option value="">Pick a CFS…</option>
        {rows.map((r) => <option key={r.id} value={r.id}>{r.name}{r.mail_to ? '' : ' (no mail set)'}</option>)}
      </select>
      {f && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-[11px] text-muted">Short code (used in the mail)
            <TextInput className="mt-1" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted">Operator
            <TextInput className="mt-1" value={f.operator ?? ''} onChange={(e) => set('operator', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">To (separate with ;)
            <TextInput className="mt-1" value={f.mail_to ?? ''} onChange={(e) => set('mail_to', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">Cc
            <TextInput className="mt-1" value={f.mail_cc ?? ''} onChange={(e) => set('mail_cc', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">Contact names (addressed in the mail)
            <TextInput className="mt-1" value={f.contact_names ?? ''} onChange={(e) => set('contact_names', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">Mail text
            <textarea className="mt-1 w-full rounded-btn border border-line bg-surface px-3 py-2 text-sm" rows={10} value={f.mail_body ?? ''} onChange={(e) => set('mail_body', e.target.value)} />
          </label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
            {msg && <span className={`text-[11px] ${msg === 'Saved.' ? 'text-ok' : 'text-accent-coral'}`}>{msg}</span>}
          </div>
        </div>
      )}
    </div>
  )
}
