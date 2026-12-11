import { useCallback, useEffect, useState } from 'react'
import { Ship } from 'lucide-react'
import { Card } from '../ui/Card'
import { Modal } from '../ui/Modal'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'

type Group = { party_id: string; party_name: string | null; party_email: string | null; vessel: string; voyage: string; eta: string | null; bookings: { id: string; ref: string; containers: number }[]; queued: boolean }
const FROM = 'system@rks-global.com'

const subjectOf = (g: Group) => `Arrival notice: ${g.vessel || 'vessel'}${g.voyage ? ` / ${g.voyage}` : ''}${g.eta ? `, ETA ${fmtDate(g.eta)}` : ''}`
const bodyOf = (g: Group) =>
  `Dear ${g.party_name ?? 'Sir / Madam'},\n\nYour cargo is expected to arrive on ${g.vessel || 'the vessel'}${g.voyage ? ` voyage ${g.voyage}` : ''}${g.eta ? ` on ${fmtDate(g.eta)}` : ''}.\n\n` +
  `Bookings:\n${g.bookings.map((b) => `  - ${b.ref}${b.containers ? ` (${b.containers} container${b.containers === 1 ? '' : 's'})` : ''}`).join('\n')}\n\n` +
  `Please keep your clearing documents ready. We will confirm once the delivery order is available.\n\nRegards,\nRKS Global`

/** A3: one arrival notice per customer per vessel. Preview, then Queue. Sending is OFF: queued notices wait in the outbox. */
export function ArrivalNoticesCard() {
  const [groups, setGroups] = useState<Group[] | null>(null)
  // Wave 3: imports arriving soon whose documents are not all in yet; their notice stays locked (0680)
  const [blocked, setBlocked] = useState<{ ff_id: string; ref: string; customer: string | null; eta: string | null; missing: string[] }[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void Promise.resolve(supabase.rpc('rks_arrival_groups')).then(({ data }) => setGroups(Array.isArray(data) ? (data as Group[]) : []), () => setGroups([])) }, [])
  useEffect(() => { load(); void Promise.resolve(supabase.rpc('rks_arrival_blocked')).then(({ data, error }) => setBlocked(!error && Array.isArray(data) ? (data as typeof blocked) : []), () => setBlocked([])) }, [load])
  const key = (g: Group) => `${g.party_id}|${g.vessel}|${g.voyage}`
  const queue = async (g: Group) => {
    setBusy(key(g)); setMsg(null)
    const { data, error } = await supabase.rpc('rks_queue_arrival_notice', { p_party: g.party_id, p_vessel: g.vessel, p_voyage: g.voyage, p_subject: subjectOf(g), p_body: bodyOf(g) })
    setBusy(null)
    if (error) { setMsg(error.message); return }
    setMsg(data === 'no_address' ? `${g.party_name} has no email address on file, so nothing was queued to send.` : data === 'already' ? 'Already queued.' : 'Queued. Sending is switched off, so it waits.')
    load()
  }
  const pending = (groups ?? []).filter((g) => !g.queued).length
  return (
    <>
      <Card className="cursor-pointer p-4" onClick={() => setOpen(true)}>
        <div className="flex items-center gap-1.5 text-xs font-medium text-mut"><Ship size={13} /> Arrival notices</div>
        <div className="my-1.5 text-[28px] font-bold leading-tight text-ink">{groups == null ? '—' : pending}</div>
        <div className="text-xs text-mut">to send, one per customer per vessel</div>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} wide title="Arrival notices" subtitle={`Sending is switched off. Notices are kept ready from ${FROM}.`}>
        {msg && <p className="mb-3 rounded-btn bg-surface-2 px-3 py-2 text-[13px]">{msg}</p>}
        {groups && groups.length === 0 && <p className="py-6 text-center text-sm text-muted">No imports arriving in the next 14 days without an arrival notice.</p>}
        {blocked.length > 0 && (
          <div className="mb-3 rounded-card border border-wa/40 bg-wa/10 p-3">
            <p className="text-sm font-semibold text-heading">Locked: documents missing ({blocked.length})</p>
            <ul className="mt-1 space-y-1 text-[12px]">
              {blocked.map((b) => <li key={b.ff_id}><a className="font-mono font-medium text-link hover:underline" href={`/freight/${b.ref}`}>{b.ref}</a> <span className="text-muted">{b.customer ?? ''}{b.eta ? ` · ETA ${fmtDate(b.eta)}` : ''} · missing {b.missing.join(', ')}</span></li>)}
            </ul>
          </div>
        )}
        <ul className="space-y-3">
          {(groups ?? []).map((g) => (
            <li key={key(g)} className="rounded-card border border-line p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-heading">{g.party_name} <span className="font-normal text-muted">· {g.vessel || 'no vessel'}{g.voyage ? ` / ${g.voyage}` : ''}{g.eta ? ` · ETA ${fmtDate(g.eta)}` : ''}</span></p>
                  <p className="text-[12px] text-muted">To: {g.party_email ?? 'no email address on file'} · {g.bookings.length} booking{g.bookings.length === 1 ? '' : 's'}</p>
                </div>
                <button type="button" disabled={g.queued || busy === key(g)} onClick={() => void queue(g)} className="shrink-0 rounded-btn border border-line px-3 py-1.5 text-[12px] font-medium text-link hover:bg-surface-2 disabled:opacity-50">{g.queued ? 'Queued' : 'Queue notice'}</button>
              </div>
              <pre className="mt-2 whitespace-pre-wrap rounded-btn bg-surface-2 p-2.5 text-[12px] text-body">{`From: ${FROM}\nSubject: ${subjectOf(g)}\n\n${bodyOf(g)}`}</pre>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  )
}
