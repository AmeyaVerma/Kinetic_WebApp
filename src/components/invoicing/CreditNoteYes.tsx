import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { fmtDate } from '../../lib/dates'
import { useCompanyKind } from '../../lib/company'
import { useOpsRole } from '../ops/role'

/**
 * A credit note needs no approval, but where an invoice is settled only because of one, the DO waits for an admin's yes (audit F6, SQL 3311). Said on the note
 * itself, and as a card on Invoice approvals. The database holds the block and decides who may say yes.
 */
interface NoteForDo { id: string; ref: string; against: string; party: string | null; currency: string; total: number; reason: string | null; by: string | null; on: string; ff_id: string | null; booking: string | null; open: boolean; holds: boolean; nvocc?: boolean; yes_at: string | null; yes_by: string | null }
const read = async (id: string | null): Promise<NoteForDo[]> => {
  const { data, error } = await supabase.rpc('rks_credit_notes_for_do', id ? { p_note: id } : {})
  return error || !Array.isArray(data) ? [] : (data as NoteForDo[])
}
const amount = (n: NoteForDo) => `${n.currency === 'INR' ? '₹' : `${n.currency} `}${Number(n.total).toLocaleString(n.currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** On an issued credit note. */
export function CreditNoteDoLine({ noteId }: { noteId: string }) {
  const [n, setN] = useState<NoteForDo | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const { admin } = useOpsRole()
  const load = useCallback(async () => { setN((await read(noteId))[0] ?? null) }, [noteId])
  useEffect(() => { void load() }, [load])
  if (!n || (!n.holds && !n.yes_at)) return null
  const say = async (on: boolean) => {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('rks_credit_note_say_yes', { p_note: noteId, p_on: on })
    setBusy(false)
    if (error) setErr(error.message); else await load()
  }
  return (
    <div data-testid="credit-note-do" className={`flex flex-wrap items-center justify-between gap-3 rounded-btn border px-3 py-2.5 text-[13px] ${n.yes_at ? 'border-line' : 'border-accent-orange'}`}>
      <p className="min-w-0 flex-1 text-heading">{n.yes_at
        ? <><b className="font-semibold">Counts for the {n.nvocc ? 'House BL and the DO' : 'DO'}.</b> An Admin said yes on {fmtDate(n.yes_at)}{n.yes_by ? ` (${n.yes_by})` : ''}.</>
        : <><b className="font-semibold">The {n.nvocc ? 'release' : 'DO'} of {n.booking ?? 'this booking'} waits.</b> {n.against} is settled only by this credit note, so an Admin has to say yes before the {n.nvocc ? 'House BL or the DO' : 'DO'} can go.</>}</p>
      {admin && <Button size="sm" variant={n.yes_at ? 'ghost' : 'primary'} disabled={busy} data-testid="credit-note-yes" onClick={() => void say(!n.yes_at)}>{n.yes_at ? 'Take the yes back' : 'Yes, the DO may go'}</Button>}
      {err && <p role="alert" className="w-full text-danger">{err}</p>}
    </div>
  )
}

/** Admins, on Invoice approvals: every credit note a DO is waiting for. Nothing shows when there is none. */
export function CreditNotesForDoCard() {
  const rks = useCompanyKind() !== 'fedrex'
  const { admin } = useOpsRole()
  const [rows, setRows] = useState<NoteForDo[]>([])
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState('')
  const on = rks && admin
  const load = useCallback(async () => { setRows(await read(null)) }, [])
  useEffect(() => { if (on) void load(); else setRows([]) }, [on, load])
  if (!on || (!rows.length && !said)) return null
  const yes = async (n: NoteForDo) => {
    setBusy(n.id); setSaid(null)
    const { data, error } = await supabase.rpc('rks_credit_note_say_yes', { p_note: n.id, p_on: true })
    setBusy('')
    setSaid(error ? { ok: false, text: error.message } : { ok: true, text: String(data) })
    await load()
  }
  return (
    <Card className="overflow-hidden" data-testid="credit-notes-for-do">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-[15px] font-semibold text-text">Credit notes the DO is waiting for</h2>
        <p className="mt-0.5 text-fs-table text-text-muted">The invoice is settled only by the credit note. The DO can go once you say yes.</p>
      </div>
      {said && <p role={said.ok ? 'status' : 'alert'} className={`flex items-center gap-1.5 px-4 pt-3 text-fs-table font-medium ${said.ok ? 'text-ok' : 'text-danger'}`}>{said.ok && <Check size={15} aria-hidden="true" />}{said.text}</p>}
      <ul className="divide-y divide-[color:var(--row-line)]">
        {rows.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3">
            <div className="min-w-0 flex-1 basis-64">
              <p className="truncate text-[15px] font-semibold text-text">{n.party ?? 'Customer'}</p>
              <p className="text-fs-table text-text-muted"><Link to={`/accounts?invoice=${n.id}`} className="font-semibold text-link hover:underline">{n.ref}</Link> on {n.against}{n.booking ? ` · ${n.booking}` : ''} · {fmtDate(n.on)}{n.by ? ` by ${n.by}` : ''}</p>
              {n.reason && <p className="mt-0.5 break-words text-fs-table text-text">{n.reason}</p>}
            </div>
            <p className="font-bold tabular-nums text-text">{amount(n)}</p>
            <Button className="min-h-10" disabled={!!busy} onClick={() => void yes(n)}>{busy === n.id ? 'One moment…' : 'Yes, the DO may go'}</Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}
