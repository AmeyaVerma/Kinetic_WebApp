import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, X } from 'lucide-react'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { DialogFocus } from '../ui/DialogFocus'
import { Modal } from '../ui/Modal'
import { AgentCollected, DARK_INK } from './AgentCollected'
import { useAccess } from '../../lib/access'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'
import { NotSwitchedOn } from '../../pages/kinetic/KlState'
import {
  decideRelease, klRpc, loadReleaseRequests, loadReleaseState, missingFor,
  type ReleaseDoor, type ReleaseRequest, type ReleaseRow, type ReleaseState,
} from '../../pages/kinetic/klRelease'

/**
 * Release of the House BL and the DO of a Kinetic NVOCC booking (K06; on the booking's Documents tab and on the DO desk). One rule in the database (SQL 3521) answers
 * every door: this card, issuing a BL, the DO desk, a DO on the Documents tab and the Lifecycle ticks. Money can be passed by an Admin with a reason, for the BL or for
 * the DO, and only what is missing then. A paper cannot be passed: it is marked here when it is in.
 * The BLs themselves, with Mark released and Originals back, are on their own screen (BlMakerPage).
 */
type Ask = { kind: 'ask' | 'pass' | 'decline' | 'no_line_do' | 'hbl_back'; what: ReleaseDoor | ''; /** hbl_back: what the BLs in the ERP say against it */ note?: string }
const NAME: Record<ReleaseDoor, string> = { BL: 'House BL', DO: 'DO' }
const chip12 = '!text-[12px]'
const link = 'min-h-6 text-left text-[13px] font-semibold text-link underline-offset-2 hover:underline max-md:min-h-10'

/** SQL 4067: straight to the place where the consignee's factory bond is uploaded */
function BondLink({ bookingId }: { bookingId: string }) {
  const [who, setWho] = useState<{ name: string | null; code: string | null } | null>(null)
  useEffect(() => { let on = true; void supabase.rpc('kl_bond_state', { p_booking: bookingId }).then(({ data }) => { if (on) setWho(data as typeof who) }); return () => { on = false } }, [bookingId])
  if (!who?.name) return null
  return <Link className={link} data-testid="bond-link" to={who.code ? `/master/parties/${encodeURIComponent(who.code)}?tab=documents` : '/master/parties/new'}>{who.code ? 'Upload in the customer profile' : 'Add the customer'}</Link>
}

export function KlReleaseGate({ bookingId, bookingRef, onChanged, folds }: { bookingId: string; bookingRef: string; onChanged?: () => void; /** one line while nothing holds the BL or the DO (the Lifecycle tab) */ folds?: boolean }) {
  const [shown, setShown] = useState(false)
  const { can } = useAccess()
  const me = useCurrentUser()
  const [s, setS] = useState<ReleaseState | null>(null)
  const [off, setOff] = useState<{ missing: boolean; error: string | null }>({ missing: false, error: null })
  const [asks, setAsks] = useState<ReleaseRequest[]>([])
  const [ask, setAsk] = useState<Ask | null>(null)
  const [reason, setReason] = useState('')
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [g, a] = await Promise.all([loadReleaseState(bookingId), loadReleaseRequests(bookingId)])
    setS(g.state); setOff({ missing: g.missing, error: g.error }); setAsks(a)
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

  /** The BLs of the booking are looked at first: with none issued here, or with originals still out, it is asked before the mark opens the DO. */
  const markBack = async () => {
    setSaid(null); setBusy(true)
    const [{ data: b, error }, { data: r, error: e2 }] = await Promise.all([
      supabase.from('bls').select('id, bl_number, bl_type, status').eq('booking_id', bookingId).eq('role', 'House').in('status', ['Issued', 'Released']),
      supabase.from('kl_bl_surrenders').select('bl_id').eq('booking_id', bookingId).not('obl_returned_at', 'is', null)])
    setBusy(false)
    if (error || e2) { setSaid({ ok: false, text: 'The BLs of this booking could not be read just now. Nothing was marked. Try again.' }); return }
    const list = (b ?? []) as { id: string; bl_number: string | null; bl_type: string }[], back = new Set(((r ?? []) as { bl_id: string }[]).map((x) => x.bl_id))
    const still = list.filter((x) => x.bl_type === 'Original' && !back.has(x.id)).map((x) => x.bl_number ?? 'one BL')
    const note = !list.length ? 'No House BL of this booking is issued in the ERP. Mark it only if the BL was issued outside the ERP and you hold all 3 originals, or it was surrendered.'
      : still.length ? `The originals of ${still.join(' and ')} are not marked as back. This mark covers every House BL of the booking, so all of them have to be here.` : ''
    if (note) { setAsk({ kind: 'hbl_back', what: '', note }); setErr('') } else await markHbl(true)
  }
  const markHbl = (on: boolean) => run('kl_set_do_check', { p_booking: bookingId, p_check: 'hbl_surrendered', p_done: on }, on ? 'Marked: the House BL is back or surrendered.' : 'The mark is taken away.')
  const act = async () => {
    if (!ask) return
    if (ask.kind === 'hbl_back') { setAsk(null); await markHbl(true); return }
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
    if (r.key === 'hbl' && desk) return <button type="button" className={link} disabled={busy} data-testid="mark-hbl" onClick={() => void (r.ok ? markHbl(false) : markBack())}>{r.ok ? 'Take the mark away' : 'It is back or surrendered'}</button>
    if (r.key === 'deposit') return r.ok || !can('acc.receipts.use') ? null : <Link className={link} data-testid="deposit-link" to={`/nvocc/${encodeURIComponent(bookingRef)}?tab=invoicing`}>Record it under Invoicing</Link>
    if (r.key === 'bond') return r.ok ? null : <BondLink bookingId={bookingId} />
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
  const clear = !!folds && !pending && doors.every((d) => !missingFor(s, d).length), closed = clear && !shown
  const title = !ask ? '' : ask.kind === 'hbl_back' ? `${bookingRef}: is the House BL back?` : ask.kind === 'ask' ? `Ask Admin to release ${bookingRef}` : ask.kind === 'decline' ? 'Decline the release' : ask.kind === 'no_line_do' ? `${bookingRef}: no DO from the line` : `Release ${bookingRef} before payment`

  return (
    <section ref={card} tabIndex={-1} aria-label="Release of the House BL and the DO" className="rounded-card border border-border bg-surface" data-testid="kl-release-gate">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 md:px-5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-text">{imp ? 'Release of the House BL and the DO' : 'Release of the House BL'}</h2>
          <p className="mt-0.5 text-[13px] text-text-muted">{s.direction} {s.terms ?? ''}{s.terms ? (s.agent_collects ? ': the agent collects the freight' : ': we collect the freight') : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {doors.map((d) => { const open = !missingFor(s, d).length; return <Chip key={d} className={chip12} variant={open ? 'delivered' : 'hold'}>{NAME[d]}: {open ? 'can go' : 'waits'}</Chip> })}
          {clear && <button type="button" className={link} aria-expanded={!closed} onClick={() => setShown((x) => !x)}>{closed ? 'Show' : 'Fold'}</button>}
        </div>
      </header>

      {!closed && <>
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

      {(s.passes.length > 0 || pending || last?.status === 'Rejected') && (
        <dl className="space-y-1.5 border-t border-border px-4 py-3 text-[13px] md:px-5">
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
        <p className="min-w-0 flex-1 basis-64 text-[12px] text-text-muted">{moneyOpen.length > 0 ? s.may_pass ? 'You can pass unpaid or missing invoices and the agent’s confirmation, with a reason.' : 'Ask Admin: an Admin can pass unpaid or missing invoices and the agent’s confirmation, with a reason.' : 'Nothing here needs an Admin.'}{imp ? ' The original House BL back, the factory bond, the security deposit and the line’s DO are needed: nobody can pass them.' : ''}</p>
        {said && <p role={said.ok ? 'status' : 'alert'} data-testid="release-said" className={`w-full text-[13px] font-medium ${said.ok ? 'text-ok' : 'text-danger'}`}>{said.text}</p>}
      </footer>

      </>}

      <Modal open={!!ask} onClose={() => setAsk(null)} title={title} subtitle={ask?.kind === 'ask' ? 'An Admin decides. Your reason goes with the request; no amount does.' : undefined}
        footer={<><Button variant="secondary" onClick={() => setAsk(null)}>Cancel</Button><Button className={DARK_INK} disabled={busy} data-testid="release-yes" onClick={() => void act()}>{ask?.kind === 'hbl_back' ? 'Yes, it is back' : ask?.kind === 'ask' ? 'Send to an Admin' : ask?.kind === 'decline' ? 'Decline' : ask?.kind === 'no_line_do' ? 'Not needed' : 'Release'}</Button></>}>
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
          {ask?.kind === 'hbl_back' ? <p className="text-[14px]">{ask.note}</p> : <label className="block font-medium">Reason{ask?.kind === 'decline' ? '' : ' (10 letters or more)'}
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} aria-invalid={!!err} aria-describedby={err ? 'release-err' : undefined} data-testid="release-reason"
              placeholder={ask?.kind === 'decline' ? 'Tell them why' : ask?.kind === 'no_line_do' ? 'For example: our own box and slot' : 'For example: regular customer, pays every Friday'}
              className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-[16px] font-normal text-text md:text-[14px]" /></label>}
          {err && <p id="release-err" role="alert" className="font-medium text-danger">{err}</p>}
        </div>
      </Modal>
    </section>
  )
}
