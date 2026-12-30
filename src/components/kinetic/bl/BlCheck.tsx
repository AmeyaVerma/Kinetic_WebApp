import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Booking } from '../../../lib/types'
import { fmtDateTime } from '../../../lib/dates'
import { bkDate } from '../../rks-booking/ui'
import { decideRelease, klRpc } from '../../../pages/kinetic/klRelease'
import type { BlType } from '../../../lib/pdf/strings/bl'
import type { BlChecks, KlBlRow } from './useKlBl'
import { CheckRow, ReasonPop, type Mark } from './parts'
import { LineMblCheck } from './LineMblCheck'
import type { OurSignature } from './OurSignature'
import { sendBl, useBlApprovalsOn } from '../../../lib/blApprovals'
import type { Shown } from '../../../lib/blShown'

export const BL_KINDS: BlType[] = ['Draft', 'Original', 'Surrender', 'Seaway', 'Express']

/** What is worked out on the screen itself: a line per check, with what puts it right. */
export interface Own { id: string; title: string; ok: boolean; text: string; /** it may go out like this, but look first */ warn?: boolean; fix?: { label: string; run: () => void }; to?: { label: string; href: string } }

const said = (s: { by: string | null; at: string | null; reason?: string | null }) => `${s.by ?? 'An Admin'}${s.at ? `, ${fmtDateTime(s.at)}` : ''}${s.reason ? `: ${s.reason}` : ''}`
type Pop = 'ask' | 'pass' | 'decline' | 'mto' | 'reject' | 'send'

/** The lines the server answers for, and whether each is done. Shared by the checklist and by the Issue button. */
export function serverLines(row: KlBlRow, c: BlChecks | null, kyc: string | null) {
  const mine = c?.bls.find((b) => b.bl_id === row.id) ?? null
  const house = row.role === 'House'
  const paid = !house || (!!c && !c.paid.problem)
  const mto = !house || (!!c && (!c.mto.problem || !!mine?.mto_pass))
  return { mine, paid, mto, booking: [...(c?.booking ?? []), ...(kyc ? [kyc] : [])], sign: mine?.sign ?? null }
}

/** Step 4: one list of everything that is needed before the BL goes out. */
export function BlCheck({ booking, row, own, checks, checksError, kyc, admin, canWrite, me, open, customer, customerOpen = false, onType, onDone, beforeAsk, ours, shown, si }: {
  booking: Booking; row: KlBlRow; own: Own[]; checks: BlChecks | null; checksError: boolean; kyc: string | null; admin: boolean; canWrite: boolean; me: string
  /** how many lines are still open, the approval not counted */ open: number; /** the customer's approval of the draft (SQL 3820) */ customer?: ReactNode; /** the customer has not approved the draft, so nobody can approve the BL yet */ customerOpen?: boolean
  onType: (t: BlType) => void; onDone: () => Promise<void>; /** saves what is typed before the BL is sent or approved */ beforeAsk: () => Promise<boolean>
  /** our signature goes on with the approval (SQL 3720); null: with the PIN, as before */ ours: OurSignature | null
  /** what the BL says, box by box: kept with the request, so that the next time only the changes have to be read */ shown?: Shown
  /** what differs from the customer's SI, in one line: said, never a stop */ si?: { ok: boolean; text: string } | null
}) {
  const [pop, setPop] = useState<Pop | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const s = serverLines(row, checks, kyc), draft = row.status === 'Draft', blScreen = useBlApprovalsOn()
  const after = async (e: string | null) => { if (!e) { window.dispatchEvent(new Event('kl-release-changed')); await onDone() } return e }
  const run = async (f: () => Promise<string | null>) => { setBusy(true); setErr(''); const e = await after(await f()); setBusy(false); if (e) { setErr(e); await onDone() } }
  const rpc = async (fn: string, args: Record<string, unknown>) => (await klRpc(fn, args)).error
  const btn = (label: string, go: () => void, main = false, off = '') => <button key={label} type="button" className={`blm-btn ${main ? 'is-main' : ''}`} disabled={busy || !!off} title={off || undefined} onClick={go}>{label}</button>

  const p = checks?.paid, asked = p?.asked ?? null
  const paidText = !checks ? (checksError ? 'Could not be checked just now. Reload to try again.' : 'Checking…')
    : p!.problem ? p!.problem : p!.passed ? `Passed by ${said(p!.passed)}` : p!.paid_on ? `Paid ${bkDate(p!.paid_on)}` : 'Nothing is unpaid'
  const m = checks?.mto, pass = s.mine?.mto_pass
  const noDate = [!m?.certificate && 'certificate', !m?.insurance && 'insurance'].filter(Boolean).join(' and ')
  const mtoText = !checks ? 'Checking…' : m!.problem ? (pass ? `Passed by ${said(pass)}` : m!.problem) : noDate ? `No valid-till date saved for the ${noDate}. ${admin ? 'Type it in Company settings.' : 'An Admin types it in Company settings.'}` : `Valid till ${bkDate([m!.certificate!, m!.insurance!].sort()[0])}`

  const sign = s.sign, st = sign?.state ?? 'none', type = row.bl_type
  const signMark: Mark = st === 'approved' ? 'ok' : open > 0 || type === 'Draft' ? 'later' : admin && st !== 'waiting' ? 'later' : 'open'
  const said0 = st === 'approved' ? `Approved by ${said({ by: sign!.by, at: sign!.at })}`
    : st === 'waiting' ? `Waiting for an Admin. Sent by ${said({ by: sign!.asked_by, at: sign!.asked_at })}`
      : st === 'rejected' ? `Not approved by ${said({ by: sign!.by, at: null, reason: sign!.reason })}`
        : open > 0 || type === 'Draft' ? (st === 'changed' ? 'The BL was changed, so it is asked for again when everything above is done' : 'Asked for when everything above is done')
          : admin ? `Issuing it is your approval${ours ? ', and puts our signature on it' : ''}` : st === 'changed' ? 'The BL was changed after it was sent or approved. Send it again.' : ours ? 'An Admin approves it first, and that puts our signature on it' : 'The BL carries our signature, so an Admin approves it first'
  const signText = !ours ? said0 : !draft && st !== 'approved' ? ours.note || said0 : st === 'approved' ? [said0, ours.note].filter(Boolean).join('. ') : st === 'waiting' && admin && !customerOpen ? `${said0}. Approving it puts our signature on.` : said0

  return (
    <>
      {type !== 'RFS' || !draft ? null : <p className="mb-3 text-[13.5px] text-text-2">This BL has the old type RFS. Choose one of the types below.</p>}
      <fieldset className="mb-4" disabled={!canWrite || !draft || busy}>
        <legend className="blm-lab">{draft ? 'Issue as' : 'Issued as'}</legend>
        <div className="blm-seg">{(draft ? BL_KINDS : [type]).map((t) => <label key={t}><input type="radio" name="blm-type" value={t} checked={type === t} onChange={() => onType(t)} />{t}</label>)}</div>
      </fieldset>
      <ul>
        {own.map((o) => <CheckRow key={o.id} id={o.id} mark={!o.ok ? 'open' : o.warn ? 'warn' : 'ok'} title={o.title} text={o.text}
          action={(!o.ok || o.warn) && draft && (o.fix && canWrite ? <button type="button" className="blm-btn" aria-label={`${o.fix.label}: ${o.title}`} onClick={o.fix.run}>{o.fix.label}</button> : o.to ? <Link className="blm-btn" to={o.to.href}>{o.to.label}</Link> : undefined)} />)}
        {row.role === 'House' && <CheckRow id="paid" mark={s.paid ? 'ok' : 'open'} fold title="Charges paid" text={paidText} after={asked && p?.problem ? `Asked by ${said(asked)}` : undefined} action={p?.problem && draft && (admin
          ? asked ? <>{btn('Decline', () => setPop('decline'))}{btn('Allow', () => void run(() => decideRelease(asked.id, true, me)))}</> : btn('Pass with a reason', () => setPop('pass'))
          : asked ? undefined : canWrite ? btn('Ask Admin', () => setPop('ask')) : undefined)} />}
        {row.role === 'House' && <CheckRow id="mto" mark={!s.mto ? 'open' : noDate && !pass ? 'note' : 'ok'} fold title="MTO papers" text={mtoText} action={m?.problem && !pass && draft && admin ? btn('Pass with a reason', () => setPop('mto')) : undefined} />}
        {s.booking.map((t, i) => <CheckRow key={t} id={`booking-${i}`} mark="open" fold title="On the booking" text={t} action={draft && <Link className="blm-btn" to={`/nvocc/${encodeURIComponent(booking.id)}`}>Open the booking</Link>} />)}
        {draft && checks?.weight && own.some((o) => o.id === 'weights' && o.ok) && <CheckRow id="booking-weight" mark="note" title="Weights on the booking" text={checks.weight} action={<Link className="blm-btn" to={`/nvocc/${encodeURIComponent(booking.id)}`}>Open the booking</Link>} />}
        {si && <CheckRow id="si" mark={si.ok ? 'ok' : 'note'} title="SI from customer" text={si.text} />}
        <LineMblCheck booking={booking} canWrite={canWrite} />
        {customer}
        {(draft || sign) && <CheckRow id="sign" mark={ours?.missing ? 'note' : draft ? signMark : 'ok'} title="Admin approval" text={draft && st === 'waiting' && customerOpen ? `${signText}. It can be approved once the customer has approved the draft.` : signText} action={!draft ? undefined : ours?.missing && ours.button ? ours.button
          : st === 'waiting' && admin ? <>{btn('Send back', () => setPop('reject'))}{btn('Approve', () => void run(async () => ((await beforeAsk()) ? (await decideRelease(sign!.approval_id!, true, me)) || (await ours?.afterApproval(), null) : 'What you typed is not saved yet. Try again.')), false, customerOpen ? 'The customer has not approved the draft yet' : '')}</>
            : !admin && canWrite && type !== 'Draft' && open === 0 && st !== 'waiting' && st !== 'approved' ? btn('Send for approval', () => setPop('send'), true) : undefined} />}
      </ul>
      {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}

      {pop === 'ask' && <ReasonPop title="Ask an Admin to let the BL out before payment" note="Your reason goes with the request." button="Send to Admin" placeholder="For example: regular customer, pays every Friday" onClose={() => setPop(null)} run={async (r) => after(await rpc('kl_request_release', { p_booking: booking.dbId, p_reason: r, p_what: 'BL' }))} />}
      {pop === 'pass' && <ReasonPop title="Let the BL out before payment" note={p?.problem ?? undefined} button="Pass" placeholder="Why it may go out unpaid" onClose={() => setPop(null)} run={async (r) => after(await rpc('kl_release_pass', { p_booking: booking.dbId, p_reason: r, p_what: 'BL' }))} />}
      {pop === 'decline' && asked && <ReasonPop title="Decline the request" button="Decline" placeholder="Tell them why" onClose={() => setPop(null)} run={async (r) => after(await decideRelease(asked.id, false, me, r))} />}
      {pop === 'mto' && <ReasonPop title="Issue this BL after the MTO date" note={m?.problem ?? undefined} button="Pass this BL" placeholder="Why it may go out" onClose={() => setPop(null)} run={async (r) => after(await rpc('kl_bl_pass_mto', { p_bl: row.id, p_reason: r }))} />}
      {pop === 'reject' && sign?.approval_id && <ReasonPop title="Send the BL back" button="Send back" placeholder="What has to be corrected" onClose={() => setPop(null)} run={async (r) => after(await decideRelease(sign.approval_id!, false, me, r))} />}
      {pop === 'send' && <ReasonPop need={false} title={`Send BL ${row.bl_number ?? ''} for approval`} note={`An Admin checks the ${type} BL as it stands now.${ours ? ' The approval puts our signature on it.' : ''} If anything on it changes after that, it is sent again.`} button="Send for approval" onClose={() => setPop(null)}
        optional={blScreen ? 'Note to the Admin, optional' : undefined} placeholder={blScreen ? 'For example: gross weight corrected' : undefined} run={async (r) => { if (!(await beforeAsk())) return 'What you typed is not saved yet. Try again in a moment.'; return after(await sendBl(row.id, shown ?? null, r)) }} />}
    </>
  )
}
