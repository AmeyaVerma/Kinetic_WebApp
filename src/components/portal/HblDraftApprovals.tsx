import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Eye, PencilLine } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { Loading } from '../ui/Loading'
import { decidePortalHblDraft, listPortalHblDrafts, portalHblDraftUrl, type PortalHblDraft } from '../../lib/hblDraftReview'
import { fmtDateTime } from '../../lib/dates'
import { notePortal } from '../portalShell/portalApi'

const when = (iso: string | null) => (iso ? fmtDateTime(iso) : '')

const TONE: Record<string, 'warn' | 'success' | 'danger' | 'neutral'> = { Waiting: 'warn', Approved: 'success', Correction: 'danger' }
const LABEL: Record<string, string> = { Waiting: 'Waiting for you', Approved: 'Approved', Correction: 'Correction sent' }

/**
 * W3: HBL drafts sent to this customer for approval (migration 0650). The server decides which drafts this login may see
 * (its own bookings only) and whether it may answer (Admin or Operations; Booker is the old name). Approve, or type what needs correcting.
 */
export function HblDraftApprovals({ onCount }: { onCount?: (waiting: number) => void }) {
  const [rows, setRows] = useState<PortalHblDraft[] | null | undefined>(undefined)
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState<{ id: string; text: string; bad?: boolean } | null>(null)

  // kept in a ref so a new callback from the parent on each render does not reload the list
  const countRef = useRef(onCount)
  countRef.current = onCount
  const load = useCallback(async () => {
    const r = await listPortalHblDrafts()
    setRows(r)
    countRef.current?.((r ?? []).filter((x) => x.status === 'Waiting').length)
  }, [])
  useEffect(() => { void load() }, [load])

  const view = async (d: PortalHblDraft) => {
    const tab = window.open('', '_blank')
    try {
      const url = await portalHblDraftUrl(d.id)
      notePortal('Opened HBL draft', d.booking_ref)
      if (tab) { tab.opener = null; tab.location.href = url } else window.open(url, '_blank', 'noopener')
    } catch (e) {
      tab?.close()
      setMsg({ id: d.id, text: e instanceof Error ? e.message : 'Could not open the draft.', bad: true })
    }
  }
  const decide = async (d: PortalHblDraft, approve: boolean) => {
    setBusy(d.id)
    const err = await decidePortalHblDraft(d.id, approve, text)
    setBusy('')
    if (err) { setMsg({ id: d.id, text: err, bad: true }); return }
    setOpen(null); setConfirm(null); setText('')
    setMsg({ id: d.id, text: approve ? 'Thank you. Your approval has been recorded and the team has been told.' : 'Thank you. Your correction has been sent to the team.' })
    await load()
  }

  if (rows === undefined) return <Card className="mt-5 p-5"><Loading rows={2} /></Card>
  if (rows === null || rows.length === 0) {
    return <Card className="mt-5 p-8 text-center text-sm text-muted">No HBL drafts are waiting for you. When a draft is ready, it appears here for you to approve or correct.</Card>
  }

  return (
    <div className="mt-5 space-y-3">
      <p className="text-xs text-muted">Check each draft house bill of lading. Approve it if everything is right, or tell us what to change.</p>
      {rows.map((d) => (
        <Card key={d.id} className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-link">{d.booking_ref}</span>
            <span className="text-xs text-body">{d.pol || '—'} → {d.pod || '—'}</span>
            <Badge tone={TONE[d.status] ?? 'neutral'} label={LABEL[d.status] ?? d.status} />
            <span className="ml-auto text-[11px] text-muted">HBL draft version {d.version} · sent {when(d.sent_at)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {d.can_open && <Button size="sm" variant="secondary" onClick={() => void view(d)}><Eye size={13} /> View draft</Button>}
            {!d.can_open && <span className="text-[11px] text-muted">This draft has been replaced or taken back by the team.</span>}
            {d.can_answer && d.can_open && confirm !== d.id && open !== d.id && (
              <>
                <Button size="sm" onClick={() => { setConfirm(d.id); setOpen(null); setMsg(null) }}><CheckCircle2 size={13} /> Approve</Button>
                <Button size="sm" variant="ghost" onClick={() => { setOpen(d.id); setConfirm(null); setText(''); setMsg(null) }}><PencilLine size={13} /> Ask for a correction</Button>
              </>
            )}
            {d.can_correct && open !== d.id && <Button size="sm" variant="ghost" onClick={() => { setOpen(d.id); setConfirm(null); setText(''); setMsg(null) }}><PencilLine size={13} /> Ask for a correction</Button>}
            {d.status === 'Waiting' && !d.can_answer && <span className="text-[11px] text-muted">Your login is view-only. Your company Admin or an Operations login can approve it.</span>}
          </div>
          {confirm === d.id && (
            <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/60 p-3 text-xs">
              <span className="text-body">Approve HBL draft version {d.version} for {d.booking_ref}? Your name and the time are recorded.</span>
              <Button size="sm" disabled={busy === d.id} onClick={() => void decide(d, true)}>{busy === d.id ? 'Saving…' : 'Yes, approve'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            </div>
          )}
          {open === d.id && (
            <div className="space-y-2">
              {d.status === 'Approved' && <p className="text-xs text-body">This takes back the approval. We send you a new draft to approve.</p>}
              <label className="block text-xs text-muted" htmlFor={`corr-${d.id}`}>What needs correcting</label>
              <textarea id={`corr-${d.id}`} className="w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: consignee address should read …" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy === d.id || text.trim().length < 3} className="disabled:opacity-50" onClick={() => void decide(d, false)}>{busy === d.id ? 'Sending…' : 'Send correction'}</Button>
                <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
              </div>
            </div>
          )}
          {d.decided_at && (
            <p className="text-xs text-body">{d.status === 'Approved' ? 'Approved' : 'Correction sent'} by {d.decided_by_name || 'your team'} on {when(d.decided_at)}</p>
          )}
          {d.status === 'Correction' && d.correction && <p className="whitespace-pre-wrap rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{d.correction}</p>}
          {msg?.id === d.id && <p className={`text-xs ${msg.bad ? 'text-red-600' : 'text-ok'}`} role="status">{msg.text}</p>}
        </Card>
      ))}
    </div>
  )
}
