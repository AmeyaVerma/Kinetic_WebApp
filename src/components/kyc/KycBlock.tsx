import { useMdView } from '../../lib/simpleView'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldAlert, ShieldOff } from 'lucide-react'
import { useIsAdmin } from '../finance/shared'
import { fmtDate } from '../../lib/dates'
import { useFfKind } from '../../lib/company'
import { moduleOpenByTicks, useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { kycAllowDays, askOverride, blockReason, decideOverride, endOverride, grantOverride, setKycBlock, useFfGate, useKlBookingGate, useKycRequest, useKycRequestsWaiting, type KycRequestWaiting, useKycBlockSettings, useOverrides, usePartyGate, type FfGate } from '../../lib/kycBlock'

/** Same place as the KYC badge's link: RKS customer page "Documents and KYC" tab, else the party master's Documents tab. */
function useChecklistLink(): (id: string) => string {
  const rks = useFfKind() === 'rks'
  return (id) => (rks ? `/customers/${id}?tab=compliance` : `/master/parties/${id}?tab=documents`)
}

/** "Open the KYC checklist", only for someone who may open the customer's page; the others are told who can. */
function ChecklistLink({ partyId, className }: { partyId: string; className: string }) {
  const partyLink = useChecklistLink(), rks = useFfKind() === 'rks', access = useAccess()
  const viewAs = useAuthStore((s) => s.viewAsRole), me = useCurrentUser(), role = String(viewAs ?? me?.role ?? '')
  if (!moduleOpenByTicks(rks ? 'customers' : 'master', role, access)) return <span className="font-normal">The documents team or an Admin adds the papers.</span>
  return <Link to={partyLink(partyId)} target="_blank" rel="noreferrer" className={className}>Open the KYC checklist</Link>
}

/**
 * 1510 (change 5): an Admin allows one party past the KYC block for 10 days (Fedrex 30), with a reason. Shown beside every block and on
 * the party's KYC card. Staff get "Ask an Admin" in its place (SQL 2890).
 */
export function KycOverrideForm({ partyId, compact }: { partyId: string; compact?: boolean }) {
  const admin = useIsAdmin()
  const days = kycAllowDays()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!admin) return <KycAsk partyId={partyId} compact={compact} />
  if (!open) return <button type="button" data-testid="kyc-allow-open" className={`font-semibold underline ${compact ? 'text-xs' : 'text-sm'}`} onClick={() => setOpen(true)}>Allow {days} days</button>
  const save = async () => {
    setBusy(true); setErr('')
    const e = await grantOverride(partyId, reason)
    setBusy(false)
    if (e) setErr(e); else { setOpen(false); setReason('') }
  }
  return (
    <span className="mt-1 flex w-full flex-wrap items-center gap-2">
      <input
        aria-label={`Reason for allowing this party for ${days} days`}
        data-testid="kyc-allow-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (required), e.g. papers promised by Monday"
        className="min-w-[16rem] flex-1 rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading"
      />
      <button type="button" data-testid="kyc-allow-save" disabled={busy || reason.trim().length < 3} title={reason.trim().length < 3 ? 'Write a reason first' : undefined} className="rounded-btn bg-primary px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving' : `Allow for ${days} days`}</button>
      <button type="button" className="text-xs text-muted hover:underline" onClick={() => { setOpen(false); setErr('') }}>Cancel</button>
      {err && <span role="alert" className="w-full text-xs text-er">{err}</span>}
    </span>
  )
}

/** Staff: ask the Admins to let this party past the block, see the answer, and send it again while nobody has answered. */
function KycAsk({ partyId, compact }: { partyId: string; compact?: boolean }) {
  const r = useKycRequest(partyId, true)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  if (r === undefined) return null
  const send = async (why: string | null) => {
    setBusy(true); setSaid(null)
    const a = await askOverride(partyId, why)
    setBusy(false); setSaid(a)
    if (a.ok) { setOpen(false); setReason('') }
  }
  const btn = `font-semibold underline disabled:opacity-50 ${compact ? 'text-xs' : 'text-sm'}`
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="kyc-ask">
      {r?.status === 'Pending' ? <>
        <span className="text-xs font-normal">Sent to the admins on {fmtDate(r.at)}, waiting for approval.</span>
        <button type="button" className={btn} disabled={busy} data-testid="kyc-ask-again" onClick={() => void send(null)}>{busy ? 'Sending' : 'Send again'}</button>
      </> : <>
        {r?.status === 'Rejected' && <span className="text-xs font-normal">Rejected by {r.decided_by ?? 'an admin'}{r.note ? `: ${r.note}` : ''}.</span>}
        {!open && <button type="button" className={btn} data-testid="kyc-ask-open" onClick={() => setOpen(true)}>Ask an admin to approve</button>}
      </>}
      {open && r?.status !== 'Pending' && <span className="flex w-full flex-wrap items-center gap-2">
        <input aria-label="Why this should be approved without full KYC" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. papers promised by Monday" className="min-w-[14rem] flex-1 rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-xs" />
        <button type="button" disabled={busy || reason.trim().length < 3} className="rounded-btn bg-primary px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid="kyc-ask-send" onClick={() => void send(reason)}>{busy ? 'Sending' : 'Send to admins'}</button>
        <button type="button" className="text-xs text-muted hover:underline" onClick={() => setOpen(false)}>Cancel</button>
      </span>}
      {said && <span role={said.ok ? 'status' : 'alert'} className={`text-xs ${said.ok ? 'text-ok' : 'text-er'}`}>{said.text}</span>}
    </span>
  )
}

/** Invoice approvals: customers staff asked to let past the KYC block. Any Admin decides; approving lasts 10 days (Fedrex 30). */
export function KycRequestsCard() {
  const rows = useKycRequestsWaiting(useIsAdmin())
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  if (!rows.length && !said) return null
  return (
    <section data-testid="kyc-requests" className="rounded-card border border-line bg-surface p-4 shadow-card">
      <h3 className="text-sm font-semibold text-heading">KYC approvals{rows.length ? ` (${rows.length})` : ''}</h3>
      <p className="text-xs text-muted">Customers without full KYC. Approving lets them through for {kycAllowDays()} days.</p>
      <ul className="mt-1 divide-y divide-line">{rows.map((r) => <KycRequestRow key={r.id} r={r} onSaid={setSaid} />)}</ul>
      {said && <p role={said.ok ? 'status' : 'alert'} className={`mt-1 text-[13px] ${said.ok ? 'text-ok' : 'text-er'}`}>{said.text}</p>}
    </section>
  )
}
function KycRequestRow({ r, onSaid }: { r: KycRequestWaiting; onSaid: (s: { ok: boolean; text: string }) => void }) {
  const md = useMdView() // the MD view has no customer pages, so the name is not a link there
  const partyLink = useChecklistLink()
  const [no, setNo] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const decide = async (ok: boolean) => { setBusy(true); const a = await decideOverride(r.id, ok, note || null); setBusy(false); onSaid(a.ok ? { ok: true, text: `${r.party ?? 'Customer'}: ${a.text}` } : a) }
  const b = 'min-h-9 rounded-btn px-3 text-[13px] font-semibold disabled:opacity-50'
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
      <span className="min-w-0 flex-1 basis-64">
        {md ? <b className="font-semibold text-heading">{r.party ?? 'Customer'}</b> : <Link to={partyLink(r.party_id)} className="font-semibold text-link hover:underline">{r.party ?? 'Customer'}</Link>}
        <span className="block text-body">{r.reason}</span>
        <span className="block text-xs text-muted">Asked by {r.by}, {fmtDate(r.at)}{r.times > 1 ? ` · sent ${r.times} times` : ''} · KYC {r.status}, missing: {(r.missing ?? []).join(', ') || 'papers'}</span>
      </span>
      {no ? <span className="flex flex-wrap items-center gap-2">
        <input autoFocus aria-label="Reason for rejecting" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (optional)" className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-[13px]" />
        <button type="button" disabled={busy} className={`${b} bg-er text-white`} onClick={() => void decide(false)}>Reject</button>
        <button type="button" className="text-xs text-muted hover:underline" onClick={() => setNo(false)}>Back</button>
      </span> : <span className="flex gap-2">
        <button type="button" disabled={busy} className={`${b} bg-primary text-white`} data-testid="kyc-request-approve" onClick={() => void decide(true)}>Approve {kycAllowDays()} days</button>
        <button type="button" disabled={busy} className={`${b} border border-line text-heading`} onClick={() => setNo(true)}>Reject</button>
      </span>}
    </li>
  )
}

/** The red line beside a greyed button: why it is grey, a link to the checklist, and (Admin) Allow. */
export function KycBlockedLine({ partyId, partyName, status, missing, what }: { partyId: string; partyName?: string | null; status: string; missing: string[]; what: string }) {
  return (
    <div role="alert" data-testid="kyc-blocked" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-btn border border-red-300 bg-ers px-3 py-2 text-sm font-medium text-er">
      <ShieldOff size={14} aria-hidden="true" />
      <span>{what} blocked. {blockReason({ status, missing, partyName })}</span>
      <ChecklistLink partyId={partyId} className="underline" />
      <KycOverrideForm partyId={partyId} compact />
    </div>
  )
}

/** For a customer or bill-to picked on a form (new booking, invoice editor): the red line when blocked, else nothing. */
export function PartyKycBlockLine({ partyId, partyName, what }: { partyId: string | null | undefined; partyName?: string | null; what: string }) {
  const g = usePartyGate(partyId)
  if (!g || !partyId || !g.blocked) return null
  return <KycBlockedLine partyId={partyId} partyName={partyName} status={g.status} missing={g.missing} what={what} />
}

/**
 * The red banner on a booking. Two cases, both only while the company's block is on:
 *  - a running booking (made before the block, or under an override): it carries on, the banner says what is missing;
 *  - a booking whose documents and invoices are blocked: the banner says so and why.
 */
export function FfKycBanner({ ffDbId, className = '' }: { ffDbId: string | null | undefined; className?: string }) {
  return <BookingKycBanner g={useFfGate(ffDbId)} className={className} />
}

/** 1730: the same red banner on a Kinetic NVOCC booking (bookings table). */
export function KlKycBanner({ bookingDbId, className = '' }: { bookingDbId: string | null | undefined; className?: string }) {
  return <BookingKycBanner g={useKlBookingGate(bookingDbId)} className={className} />
}

function BookingKycBanner({ g, className }: { g: FfGate | null; className: string }) {
  const rks = useFfKind() === 'rks'
  if (!g || !(g.banner || g.blocked)) return null
  // RKS (25 Dec, booking page of mockup 5): a booking that carries on needs one line, not a red block; a press shows which papers
  if (rks && !g.blocked) return (
    <div data-testid="kyc-booking-banner" className={`${className} flex flex-wrap items-start gap-x-2 rounded-btn border border-red-300 bg-ers px-3 py-1.5 text-[13px] text-er`}>
      {/* A14: the link stands beside the fold button, not inside it */}
      <details className="min-w-0 flex-1 max-md:basis-full">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 max-md:min-h-[40px]"><ShieldAlert size={14} aria-hidden="true" className="shrink-0" />
        <span className="font-semibold">{g.missing.length ? `${g.missing.length} KYC paper${g.missing.length === 1 ? '' : 's'} missing` : `KYC ${g.status}`}{g.partyName ? ` for ${g.partyName}` : ''}</span>
        <span className="underline">Show</span></summary>
      <p className="pb-1 pt-1.5">{g.missing.join(', ') || 'Papers'}. This booking carries on; new bookings for this customer are blocked until the papers are in.{g.overrideUntil ? ` Allowed by ${g.overrideBy ?? 'an Admin'} until ${fmtDate(g.overrideUntil)}: ${g.overrideReason}` : ''}</p>
      </details>
      <ChecklistLink partyId={g.partyId} className="font-semibold underline max-md:flex max-md:min-h-[40px] max-md:items-center" />
    </div>
  )
  return (
    <div role="alert" data-testid="kyc-booking-banner" className={`${className} flex flex-wrap items-center gap-x-2 gap-y-1 rounded-btn border border-red-300 bg-ers px-3 py-2 text-sm font-medium text-er`}>
      <ShieldAlert size={15} aria-hidden="true" />
      <span className="font-semibold">KYC {g.status}{g.partyName ? ` for ${g.partyName}` : ''}.</span>
      {g.blocked
        ? <span>Documents, proformas and tax invoices on this booking are blocked. Missing: {g.missing.join(', ') || 'papers'}.</span>
        : <span>This booking carries on. Missing: {g.missing.join(', ') || 'papers'}. New bookings for this customer are blocked until the papers are in.</span>}
      {g.overrideUntil && <span className="font-normal">Allowed by {g.overrideBy ?? 'an Admin'} until {fmtDate(g.overrideUntil)}: {g.overrideReason}</span>}
      <ChecklistLink partyId={g.partyId} className="underline" />
      {g.blocked && <KycOverrideForm partyId={g.partyId} compact />}
    </div>
  )
}

/** Settings > Company: the on/off switch. Admin only. Off by default. */
export function KycBlockSwitch() {
  const admin = useIsAdmin()
  const s = useKycBlockSettings()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!admin || !s) return null
  const flip = async () => {
    const turningOn = !s.on
    if (turningOn && !window.confirm('Turn the KYC block on? From now on, customers with Partial or No KYC cannot get new bookings, proformas, tax invoices or documents. Bookings already made carry on with a red banner.')) return
    setBusy(true); setErr('')
    const r = await setKycBlock(turningOn)
    setBusy(false)
    if (r.error) setErr(r.error)
  }
  return (
    <section data-testid="kyc-block-switch" className="space-y-2 rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-heading">Block on Partial or No KYC</h3>
          <p className="text-xs text-muted">
            {s.on
              ? `On since ${s.since ? fmtDate(s.since) : 'today'}${s.by ? `, turned on by ${s.by}` : ''}. Customers and bill-to parties without full KYC cannot get new bookings, proformas, tax invoices or documents. Vendors are never blocked.`
              : 'Off. Nothing is blocked; the KYC badge still shows on bookings and invoices. Turn it on once customers have their papers in.'}
          </p>
        </div>
        <button type="button" role="switch" aria-checked={s.on} disabled={busy} onClick={() => void flip()}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${s.on ? 'bg-primary' : 'bg-surface-2 border border-line'}`}>
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${s.on ? 'translate-x-5' : 'translate-x-0'}`} />
          <span className="sr-only">{s.on ? 'Turn off' : 'Turn on'}</span>
        </button>
      </div>
      {err && <p role="alert" className="text-xs text-er">{err}</p>}
    </section>
  )
}

/** Admin home: parties allowed past the KYC block, live ones first, then those that ended in the last 30 days. */
export function KycOverridesCard() {
  const admin = useIsAdmin()
  const s = useKycBlockSettings()
  const { rows } = useOverrides(admin)
  const [err, setErr] = useState('')
  const partyLink = useChecklistLink()
  if (!admin || !rows || (!s?.on && rows.length === 0)) return null
  const live = rows.filter((r) => r.active)
  const past = rows.filter((r) => !r.active)
  return (
    <section data-testid="kyc-overrides" className="rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">KYC overrides</h3>
        <span className="text-xs text-muted">{live.length} live · each lasts {kycAllowDays()} days</span>
      </div>
      {live.length === 0 && <p className="text-xs text-muted">No party is allowed past the KYC block right now. Use Allow {kycAllowDays()} days on a blocked booking, invoice or the party's KYC card.</p>}
      <ul className="divide-y divide-line">
        {live.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0">
              <Link to={partyLink(r.partyId)} className="font-semibold text-link hover:underline">{r.partyName}</Link>
              <span className="ml-2 text-xs text-muted">KYC {r.status} · {r.daysLeft} day{r.daysLeft === 1 ? '' : 's'} left (ends {fmtDate(r.expiresAt)}) · by {r.grantedBy ?? 'Admin'}</span>
              <span className="block text-xs text-body">{r.reason}</span>
            </span>
            <button type="button" className="text-xs font-semibold text-er hover:underline" onClick={async () => { setErr(''); const e = await endOverride(r.id); if (e) setErr(e) }}>End now</button>
          </li>
        ))}
      </ul>
      {past.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted">Ended in the last 30 days ({past.length})</summary>
          <ul className="mt-1 space-y-1">
            {past.map((r) => <li key={r.id} className="text-body">{r.partyName}: ended {r.endedAt ? fmtDate(r.endedAt) : ''}{r.endedBy ? ` by ${r.endedBy}` : ' (time up)'} · {r.reason}</li>)}
          </ul>
        </details>
      )}
      {err && <p role="alert" className="mt-1 text-xs text-er">{err}</p>}
    </section>
  )
}

/** The party's KYC card: any live override, and (Admin) Allow while the block is on and the party is short. */
export function PartyKycOverrideLine({ partyId }: { partyId: string }) {
  const g = usePartyGate(partyId)
  const { rows } = useOverrides(useIsAdmin())
  if (!g || !g.enforced || !(g.status === 'Partial' || g.status === 'None')) return null
  const mine = rows?.find((r) => r.partyId === partyId && r.active)
  return (
    <div data-testid="kyc-party-override" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-btn border border-line px-3 py-2 text-xs">
      {g.overrideUntil
        ? <span className="text-body">Allowed past the KYC block until {fmtDate(g.overrideUntil)} by {g.overrideBy ?? 'an Admin'}: {g.overrideReason}</span>
        : <span className="font-medium text-er">Blocked: no new bookings, proformas, tax invoices or documents until the papers are in.</span>}
      {mine ? <button type="button" className="font-semibold text-er hover:underline" onClick={() => void endOverride(mine.id)}>End now</button> : <KycOverrideForm partyId={partyId} compact />}
    </div>
  )
}
