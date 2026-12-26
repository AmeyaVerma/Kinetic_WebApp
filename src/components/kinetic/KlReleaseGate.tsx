import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { DialogFocus } from '../ui/DialogFocus'
import { Modal } from '../ui/Modal'
import { AgentCollected, DARK_INK } from './AgentCollected'
import { useAccess } from '../../lib/access'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import {
  decideRelease, klRpc, loadReleaseRequests, loadReleaseState, missingFor, setSurrenderStep,
  type ReleaseDoor, type ReleaseRequest, type ReleaseRow, type ReleaseState,
} from '../../pages/kinetic/klRelease'

/**
 * Release of the House BL and the DO of a Kinetic NVOCC booking (K06; on the booking's Documents tab and on the DO desk). One rule in the database (SQL 3521) answers
 * every door: this card, issuing a BL, the DO desk, a DO on the Documents tab and the Lifecycle ticks. Money can be passed by an Admin with a reason, for the BL or for
 * the DO, and only what is missing then. A paper cannot be passed: it is marked here when it is in.
 */
type Ask = { kind: 'ask' | 'pass' | 'decline' | 'no_line_do'; what: ReleaseDoor | '' }
const NAME: Record<ReleaseDoor, string> = { BL: 'House BL', DO: 'DO' }
const chip12 = '!text-[12px]'
const link = 'min-h-6 text-left text-[13px] font-semibold text-link underline-offset-2 hover:underline max-md:min-h-10'

export function KlReleaseGate({ bookingId, bookingRef, onChanged }: { bookingId: string; bookingRef: string; onChanged?: () => void }) {
  const { can } = useAccess()
  const me = useCurrentUser()
  const [s, setS] = useState<ReleaseState | null>(null)
  const [off, setOff] = useState<{ missing: boolean; error: string | null }>({ missing: false, error: null })
  const [asks, setAsks] = useState<ReleaseRequest[]>([])
  const [hbls, setHbls] = useState<{ id: string; blNumber: string | null; status: string; blType: string }[]>([])
  const [surr, setSurr] = useState<Record<string, { oblAt: string | null; sentAt: string | null; confirmedAt: string | null }>>({})
  const [ask, setAsk] = useState<Ask | null>(null)
  const [reason, setReason] = useState('')
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [g, a, b, sr] = await Promise.all([
      loadReleaseState(bookingId), loadReleaseRequests(bookingId),
      supabase.from('bls').select('id, bl_number, status, bl_type').eq('booking_id', bookingId).eq('role', 'House').neq('status', 'Cancelled'),
      supabase.from('kl_bl_surrenders').select('bl_id, obl_returned_at, sent_at, confirmed_at').eq('booking_id', bookingId),
    ])
    setS(g.state); setOff({ missing: g.missing, error: g.error }); setAsks(a)
    setHbls(((b.data ?? []) as { id: string; bl_number: string | null; status: string; bl_type: string }[]).map((x) => ({ id: x.id, blNumber: x.bl_number, status: x.status, blType: x.bl_type })))
    type S = { bl_id: string; obl_returned_at: string | null; sent_at: string | null; confirmed_at: string | null }
    setSurr(Object.fromEntries(((sr.data ?? []) as S[]).map((x) => [x.bl_id, { oblAt: x.obl_returned_at, sentAt: x.sent_at, confirmedAt: x.confirmed_at }])))
  }, [bookingId])
  useEffect(() => { void load() }, [load])
  // the button just pressed is gone once the point is marked: the keyboard then stays on this card, so the next Tab is its first button, and does not jump to the top of the page
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    const t = window.setTimeout(() => { if (said && document.activeElement === document.body) card.current?.focus({ preventScroll: true }) }, 250) // after the pop-up has closed
    return () => window.clearTimeout(t)
  }, [s, said])

  if (off.missing) return <NotSwitchedOn what="The release card" file="3521" />
  if (off.error) return <p role="alert" className="text-[13px] text-danger">The release check did not load: {off.error}</p>
  if (!s) return null

  const imp = s.direction === 'Import'
  const doors: ReleaseDoor[] = imp ? ['BL', 'DO'] : ['BL']
  const desk = s.may_pass || can('kl.do_desk.use')
  const moneyOpen = doors.filter((d) => missingFor(s, d).some((r) => r.part === 'money'))
  const pending = asks.find((r) => r.status === 'Pending') ?? null
  const last = asks[0] ?? null
  const changed = (text: string) => { setSaid({ ok: true, text }); window.dispatchEvent(new Event('kl-release-changed')); void load(); onChanged?.() }
  const run = async (fn: string, args: Record<string, unknown>, ok: string) => {
    setSaid(null); setBusy(true)
    const r = await klRpc(fn, args)
    setBusy(false)
    if (r.error) setSaid({ ok: false, text: r.error }); else changed(ok)
  }
  const start = (kind: Ask['kind']) => { setAsk({ kind, what: moneyOpen.length === 1 ? moneyOpen[0] : '' }); setReason(''); setErr('') }

  const act = async () => {
    if (!ask) return
    if (reason.trim().length < (ask.kind === 'decline' ? 3 : 10)) { setErr(ask.kind === 'decline' ? 'Write the reason.' : 'Write the reason in 10 letters or more.'); return }
    setBusy(true); setErr('')
    const what = ask.what || null
    const e = ask.kind === 'ask' ? (await klRpc('kl_request_release', { p_booking: bookingId, p_reason: reason, p_what: what })).error
      : ask.kind === 'pass' ? (await klRpc('kl_release_pass', { p_booking: bookingId, p_reason: reason, p_what: what })).error
        : ask.kind === 'no_line_do' ? (await klRpc('kl_line_do_not_needed', { p_booking: bookingId, p_on: true, p_reason: reason })).error
          : await decideRelease(pending!.id, false, me?.name ?? 'Admin', reason)
    setBusy(false)
    if (e) { setErr(e); return }
    const k = ask.kind; setAsk(null)
    changed(k === 'ask' ? 'Sent to an Admin.' : k === 'decline' ? 'Declined. The person who asked sees your reason.' : k === 'no_line_do' ? 'Marked: no DO from the line is needed.' : `Passed. ${what ? `The ${NAME[what as ReleaseDoor]}` : 'Each'} can go once nothing else is missing.`)
  }
  const approve = async () => {
    setBusy(true); setSaid(null)
    const e = await decideRelease(pending!.id, true, me?.name ?? 'Admin')
    setBusy(false)
    if (e) setSaid({ ok: false, text: e }); else changed('Approved. What was asked for is passed.')
  }

  /** Where a surrendered House BL stands, in a few words (2460) */
  const surrenderLine = (h: { id: string; blType: string; status: string }) => {
    if (h.status !== 'Issued' && h.status !== 'Released') return null
    const x = surr[h.id]
    if (h.blType === 'Original' && !x?.oblAt) return null
    if (h.blType !== 'Original' && h.blType !== 'Surrender') return null
    if (x?.confirmedAt) return `Surrender confirmed by agent ${fmtDateTime(x.confirmedAt)}`
    if (x?.sentAt) return `Surrender sent to agent ${fmtDateTime(x.sentAt)}`
    return 'Surrendered, not sent to the agent yet'
  }
  const stateOf = (r: ReleaseRow) => {
    if (r.ok) return { v: 'delivered' as const, t: 'Done' }
    const bl = r.bl && !r.pass_bl, dO = imp && r.do && !r.pass_do
    if (!bl && !dO) return { v: 'arrived' as const, t: 'Passed by an Admin' }
    if (r.bl && r.do && imp && bl !== dO) return { v: 'hold' as const, t: `Missing for the ${bl ? 'House BL' : 'DO'}` }
    return { v: 'hold' as const, t: 'Missing' }
  }
  const act1 = (r: ReleaseRow) => {
    if (r.part === 'paper' && r.ok && s.do_out && !s.may_pass) return null
    if (r.key === 'agent') return <AgentCollected bookingId={bookingId} bookingRef={bookingRef} list={s.confirmations} mayConfirm={s.may_confirm} onChanged={changed} />
    if (r.key === 'hbl' && desk) return <button type="button" className={link} disabled={busy} data-testid="mark-hbl" onClick={() => void run('kl_set_do_check', { p_booking: bookingId, p_check: 'hbl_surrendered', p_done: !r.ok }, r.ok ? 'The mark is taken away.' : 'Marked: the House BL is back or surrendered.')}>{r.ok ? 'Take the mark away' : 'It is back or surrendered'}</button>
    if (r.key === 'line_do' && desk) {
      const none = r.ok && r.detail.startsWith('Not needed')
      return <span className="flex flex-wrap gap-x-4">
        {none ? s.may_pass && <button type="button" className={link} disabled={busy} onClick={() => void run('kl_line_do_not_needed', { p_booking: bookingId, p_on: false }, 'The mark is taken away.')}>Take the mark away</button>
          : <button type="button" className={link} disabled={busy} data-testid="mark-line-do" onClick={() => void run('kl_set_do_check', { p_booking: bookingId, p_check: 'line_do_received', p_done: !r.ok }, r.ok ? 'The mark is taken away.' : "Marked: the line's DO is here.")}>{r.ok ? 'Take the mark away' : 'It is here'}</button>}
        {!r.ok && s.may_pass && <button type="button" className={link} onClick={() => start('no_line_do')}>Not needed here</button>}
      </span>
    }
    return null
  }
  const title = !ask ? '' : ask.kind === 'ask' ? `Ask Admin to release ${bookingRef}` : ask.kind === 'decline' ? 'Decline the release' : ask.kind === 'no_line_do' ? `${bookingRef}: no DO from the line` : `Release ${bookingRef} before payment`

  return (
    <section ref={card} tabIndex={-1} aria-label="Release of the House BL and the DO" className="rounded-card border border-border bg-surface" data-testid="kl-release-gate">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 md:px-5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-text">{imp ? 'Release of the House BL and the DO' : 'Release of the House BL'}</h2>
          <p className="mt-0.5 text-[13px] text-text-muted">{s.direction} {s.terms ?? ''}{s.terms ? (s.agent_collects ? ': the agent collects the freight' : ': we collect the freight') : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {doors.map((d) => { const open = !missingFor(s, d).length; return <Chip key={d} className={chip12} variant={open ? 'delivered' : 'hold'}>{NAME[d]}: {open ? 'can go' : 'waits'}</Chip> })}
        </div>
      </header>

      <ul className="divide-y divide-[color:var(--row-line)]">
        {s.rows.map((r) => {
          const st = stateOf(r)
          return (
            <li key={r.key} className="flex gap-3 px-4 py-3 md:px-5" data-testid={`release-${r.key.split(':')[0]}`}>
              {r.ok ? <Check size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" /> : <X size={17} aria-hidden="true" className={`mt-0.5 shrink-0 ${st.v === 'hold' ? 'text-danger' : 'text-text-muted'}`} />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0 break-words text-[14px] font-medium text-text">{r.label}{imp && !r.bl && <span className="ml-2 text-[12px] font-normal text-text-muted">for the DO</span>}</p>
                  <Chip className={chip12} variant={st.v}>{st.t}</Chip>
                </div>
                {!(r.key === 'agent' && r.ok) && r.detail !== 'Paid.' && r.detail !== 'Made.' && <p className="mt-0.5 text-[13px] text-text-2">{r.detail}</p>}
                {act1(r) && <div className="mt-1.5">{act1(r)}</div>}
              </div>
            </li>
          )
        })}
      </ul>

      {(hbls.length > 0 || s.passes.length > 0 || pending || last?.status === 'Rejected') && (
        <dl className="space-y-1.5 border-t border-border px-4 py-3 text-[13px] md:px-5">
          {hbls.map((h) => (
            <div key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1"><dt className="text-text-muted">HBL {h.blNumber ?? ''}</dt>
              <dd className="flex flex-wrap items-center gap-x-3 text-text">{h.status}{h.blType !== 'Draft' ? ` · ${h.blType}` : ''}
                {h.status === 'Issued' && !s.bl_problem && s.may_ask && <button type="button" className={link} disabled={busy} onClick={() => void run('kl_release_bl', { p_bl: h.id }, 'House BL marked as released.')}>Mark released</button>}
                {h.blType === 'Original' && (h.status === 'Issued' || h.status === 'Released') && !surr[h.id]?.oblAt && !s.bl_problem && s.may_ask && (
                  <button type="button" className={link} onClick={() => void setSurrenderStep(h.id, 'obl_returned', true).then((e) => (e ? setSaid({ ok: false, text: e }) : changed('Originals back. The BL is now on the Surrendered list.')))}>Originals back 3/3</button>)}
                {surrenderLine(h) && <Link to="/documents?tab=bl&sub=surrendered" className={link}>{surrenderLine(h)}</Link>}</dd></div>
          ))}
          {s.passes.map((x) => <div key={x.at + x.what}><dt className="inline text-text-muted">{x.what} passed by {x.by}, {fmtDateTime(x.at)}: </dt><dd className="inline text-text">{x.reason}</dd></div>)}
          {pending && <div><dt className="inline text-text-muted">{pending.requestedBy} asked for the {pending.what}, {fmtDateTime(pending.requestedAt)}: </dt><dd className="inline text-text">{pending.reason}</dd></div>}
          {!pending && last?.status === 'Rejected' && <div><dt className="inline text-text-muted">Last request declined by {last.decidedBy ?? 'an Admin'}: </dt><dd className="inline text-text">{last.rejectReason}</dd></div>}
        </dl>
      )}

      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3 md:px-5">
        {s.may_pass && pending && <><Button className={`min-h-10 ${DARK_INK}`} disabled={busy} data-testid="release-approve" onClick={() => void approve()}>Approve the request</Button><Button className="min-h-10" variant="secondary" onClick={() => start('decline')}>Decline</Button></>}
        {s.may_pass && !pending && moneyOpen.length > 0 && <Button variant="secondary" className="min-h-10" data-testid="release-pass" onClick={() => start('pass')}>Release before payment</Button>}
        {!s.may_pass && s.may_ask && !pending && moneyOpen.length > 0 && <Button variant="secondary" className="min-h-10" data-testid="release-ask" onClick={() => start('ask')}>Ask Admin</Button>}
        {!s.may_pass && pending && <Chip className={chip12} variant="customs">Waiting for an Admin</Chip>}
        <p className="min-w-0 flex-1 basis-64 text-[12px] text-text-muted">{moneyOpen.length > 0 ? s.may_pass ? 'You can pass unpaid or missing invoices and the agent’s confirmation, with a reason.' : 'Ask Admin: an Admin can pass unpaid or missing invoices and the agent’s confirmation, with a reason.' : 'Nothing here needs an Admin.'}{imp ? ' The original House BL back and the line’s DO are papers: nobody can pass them.' : ''}</p>
        {said && <p role={said.ok ? 'status' : 'alert'} data-testid="release-said" className={`w-full text-[13px] font-medium ${said.ok ? 'text-ok' : 'text-danger'}`}>{said.text}</p>}
      </footer>

      <Modal open={!!ask} onClose={() => setAsk(null)} title={title} subtitle={ask?.kind === 'ask' ? 'An Admin decides. Your reason goes with the request; no amount does.' : undefined}
        footer={<><Button variant="secondary" onClick={() => setAsk(null)}>Cancel</Button><Button className={DARK_INK} disabled={busy} data-testid="release-yes" onClick={() => void act()}>{ask?.kind === 'ask' ? 'Send to an Admin' : ask?.kind === 'decline' ? 'Decline' : ask?.kind === 'no_line_do' ? 'Not needed' : 'Release'}</Button></>}>
        <DialogFocus />
        <div className="space-y-4 text-[13px] text-text">
          {(ask?.kind === 'ask' || ask?.kind === 'pass') && <>
            {moneyOpen.length > 1 && (
              <fieldset><legend className="font-medium">What may go</legend>
                <div className="mt-1 flex flex-wrap gap-x-5">{([['BL', 'House BL'], ['DO', 'DO'], ['', 'Both']] as const).map(([v, l]) => (
                  <label key={l} className="flex min-h-10 items-center gap-2"><input type="radio" name="release-what" checked={ask.what === v} onChange={() => setAsk({ ...ask, what: v })} />{l}</label>))}</div></fieldset>)}
            <div><p className="font-medium">Missing now, and passed by this</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-text-2">{s.rows.filter((r) => r.part === 'money' && (ask.what ? [ask.what] : moneyOpen).some((d) => missingFor(s, d as ReleaseDoor).includes(r))).map((r) => <li key={r.key}>{r.detail}</li>)}</ul>
              <p className="mt-1.5 text-[12px] text-text-muted">Another invoice made later is asked for again.</p></div></>}
          {ask?.kind === 'no_line_do' && <p className="text-text-2">Only where the box and the slot need no DO from the line. The DO then goes without it.</p>}
          <label className="block font-medium">Reason{ask?.kind === 'decline' ? '' : ' (10 letters or more)'}
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} aria-invalid={!!err} aria-describedby={err ? 'release-err' : undefined} data-testid="release-reason"
              placeholder={ask?.kind === 'decline' ? 'Tell them why' : ask?.kind === 'no_line_do' ? 'For example: our own box and slot' : 'For example: regular customer, pays every Friday'}
              className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-[16px] font-normal text-text md:text-[14px]" /></label>
          {err && <p id="release-err" role="alert" className="font-medium text-danger">{err}</p>}
        </div>
      </Modal>
    </section>
  )
}
