import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldAlert, ShieldOff } from 'lucide-react'
import { useIsAdmin } from '../finance/shared'
import { fmtDate } from '../../lib/dates'
import { useFfKind } from '../../lib/company'
import { blockReason, endOverride, grantOverride, setKycBlock, useFfGate, useKlBookingGate, useKycBlockSettings, useOverrides, usePartyGate, type FfGate } from '../../lib/kycBlock'

/** Same place as the KYC badge's link: RKS customer page "Documents and KYC" tab, else the party master's Documents tab. */
function useChecklistLink(): (id: string) => string {
  const rks = useFfKind() === 'rks'
  return (id) => (rks ? `/customers/${id}?tab=compliance` : `/master/parties/${id}?tab=documents`)
}

/**
 * 1510 (change 5): an Admin allows one party past the KYC block for 30 days, with a reason. Shown beside every block and on
 * the party's KYC card. Staff never see it.
 */
export function KycOverrideForm({ partyId, compact }: { partyId: string; compact?: boolean }) {
  const admin = useIsAdmin()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!admin) return null
  if (!open) return <button type="button" data-testid="kyc-allow-open" className={`font-semibold underline ${compact ? 'text-xs' : 'text-sm'}`} onClick={() => setOpen(true)}>Allow 30 days</button>
  const save = async () => {
    setBusy(true); setErr('')
    const e = await grantOverride(partyId, reason)
    setBusy(false)
    if (e) setErr(e); else { setOpen(false); setReason('') }
  }
  return (
    <span className="mt-1 flex w-full flex-wrap items-center gap-2">
      <input
        aria-label="Reason for allowing this party for 30 days"
        data-testid="kyc-allow-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (required), e.g. papers promised by Monday"
        className="min-w-[16rem] flex-1 rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading"
      />
      <button type="button" data-testid="kyc-allow-save" disabled={busy || reason.trim().length < 3} className="rounded-btn bg-primary px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving' : 'Allow for 30 days'}</button>
      <button type="button" className="text-xs text-muted hover:underline" onClick={() => { setOpen(false); setErr('') }}>Cancel</button>
      {err && <span role="alert" className="w-full text-xs text-er">{err}</span>}
    </span>
  )
}

/** The red line beside a greyed button: why it is grey, a link to the checklist, and (Admin) Allow 30 days. */
export function KycBlockedLine({ partyId, partyName, status, missing, what }: { partyId: string; partyName?: string | null; status: string; missing: string[]; what: string }) {
  const partyLink = useChecklistLink()
  return (
    <div role="alert" data-testid="kyc-blocked" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-btn border border-red-300 bg-ers px-3 py-2 text-sm font-medium text-er">
      <ShieldOff size={14} aria-hidden="true" />
      <span>{what} blocked. {blockReason({ status, missing, partyName })}</span>
      <Link to={partyLink(partyId)} target="_blank" rel="noreferrer" className="underline">Open the KYC checklist</Link>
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
  const partyLink = useChecklistLink()
  if (!g || !(g.banner || g.blocked)) return null
  return (
    <div role="alert" data-testid="kyc-booking-banner" className={`${className} flex flex-wrap items-center gap-x-2 gap-y-1 rounded-btn border border-red-300 bg-ers px-3 py-2 text-sm font-medium text-er`}>
      <ShieldAlert size={15} aria-hidden="true" />
      <span className="font-semibold">KYC {g.status}{g.partyName ? ` for ${g.partyName}` : ''}.</span>
      {g.blocked
        ? <span>Documents, proformas and tax invoices on this booking are blocked. Missing: {g.missing.join(', ') || 'papers'}.</span>
        : <span>This booking carries on. Missing: {g.missing.join(', ') || 'papers'}. New bookings for this customer are blocked until the papers are in.</span>}
      {g.overrideUntil && <span className="font-normal">Allowed by {g.overrideBy ?? 'an Admin'} until {fmtDate(g.overrideUntil)}: {g.overrideReason}</span>}
      <Link to={partyLink(g.partyId)} target="_blank" rel="noreferrer" className="underline">Open the KYC checklist</Link>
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
        <span className="text-xs text-muted">{live.length} live · each lasts 30 days</span>
      </div>
      {live.length === 0 && <p className="text-xs text-muted">No party is allowed past the KYC block right now. Use Allow 30 days on a blocked booking, invoice or the party's KYC card.</p>}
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
            {past.map((r) => <li key={r.id} className="text-body">{r.partyName}: ended {r.endedAt ? fmtDate(r.endedAt) : ''}{r.endedBy ? ` by ${r.endedBy}` : ' (30 days up)'} · {r.reason}</li>)}
          </ul>
        </details>
      )}
      {err && <p role="alert" className="mt-1 text-xs text-er">{err}</p>}
    </section>
  )
}

/** The party's KYC card: any live override, and (Admin) Allow 30 days while the block is on and the party is short. */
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
