import { useState } from 'react'
import { useAuthStore } from '../../../store/useAuthStore'
import { fmtDateTime } from '../../../lib/dates'
import { draftConfirmed, hideSent, mailTick, newestSent, sendToCustomer, type SentDoc } from '../../../lib/klPortalDocs'
import { CheckRow } from './parts'

type Made = () => Promise<{ blob: Blob; name: string }>

/** What the row says, and whether a new draft has to go out. Plain, so a test can read it. */
export function draftSays(d: SentDoc | null, final = false): { text: string; send: string | null; tick: boolean } {
  if (!d) return { text: 'Not sent yet', send: 'Send draft to customer', tick: false }
  const sent = `Sent ${fmtDateTime(d.sent_at)}`
  if (d.status === 'Correction') return { text: `Correction from ${d.decided_by_name ?? 'the customer'}: ${d.correction ?? ''}`, send: 'Send new draft', tick: false }
  if (d.stale && final) return { text: 'Confirmed by the customer, but the booking was changed since. Put the booking back, or press Correct this BL, under More.', send: null, tick: false } // SQL 4074
  if (d.stale) return { text: `${d.status === 'Approved' ? 'Approved, but the BL was changed' : `${sent}, and the BL was changed`} since. Send a new draft.`, send: 'Send new draft', tick: true } // a tick now is a yes to the BL as it stands
  if (d.status === 'Approved') return { text: d.decided_via === 'Mail' ? `Confirmed on mail, ticked by ${d.recorded_by_name ?? 'staff'}, ${fmtDateTime(d.decided_at!)}` : `Approved by ${d.decided_by_name ?? 'the customer'}, ${fmtDateTime(d.decided_at!)}`, send: null, tick: d.decided_via === 'Mail' }
  return { text: `${sent}. Waiting for the customer.`, send: null, tick: true }
}

/** The customer's side of one House BL, in the check list: the draft and its answer before issue, the BL itself after it. */
export function BlCustomer({ bookingId, blId, draft, rows, canWrite, makeDraft, makeIssued, issuedCopyAt, unsent, plain, final = false, admin = false, onDone }: {
  /** SQL 4074: confirmed by the customer, so it changes only by a correction */ final?: boolean; admin?: boolean
  bookingId: string; blId: string; draft: boolean; rows: SentDoc[] | null; canWrite: boolean; makeDraft: Made; makeIssued: Made
  /** when the newest issued copy was made: a BL reissued later is sent again */ issuedCopyAt: string | null; /** why the signed copy cannot go from here */ unsent: string | null; /** signing by itself is off: the copy sent from here has no signature */ plain: boolean; onDone: () => Promise<void>
}) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [tick, setTick] = useState<boolean | null>(null) // shown at once, until the saved answer is read back
  const run = async (job: () => Promise<string | null>) => {
    setBusy(true); setErr('')
    const e = await job().catch((x: unknown) => (x instanceof Error && x.message ? x.message : 'The file could not be made just now. Try again.'))
    setErr(e ?? ''); await onDone(); setBusy(false); setTick(null)
  }
  const send = (slot: 'HBL_DRAFT' | 'HBL', make: Made) => void run(async () => { const f = await make(); return tenant ? sendToCustomer(tenant, bookingId, slot, blId, f.blob, f.name) : 'Sign in again.' })
  const btn = (label: string, go: () => void) => <button type="button" className="blm-btn" disabled={busy} onClick={go}>{busy ? 'One moment…' : label}</button>
  const error = err && <li className="py-2"><p role="alert" className="text-[13.5px] text-danger">{err}</p></li>
  if (!rows) return <CheckRow id="customer" mark="later" title="Customer approval" text="Checking…" />
  if (!draft) {
    const bl = newestSent(rows, 'HBL', blId), old = !!bl && !!issuedCopyAt && issuedCopyAt > bl.sent_at
    return <><CheckRow id="customer" mark={bl && !old ? 'ok' : 'open'} title="Sent to the customer" text={!bl || old ? [!bl ? 'Not sent yet.' : 'Issued again since. Send the new one.', unsent ?? (plain ? 'The copy sent from here has no signature on it. A signed one goes from More, Signing.' : '')].filter(Boolean).join(' ') : `Sent ${fmtDateTime(bl.sent_at)}${bl.sent_by_name ? ` by ${bl.sent_by_name}` : ''}`}
      action={canWrite ? <>{bl && btn('Take back', () => void run(() => hideSent(bl.id)))}{(!bl || old) && !unsent && btn('Send to customer', () => send('HBL', makeIssued))}</> : undefined} />{error}</>
  }
  const d = newestSent(rows, 'HBL_DRAFT', blId), s = draftSays(d, final)
  return <><CheckRow id="customer" mark={draftConfirmed(d) ? 'ok' : 'open'} title="Customer approval" text={s.text}
    action={!canWrite ? undefined : <>
      {d && s.tick && <label className="flex min-h-9 items-center gap-2 text-[13.5px]"><input type="checkbox" className="h-4 w-4" checked={tick ?? draftConfirmed(d)} disabled={busy || (final && !admin)} title={final && !admin ? 'Only an Admin takes the confirmation off again' : undefined} onChange={(e) => { const on = e.target.checked; setTick(on); void run(() => mailTick(d.id, on)) }} />Customer confirmed on mail</label>}
      {d?.status === 'Waiting' && !d.stale && btn('Take back', () => void run(() => hideSent(d.id)))}
      {s.send && btn(s.send, () => send('HBL_DRAFT', makeDraft))}
    </>} />{error}</>
}
