import { useCallback, useEffect, useRef, useState } from 'react'
import { Banner, BTN, BTN_MAIN, Empty, FIELD, LABEL, MONO, PCard, ROWS } from '../portalShell/PortalShell'
import { Chip, type ChipVariant } from '../ui/Chip'
import { Loading } from '../ui/Loading'
import { decidePortalHblDraft, listPortalHblDrafts, portalHblDraftUrl, type PortalHblDraft } from '../../lib/hblDraftReview'
import { fmtDateTime } from '../../lib/dates'
import { notePortal } from '../portalShell/portalApi'

const when = (iso: string | null) => (iso ? fmtDateTime(iso) : '')

const TONE: Record<string, ChipVariant> = { Waiting: 'customs', Approved: 'delivered', Correction: 'hold' }
const STATUS: Record<string, string> = { Waiting: 'Waiting for you', Approved: 'Approved', Correction: 'Correction sent' }

/**
 * W3: HBL drafts sent to this customer for approval (migration 0650). The server decides which drafts this login may see
 * (its own bookings only) and whether it may answer. Approve, or type what needs correcting. `draft`: what this company calls it.
 */
export function HblDraftApprovals({ onCount, draft = 'HBL draft' }: { onCount?: (waiting: number) => void; draft?: string }) {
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

  if (rows === undefined) return <PCard><Loading rows={2} /></PCard>
  if (rows === null || rows.length === 0) return <PCard pad={false}><Empty>No {draft}s yet. When one is ready, it appears here for you to approve or correct.</Empty></PCard>

  const least = draft === 'BL draft' ? 5 : 3 // the database asks for as many letters (SQL 3710)
  const correct = (d: PortalHblDraft) => { setOpen(d.id); setConfirm(null); setText(''); setMsg(null) }
  return (
    <PCard pad={false}>
      <ul className={ROWS}>
        {rows.map((d) => (
          <li key={d.id} className="px-5 py-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-0 flex-1 max-md:basis-full">
                <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold"><span className={MONO}>{d.booking_ref}</span><Chip variant={TONE[d.status] ?? 'booked'}>{STATUS[d.status] ?? d.status}</Chip></p>
                <p className="mt-1 text-[13px] text-text-muted">{d.pol || '—'} → {d.pod || '—'} · version {d.version} · sent {when(d.sent_at)}</p>
                {d.decided_at && <p className="text-[13px] text-text-muted">{d.status === 'Approved' ? 'Approved' : 'Correction sent'} by {d.decided_by_name || 'your team'} on {when(d.decided_at)}</p>}
                {!d.can_open && <p className="text-[13px] text-text-muted">This draft has been replaced or taken back.</p>}
                {d.status === 'Waiting' && !d.can_answer && <p className="text-[13px] text-text-muted">Your login is view-only. Your company Admin or an Operations login can approve it.</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {d.can_open && <button type="button" className={BTN} onClick={() => void view(d)}>View draft</button>}
                {open !== d.id && confirm !== d.id && ((d.can_answer && d.can_open) || d.can_correct) && <button type="button" className={BTN} onClick={() => correct(d)}>Ask for a correction</button>}
                {d.can_answer && d.can_open && open !== d.id && confirm !== d.id && <button type="button" className={BTN_MAIN} onClick={() => { setConfirm(d.id); setOpen(null); setMsg(null) }}>Approve</button>}
              </div>
            </div>
            {confirm === d.id && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-card border border-border p-3 text-[13px]">
                <span className="min-w-0 flex-1 max-md:basis-full">Approve version {d.version} for {d.booking_ref}? Your name and the time are recorded.</span>
                <button type="button" className={BTN} onClick={() => setConfirm(null)}>Cancel</button>
                <button type="button" className={BTN_MAIN} disabled={busy === d.id} onClick={() => void decide(d, true)}>{busy === d.id ? 'Saving…' : 'Yes, approve'}</button>
              </div>
            )}
            {open === d.id && (
              <div className="mt-3 rounded-card border border-border p-3">
                {d.status === 'Approved' && <p className="mb-2 text-[13px]">This takes back the approval. We send you a new draft to approve.</p>}
                <label className={LABEL} htmlFor={`corr-${d.id}`}>What needs correcting</label>
                <textarea id={`corr-${d.id}`} className={`mt-1 ${FIELD}`} rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: consignee address should read …" />
                <div className="mt-2 flex flex-wrap justify-end gap-2">
                  <button type="button" className={BTN} onClick={() => setOpen(null)}>Cancel</button>
                  <button type="button" className={BTN_MAIN} disabled={busy === d.id || text.trim().length < least} onClick={() => void decide(d, false)}>{busy === d.id ? 'Sending…' : 'Send correction'}</button>
                </div>
              </div>
            )}
            {d.status === 'Correction' && d.correction && <p className="mt-2 whitespace-pre-wrap text-[13px]"><b className="font-medium">You asked:</b> {d.correction}</p>}
            {msg?.id === d.id && <div className="mt-3 [&>*]:mb-0"><Banner tone={msg.bad ? 'bad' : 'ok'}>{msg.text}</Banner></div>}
          </li>
        ))}
      </ul>
    </PCard>
  )
}
