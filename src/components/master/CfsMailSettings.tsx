import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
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
    if (error) { setMsg(`The mail settings could not be saved: ${error.message}`); return }
    setMsg('Saved.'); void load()
  }
  // Siddharth 136: the Email templates tab reads like the other Settings cards and says plainly what each box is for
  return (
    <Card>
      <CardHeader title="Email templates" />
      <div className="px-5 pb-5">
      <p className="text-fs-body text-text-2">The job order mail sent to each CFS: who it goes to and what it says. Pick a CFS to see or change its mail.</p>
      <p className="mt-2 text-xs text-muted">These words in the mail text are filled in when the mail is sent:</p>
      <ul className="mt-1 flex flex-wrap gap-1.5 text-xs">
        {[['{CFS short code}', 'the short code below'], ["{count} x {size}'", "the containers, for example 2 x 40'"], ['{CFS contact names}', 'the names below'], ['{sender name}', 'your name'], ['{sender phone}', 'your phone']].map(([k, what]) => (
          <li key={k} className="rounded-chip border border-line bg-surface-2 px-2 py-0.5"><span className="font-mono text-heading">{k}</span> <span className="text-muted">{what}</span></li>
        ))}
      </ul>
      <label className="mt-4 block text-[11px] text-muted">CFS
        <select className="mt-1 block w-full max-w-sm rounded-btn border border-line bg-surface px-2 py-1.5 text-sm" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Pick a CFS…</option>
          {rows.map((r) => <option key={r.id} value={r.id}>{r.name}{r.mail_to ? '' : ' (no mail address yet)'}</option>)}
        </select>
      </label>
      {f && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-[11px] text-muted">Short code (shown in the mail)
            <TextInput className="mt-1" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted">Operator
            <TextInput className="mt-1" value={f.operator ?? ''} onChange={(e) => set('operator', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">To (separate addresses with ;)
            <TextInput className="mt-1" value={f.mail_to ?? ''} onChange={(e) => set('mail_to', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">Cc (separate addresses with ;)
            <TextInput className="mt-1" value={f.mail_cc ?? ''} onChange={(e) => set('mail_cc', e.target.value)} />
          </label>
          <label className="text-[11px] text-muted sm:col-span-2">Names to address in the mail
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
    </Card>
  )
}
