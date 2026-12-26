import { useState } from 'react'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { DialogFocus } from '../ui/DialogFocus'
import { Modal } from '../ui/Modal'
import { stopAtBadDate } from '../../lib/badDate'
import { fmtDate } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'

/**
 * Import Prepaid and Export Collect: the agent collects the freight, so the House BL and the DO wait until the agent's confirmation is marked here (SQL 3521):
 * the day, a note, a file if there is one. Who marked it is kept, and a confirmation taken back stays in the list with its reason.
 * On an NVOCC booking (bookingId) and on a freight booking (ffId). The database checks everything again.
 */
export interface AgentConfirmation { id: string; agent: string | null; on: string; note: string | null; path: string | null; file: string | null; by: string; at: string; undone_at: string | null; undone_by: string | null; undo_reason: string | null; may_undo: boolean; /** what the agent typed on the portal (SQL 3844) */ amount?: number | null; currency?: string | null; by_agent?: boolean }

/** White on Kinetic's light teal is too pale in dark mode (2.5 to 1); dark ink on it is 6 to 1 or more */
export const DARK_INK = 'dark:!text-[#04211d]'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const sum = (x: AgentConfirmation) => (x.amount == null ? '' : `: ${x.currency ?? ''} ${Number(x.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const link = 'min-h-6 font-semibold text-link underline-offset-2 hover:underline max-md:min-h-10'

export function AgentCollected({ bookingId, ffId, bookingRef, list, mayConfirm, onChanged }: {
  bookingId?: string; ffId?: string; bookingRef: string; list: AgentConfirmation[]; mayConfirm: boolean; onChanged: (said: string) => void
}) {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [open, setOpen] = useState<'mark' | 'undo' | null>(null)
  const [day, setDay] = useState(today)
  const [note, setNote] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const live = list.find((x) => !x.undone_at) ?? null
  const old = list.filter((x) => x.undone_at)
  const bucket = bookingId ? 'booking-documents' : 'ff-doc-files'
  const start = (what: 'mark' | 'undo') => { setOpen(what); setErr(''); setNote(''); setFile(null); setDay(today()) }

  const save = async () => {
    if (open === 'undo') {
      if (note.trim().length < 5) { setErr('Write why you take it back.'); return }
      setBusy(true); setErr('')
      const { error } = await supabase.rpc('kl_agent_collected_undo', { p_id: live!.id, p_reason: note })
      setBusy(false)
      if (error) { setErr(error.message); return }
      setOpen(null); onChanged('The confirmation is taken back.'); return
    }
    if (stopAtBadDate()) return
    if (!day) { setErr('Give the day the agent confirmed it.'); return }
    setBusy(true); setErr('')
    let path: string | null = null
    if (file) {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      path = bookingId ? `${bookingId}/agent-collection/${Date.now()}_${safe}` : `${company}/agent-collection/${ffId}/${Date.now()}_${safe}`
      const up = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type || undefined })
      if (up.error) { setBusy(false); setErr(`The file did not upload, so nothing was saved: ${up.error.message}`); return }
    }
    const { error } = await supabase.rpc('kl_agent_collected', { p_booking: bookingId ?? null, p_ff: ffId ?? null, p_on: day, p_note: note || null, p_path: path, p_file: file?.name ?? null })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setOpen(null); onChanged('Marked: the agent has collected.')
  }
  const show = (p: string) => void openInTab(async () => (await supabase.storage.from(bucket).createSignedUrl(p, 120)).data?.signedUrl)

  return (
    <div className="text-[13px]" data-testid="agent-collected">
      {live
        ? <p className="text-text">
            <b className="font-semibold">{live.agent ?? 'The agent'}</b> confirmed on {fmtDate(live.on)} that the freight is collected{sum(live)}. {live.by_agent ? `Sent on the portal by ${live.by}.` : `Marked by ${live.by}.`}{live.note ? ` ${live.note}` : ''}
            {live.path && <> <button type="button" className={link} onClick={() => show(live.path!)}>Open {live.file ?? 'the file'}</button></>}
            {live.may_undo && <> <button type="button" className={link} data-testid="agent-undo" onClick={() => start('undo')}>Take back</button></>}
          </p>
        : mayConfirm
          ? <Button size="sm" className={`min-h-9 max-md:min-h-10 ${DARK_INK}`} data-testid="agent-mark" onClick={() => start('mark')}>Agent has collected</Button>
          : <p className="text-text-muted">Documents, Accounts or an Admin marks it.</p>}
      {old.map((x) => <p key={x.id} className="mt-1 text-[12px] text-text-muted">{x.by_agent ? 'Sent on the portal' : 'Marked'} by {x.by} for {fmtDate(x.on)}{sum(x)}, taken back by {x.undone_by} on {fmtDate(x.undone_at)}: {x.undo_reason}</p>)}
      <Modal open={!!open} onClose={() => setOpen(null)} title={open === 'undo' ? 'Take back the confirmation' : 'Agent has collected'} subtitle={open === 'undo' ? `${bookingRef}: the release waits again` : `${bookingRef}: the agent told us the freight is collected`}
        footer={<><Button variant="secondary" onClick={() => setOpen(null)}>Cancel</Button><Button className={DARK_INK} disabled={busy} data-testid="agent-save" onClick={() => void save()}>{open === 'undo' ? 'Take back' : 'Mark collected'}</Button></>}>
        <DialogFocus />
        <div className="space-y-4 text-[13px] font-medium text-text">
          {open === 'mark' && <label className="block">Day the agent confirmed it<DateInput className="mt-1 max-w-48" value={day} max={today()} onChange={setDay} /></label>}
          <label className="block">{open === 'undo' ? 'Why is it taken back?' : 'Note (optional)'}
            <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={open === 'undo' && !!err} aria-describedby={err ? 'agent-err' : undefined}
              placeholder={open === 'undo' ? undefined : 'For example: by email from the agent'} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-[16px] font-normal text-text md:text-[14px]" /></label>
          {open === 'mark' && <label className="block">File from the agent (optional)
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block min-h-10 w-full text-[13px] font-normal text-text-2" /></label>}
          {err && <p id="agent-err" role="alert" className="font-medium text-danger">{err}</p>}
        </div>
      </Modal>
    </div>
  )
}
