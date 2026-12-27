import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Badge } from '../ui/Badge'
import { usualReply, dueLine, type DataRequest } from '../../lib/dataRequests'

const INPUT = 'mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm text-body'
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
const EMPTY = { kind: 'Correct', body: '', name: '', email: '', company: '', source: 'Mail', on: '' }

/** kr/023: requests to see, correct or delete personal data. Asked in the portal, or written down here when they come by mail. Answered within 30 days; nothing is deleted by itself. */
export function DataRequests() {
  const [company, setCompany] = useState('')
  const [rows, setRows] = useState<DataRequest[] | null>(null)
  const [open, setOpen] = useState('')
  const [reply, setReply] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState(EMPTY)
  const load = useCallback(async () => {
    const [{ data, error }, co] = await Promise.all([supabase.from('data_requests').select('*').order('no', { ascending: false }).limit(200), supabase.from('company_settings').select('legal_name').limit(1).maybeSingle()])
    setCompany((co.data as { legal_name?: string } | null)?.legal_name ?? '')
    setRows(error ? null : ((data as DataRequest[]) ?? []))
  }, [])
  useEffect(() => { void load() }, [load])
  if (!rows) return null
  const waiting = rows.filter((r) => r.status === 'Open').sort((a, b) => a.due_on.localeCompare(b.due_on)), past = rows.filter((r) => r.status !== 'Open')
  const run = async (fn: string, args: Record<string, unknown>, ok: string) => {
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc(fn, args)
    setBusy(false); setMsg(error ? error.message : ok)
    if (!error) { setOpen(''); setReply(''); setAdding(false); setF(EMPTY); await load() }
  }
  const who = (r: DataRequest) => [r.person_name, r.company_name, r.person_email].filter(Boolean).join(' · ')
  return (
    <Card className="overflow-hidden" data-testid="data-requests">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div><h2 className="text-sm font-semibold text-heading">Data requests ({waiting.length} open)</h2><p className="text-xs text-muted">People who ask to see, correct or delete what we keep about them. Answer within 30 days. Nothing is deleted by itself.</p></div>
        <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : 'Add one that came by mail'}</Button>
      </div>
      {msg && <p role="status" className="border-b border-line px-5 py-2 text-sm text-body">{msg}</p>}
      {adding && (
        <div className="grid gap-3 border-b border-line px-5 py-4 sm:grid-cols-4">
          <label className="text-xs text-muted">Wants to<select className={INPUT} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="See">See data</option><option value="Correct">Correct data</option><option value="Delete">Delete data</option></select></label>
          <label className="text-xs text-muted">Came by<select className={INPUT} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option>Mail</option><option>Phone</option><option>Letter</option></select></label>
          <label className="text-xs text-muted">Date it came<input type="date" max={today()} className={INPUT} value={f.on || today()} onChange={(e) => setF({ ...f, on: e.target.value })} /></label>
          <label className="text-xs text-muted">Name<input className={INPUT} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="text-xs text-muted">Email<input type="email" className={INPUT} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="text-xs text-muted">Company<input className={INPUT} value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></label>
          <label className="text-xs text-muted sm:col-span-2">What they ask<textarea rows={2} maxLength={2000} className={INPUT} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
          <div><Button size="sm" disabled={busy || f.name.trim().length < 2 || f.body.trim().length < 3} onClick={() => void run('data_request_log', { p_kind: f.kind, p_body: f.body, p_name: f.name, p_email: f.email, p_company: f.company, p_source: f.source, p_on: f.on || today() }, 'Saved.')}>Save</Button></div>
        </div>
      )}
      {waiting.length === 0 && <p className="px-5 py-4 text-sm text-muted">Nothing is waiting.</p>}
      {waiting.map((r) => {
        const due = dueLine(r.due_on, today())
        return (
          <div key={r.id} className="space-y-2 border-b border-line px-5 py-4 last:border-0">
            <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold text-heading">{r.no}. {r.kind} data</span><Badge tone={due.late ? 'critical' : due.soon ? 'warn' : 'neutral'} label={due.text} /><span className="text-xs text-muted">{who(r)} · {r.source}, {fmtDate(r.asked_on)}</span></div>
            <p className="whitespace-pre-wrap text-sm text-body">{r.body}</p>
            {open === r.id ? (
              <div className="space-y-2">
                <label className="block text-xs text-muted">Reply{r.asked_by ? ', shown to the person in their portal' : `. Send it to the person yourself${r.person_email ? ` (${r.person_email})` : ''}`}<textarea rows={6} maxLength={4000} className={INPUT} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy || reply.trim().length < 10 || reply.includes('[')} onClick={() => void run('data_request_answer', { p_id: r.id, p_done: true, p_reply: reply }, `Request ${r.no} answered.`)}>Done, send the reply</Button>
                  <Button size="sm" variant="secondary" disabled={busy || reply.trim().length < 10 || reply.includes('[')} onClick={() => void run('data_request_answer', { p_id: r.id, p_done: false, p_reply: reply }, `Request ${r.no} refused, with the reason.`)}>Refuse, send the reason</Button>
                  <Button size="sm" variant="ghost" onClick={() => setOpen('')}>Cancel</Button>
                  {reply.includes('[') && <span className="self-center text-xs text-muted">Fill in the part between [ ] first.</span>}
                </div>
              </div>
            ) : <Button size="sm" variant="secondary" onClick={() => { setOpen(r.id); setReply(usualReply(r, company)) }}>Answer</Button>}
          </div>
        )
      })}
      {past.length > 0 && (
        <details className="border-t border-line px-5 py-3 text-sm"><summary className="cursor-pointer font-medium text-heading">Answered ({past.length})</summary>
          <ul className="mt-2 space-y-3">{past.map((r) => <li key={r.id}><p className="text-heading">{r.no}. {r.kind} data, {who(r)} <span className="text-xs text-muted">· {r.status} by {r.answered_by} on {fmtDate((r.answered_at ?? '').slice(0, 10))}</span></p><p className="whitespace-pre-wrap text-xs text-body">{r.reply}</p></li>)}</ul>
        </details>
      )}
    </Card>
  )
}
