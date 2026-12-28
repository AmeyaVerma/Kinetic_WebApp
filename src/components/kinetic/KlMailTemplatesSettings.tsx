import { useCallback, useEffect, useState } from 'react'
import { Mail } from 'lucide-react'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { KL_MAIL_DEFAULTS, KL_MAIL_KINDS, KL_MAIL_PLACEHOLDERS, KL_MAIL_SETTING_KEY, klMailTemplatesFrom, type KlMailKind, type KlMailTemplate, type KlMailTemplates } from '../../lib/klMailTemplates'

/**
 * Part 7 (18 Dec): Settings > Email templates at Kinetic. The CRO, arrival notice and DO mails sent from an NVOCC booking's Send menu.
 * Kept in kl_settings (the database lets only an Admin change them). Nothing is sent from here or from the booking: staff open the mail in
 * Outlook, check it and press Send themselves.
 */
export function KlMailTemplatesSettings() {
  const user = useCurrentUser()
  const [all, setAll] = useState<KlMailTemplates | null>(null)
  const [kind, setKind] = useState<KlMailKind>('cro')
  const [f, setF] = useState<KlMailTemplate>(KL_MAIL_DEFAULTS.cro)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('kl_settings').select('value').eq('key', KL_MAIL_SETTING_KEY).maybeSingle()
    setAll(klMailTemplatesFrom((data as { value?: unknown } | null)?.value))
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (all) setF(all[kind]); setMsg('') }, [all, kind])
  if (user?.role !== 'admin') return null

  const set = (k: keyof KlMailTemplate, v: string) => setF((p) => ({ ...p, [k]: v }))
  const save = async (next: KlMailTemplate) => {
    if (!all) return
    setBusy(true); setMsg('')
    const value = { ...all, [kind]: next }
    const stamp = { value, updated_by: user?.name ?? null, updated_at: new Date().toISOString(), pending_decision: false }
    // one row per company; the first save adds it (tenant_id is filled in by the database)
    const up = await supabase.from('kl_settings').update(stamp).eq('key', KL_MAIL_SETTING_KEY).select('key')
    let error = up.error
    if (!error && (up.data ?? []).length === 0) {
      const ins = await supabase.from('kl_settings').insert({ key: KL_MAIL_SETTING_KEY, note: 'CRO, arrival notice and DO mail templates (Settings > Email templates)', ...stamp })
      error = ins.error
    }
    setBusy(false)
    if (error) { setMsg(`The template could not be saved: ${error.message}`); return }
    setMsg('Saved.'); void load()
  }
  const meta = KL_MAIL_KINDS.find((k) => k.kind === kind)
  return (
    <Card>
      <CardHeader tag={<AdminOnlyTag />} title={<span className="flex items-center gap-2"><Mail size={16} className="text-accent" />NVOCC mails: CRO, arrival notice and DO</span>} />
      <div className="px-5 pb-5">
        <p className="text-fs-body text-text-2">The mails staff open from an NVOCC booking's Send menu. The booking's details fill the words in braces. Nothing is sent by the app: the mail opens in Outlook for staff to check, attach files and send.</p>
        <p className="mt-2 text-xs text-muted">These words are filled in from the booking:</p>
        <ul className="mt-1 flex flex-wrap gap-1.5 text-xs">
          {KL_MAIL_PLACEHOLDERS.map(([k, what]) => (
            <li key={k} className="rounded-chip border border-line bg-surface-2 px-2 py-0.5"><span className="font-mono text-heading">{k}</span> <span className="text-muted">{what}</span></li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Template">
          {KL_MAIL_KINDS.map((k) => (
            <button key={k.kind} type="button" role="tab" aria-selected={kind === k.kind} onClick={() => setKind(k.kind)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium ${kind === k.kind ? 'bg-heading text-white dark:text-slate-900' : 'bg-surface-2 text-body hover:bg-line'}`}>{k.label}</button>
          ))}
        </div>
        {!all ? <p className="mt-3 text-fs-body text-text-muted">Loading…</p> : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <p className="text-xs text-muted sm:col-span-2">{meta?.label} mail, {meta?.who}. The To and Cc below are added to every {meta?.label} mail; staff can change them on the mail.</p>
            <label className="text-[11px] text-muted">To, always (separate addresses with ;)
              <TextInput className="mt-1" value={f.to} onChange={(e) => set('to', e.target.value)} placeholder="Left blank: staff type it on the mail" />
            </label>
            <label className="text-[11px] text-muted">Cc, always (separate addresses with ;)
              <TextInput className="mt-1" value={f.cc} onChange={(e) => set('cc', e.target.value)} />
            </label>
            <label className="text-[11px] text-muted sm:col-span-2">Subject
              <TextInput className="mt-1" value={f.subject} onChange={(e) => set('subject', e.target.value)} />
            </label>
            <label className="text-[11px] text-muted sm:col-span-2">Mail text
              <textarea className="mt-1 w-full rounded-btn border border-line bg-surface px-3 py-2 text-sm" rows={14} value={f.body} onChange={(e) => set('body', e.target.value)} />
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <Button size="sm" disabled={busy} onClick={() => void save(f)}>{busy ? 'Saving…' : 'Save'}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setF(KL_MAIL_DEFAULTS[kind])}>Start again from the standard text</Button>
              {msg && <span className={`text-[11px] ${msg === 'Saved.' ? 'text-ok' : 'text-accent-coral'}`}>{msg}</span>}
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
