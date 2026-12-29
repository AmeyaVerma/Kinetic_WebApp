import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { fmtDate } from '../../lib/dates'
import { approvalsChanged, shortName } from '../../lib/invoiceApprovals'

/** Who approves proformas at RKS, and who gives the final yes while the Final Checker is away (audit F188, SQL 3313). Admins only; the database checks it again. */
interface Settings { first: string; second: string; third: string; stand_in: string | null; away: boolean; until: string | null; /** SQL 4044: whose one Approve gives all three */ for_all?: string | null; away_now: boolean; waiting: number; people: { id: string; name: string }[] }

export function ApproversCard() {
  const [s, setS] = useState<Settings | null>(null)
  const [d, setD] = useState<Settings | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_approver_settings')
    if (!error && data) { setS(data as Settings); setD(data as Settings) }
  }, [])
  useEffect(() => { void load() }, [load])
  if (!s || !d) return null
  const nameOf = (id: string | null) => s.people.find((p) => p.id === id)?.name ?? ''
  const final = shortName(nameOf(d.third)) || 'The Final Checker'
  const send = async (next: Settings, ok: string) => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('rks_approver_settings_set', { p: { first: next.first, second: next.second, third: next.third, stand_in: next.stand_in, away: next.away, until: next.away ? next.until : null } })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setS(data as Settings); setD(data as Settings); setMsg({ ok: true, text: ok }); approvalsChanged()
  }
  const people = (['first', 'second', 'third', 'stand_in'] as const).some((k) => d[k] !== s[k])
  const label = 'mb-1 block text-[12px] font-medium text-text-muted'
  const box = 'min-h-10 w-full rounded-input border border-border bg-surface px-2.5 text-[16px] text-text md:text-[14px]'
  const pick = (k: 'first' | 'second' | 'third' | 'stand_in', title: string) => (
    <label className="block"><span className={label}>{title}</span>
      <select className={box} value={d[k] ?? ''} disabled={busy} onChange={(e) => setD({ ...d, [k]: e.target.value })}>
        {!d[k] && <option value="">Choose</option>}
        {s.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
  )
  return (
    <Card className="space-y-4 p-4 md:p-5" data-testid="approvers-card">
      <div>
        <h2 className="text-[15px] font-semibold text-text">Who approves proformas</h2>
        <p className="mt-0.5 text-[13px] text-text-muted">Both checkers approve in any order, then the Final Checker decides. {s.for_all && nameOf(s.for_all) ? ` ${shortName(nameOf(s.for_all))} can give all three with one Approve.` : ''} Staff see only Checker 1, Checker 2 and Final Checker.</p>
      </div>
      <div className={`rounded-btn border px-3 py-3 ${s.away_now ? 'border-accent-orange' : 'border-border'}`} data-testid="approver-away">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-60 text-[14px] text-text">{s.away_now
            ? <><b className="font-semibold">{shortName(nameOf(s.third))} is away{s.until ? ` until ${fmtDate(s.until)}` : ''}.</b> {shortName(nameOf(s.stand_in))} gives the final yes.</>
            : <><b className="font-semibold">Is {shortName(nameOf(s.third))} away?</b> {shortName(nameOf(s.stand_in))} then gives the final yes until {shortName(nameOf(s.third))} is back.</>}</p>
          {s.away_now
            ? <Button disabled={busy} className="min-h-10" data-testid="approver-back" onClick={() => void send({ ...s, away: false, until: null }, `${shortName(nameOf(s.third))} is back and decides again.`)}>Back now</Button>
            : <div className="flex flex-wrap items-end gap-2">
              <label className="block"><span className={label}>Last day away (optional)</span><DateInput aria-label="Last day away" value={d.until ?? ''} onChange={(v) => setD({ ...d, until: v || null })} /></label>
              <Button variant="secondary" className="min-h-10" disabled={busy || !s.stand_in} data-testid="approver-mark-away" onClick={() => void send({ ...s, away: true, until: d.until }, `${shortName(nameOf(s.third))} is marked away. ${shortName(nameOf(s.stand_in))} gives the final yes${s.waiting ? ' and is told about what is waiting' : ''}.`)}>Mark away</Button>
            </div>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{pick('first', 'Checker 1')}{pick('second', 'Checker 2')}{pick('third', 'Final Checker')}{pick('stand_in', `Stand-in when ${final} is away`)}</div>
      {people && <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-10" disabled={busy} data-testid="approvers-save" onClick={() => void send(d, 'The approvers are changed.')}>{busy ? 'Saving…' : 'Save approvers'}</Button>
        <Button variant="ghost" className="min-h-10" disabled={busy} onClick={() => { setD(s); setMsg(null) }}>Cancel</Button>
        {s.waiting > 0 && <span className="text-[13px] text-text-muted">{s.waiting === 1 ? '1 proforma is' : `${s.waiting} proformas are`} waiting now; the new people decide on {s.waiting === 1 ? 'it' : 'them'}.</span>}
      </div>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[13px] font-medium ${msg.ok ? 'text-ok' : 'text-danger'}`}>{msg.text}</p>}
    </Card>
  )
}
