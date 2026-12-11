import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { roleRequiresMfa, roleNeedsTwoStepForMoney, twoStepState, TWO_STEP_SETUP_PATH, type TwoStepState } from '../../lib/mfa'
import { Link } from 'react-router-dom'
import { Lock, ShieldAlert } from 'lucide-react'
import { useCurrentUser } from '../../store/useAuthStore'
import { TwoFactorSection } from '../settings/TwoFactorSection'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import type { Role } from '../../lib/types'
import { useCompanyKind } from '../../lib/company'

type State = 'loading' | 'ok' | 'enrol' | 'verify'

/**
 * Two-factor enforcement (REQ-019). Ships switched off: it does nothing unless
 * security_settings.mfa_enforced is true AND the person's role is in
 * MFA_REQUIRED_ROLES. When it applies, someone with no verified factor sees
 * only the enrolment screen, and someone with a factor who has not entered a
 * code this session sees only the code prompt. Nothing else renders.
 */
export function MfaGate({ role, onSignOut, children }: { role: Role; onSignOut: () => void; children: ReactNode }) {
  const [state, setState] = useState<State>('loading')
  const kind = useCompanyKind()

  const check = useCallback(async () => {
    // K1 (plan default O4): two-factor is required for Admins at Kinetic only, switched on at go-live by
    // security_settings.mfa_enforced_kinetic_admins. The older company-wide switch (mfa_enforced, off) still works as before.
    const kineticAdmin = kind === 'kinetic' && role === 'admin'
    if (!roleRequiresMfa(role) && !kineticAdmin) return setState('ok')
    const { data: rows } = await supabase.from('security_settings').select('key, value').in('key', ['mfa_enforced', 'mfa_enforced_kinetic_admins'])
    const on = (k: string) => (rows ?? []).find((r) => r.key === k)?.value === true
    if (!((roleRequiresMfa(role) && on('mfa_enforced')) || (kineticAdmin && on('mfa_enforced_kinetic_admins')))) return setState('ok')
    const { data: factors } = await supabase.auth.mfa.listFactors()
    const verified = (factors?.totp ?? []).filter((f) => f.status === 'verified')
    if (verified.length === 0) return setState('enrol')
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    setState(aal?.currentLevel === 'aal2' ? 'ok' : 'verify')
  }, [role, kind])

  useEffect(() => {
    void check()
  }, [check])

  if (state === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <p className="text-sm text-muted">Checking sign-in security…</p>
      </div>
    )
  }
  if (state === 'ok') return <>{children}</>

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <div className="w-full max-w-xl space-y-4">
        <div className="rounded-card border border-line bg-surface p-6 text-center shadow-card">
          <h1 className="text-base font-semibold text-heading">
            {state === 'enrol' ? 'Set up two-factor sign-in' : 'Enter your two-factor code'}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {state === 'enrol'
              ? 'Your role requires two-factor sign-in. Set it up below; you can use the system as soon as it is confirmed.'
              : 'Open your authenticator app and enter the 6-digit code.'}
          </p>
          <button onClick={onSignOut} className="mt-4 text-xs font-medium text-link hover:underline">
            Sign out
          </button>
        </div>
        {state === 'enrol' ? <EnrolPanel onDone={check} /> : <CodePrompt onDone={check} />}
      </div>
    </div>
  )
}

/** The existing enrolment card; re-check periodically for a verified factor. */
function EnrolPanel({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = window.setInterval(onDone, 4000)
    return () => window.clearInterval(t)
  }, [onDone])
  return <TwoFactorSection />
}

function CodePrompt({ onDone, bare = false }: { onDone: () => void; bare?: boolean }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const { data: factors } = await supabase.auth.mfa.listFactors()
    const factor = (factors?.totp ?? []).find((f) => f.status === 'verified')
    if (!factor) {
      setBusy(false)
      return onDone()
    }
    const ch = await supabase.auth.mfa.challenge({ factorId: factor.id })
    if (ch.error || !ch.data) {
      setBusy(false)
      return setError(ch.error?.message ?? 'Could not start the check.')
    }
    const v = await supabase.auth.mfa.verify({ factorId: factor.id, challengeId: ch.data.id, code: code.trim() })
    setBusy(false)
    if (v.error) return setError('That code was not accepted. Try again.')
    onDone()
  }

  return (
    <form onSubmit={submit} className={bare ? 'text-left' : 'rounded-card border border-line bg-surface p-6 shadow-card'}>
      <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
      {error && <p className="mt-2 text-xs text-accent-coral">{error}</p>}
      <Button type="submit" disabled={busy || code.length < 6} className="mt-3 w-full justify-center disabled:opacity-50">
        {busy ? 'Checking…' : 'Verify'}
      </Button>
      <BackupCodeUse onDone={onDone} />
    </form>
  )
}

/** F6: lost phone. A backup code removes the authenticator and sends the person to the set-up screen. */
function BackupCodeUse({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('mfa_use_backup_code', { p_code: code })
    setBusy(false)
    if (error) return setMsg(error.message)
    if (data === 'ok') { await supabase.auth.refreshSession(); return onDone() }
    setMsg(data === 'locked' ? 'Too many wrong codes. Try again in 15 minutes, or ask an Admin to reset your two-factor.' : 'That backup code was not accepted.')
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="mt-3 block w-full text-center text-xs font-medium text-link hover:underline">Lost your phone? Use a backup code</button>
  return (
    <div className="mt-4 border-t border-line pt-3 text-left">
      <p className="mb-1.5 text-xs text-muted">Enter one backup code. You will then set up a new authenticator. If you have no codes, ask an Admin to reset your two-factor.</p>
      <TextInput value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX" className="font-mono" />
      {msg && <p className="mt-1.5 text-xs text-accent-coral">{msg}</p>}
      <Button type="button" size="sm" className="mt-2" disabled={busy || code.trim().length < 5} onClick={() => void go()}>{busy ? 'Checking…' : 'Use backup code'}</Button>
    </div>
  )
}

/* ------------------------------------------------------------------------------------------------
 * W1 (Wave 2): two-step for Admins before money pages and Users and Roles open (spec section 6:
 * "Require two-step sign-in for Admins before money pages and Users and Roles open").
 * Unlike MfaGate above (whole app, switched by security_settings), this gate is always on for Admins
 * and only covers the page or card it wraps. Other roles pass straight through: their access to these
 * pages is decided by Guard, the ticks and the server.
 * ---------------------------------------------------------------------------------------------- */

// The last person whose code was seen this session, so moving between money pages does not flash the check each time.
let okFor: string | null = null

/** Where this session stands on two-step; checks again when the sign-in changes (for example after the code is entered). */
export function useTwoStepState(active: boolean, userId: string | undefined) {
  const [res, setRes] = useState<{ for: boolean; v: TwoStepState | 'loading' }>({ for: active, v: active ? (okFor && okFor === userId ? 'ok' : 'loading') : 'ok' })
  const check = useCallback(async () => {
    if (!active) return setRes({ for: false, v: 'ok' })
    const v = await twoStepState()
    okFor = v === 'ok' ? userId ?? null : null
    setRes({ for: true, v })
  }, [active, userId])
  useEffect(() => {
    void check()
    if (!active) return
    // Supabase asks that no other auth call runs inside this callback, so the check waits a tick.
    const { data } = supabase.auth.onAuthStateChange(() => { window.setTimeout(() => void check(), 0) })
    return () => data.subscription.unsubscribe()
  }, [check, active])
  // Until a check has run for the current setting, an active gate counts as still checking (never open by default).
  const state: TwoStepState | 'loading' = !active ? 'ok' : res.for ? res.v : okFor && okFor === userId ? 'ok' : 'loading'
  return { state, check }
}

/**
 * Wraps a money page (Rates, Invoicing, SOA, Zoho sync, profit) or Users and Roles. An Admin who has not entered
 * the two-step code this session sees the code box; an Admin with no two-step set up sees "Set up two-step to open
 * this page" with a link to Settings > Security. Nothing inside renders (and nothing inside loads) until then.
 * variant "card" is the small form for a block inside a page, such as the Home money cards.
 */
export function AdminTwoStepGate({ what = 'This page', variant = 'page', enabled = true, children }: { what?: string; variant?: 'page' | 'card'; /** false lets everything through (for tabs where only some are money) */ enabled?: boolean; children: ReactNode }) {
  const user = useCurrentUser()
  const active = enabled && roleNeedsTwoStepForMoney(user?.role)
  const { state, check } = useTwoStepState(active, user?.id)
  if (!active || state === 'ok') return <>{children}</>
  if (state === 'loading') {
    return variant === 'page' ? (
      <div className="flex min-h-[50vh] items-center justify-center"><p className="text-fs-body text-text-muted">Checking two-step sign-in…</p></div>
    ) : (
      <div className="col-span-full rounded-card border border-border bg-surface px-5 py-4"><p className="text-fs-body text-text-muted">Checking two-step sign-in…</p></div>
    )
  }
  return <TwoStepLock state={state} what={what} variant={variant} onDone={check} />
}

function TwoStepLock({ state, what, variant, onDone }: { state: Exclude<TwoStepState, 'ok'>; what: string; variant: 'page' | 'card'; onDone: () => void }) {
  const [open, setOpen] = useState(variant === 'page')
  const title = state === 'setup' ? (variant === 'page' ? 'Set up two-step to open this page' : 'Set up two-step to see this') : state === 'verify' ? 'Enter your two-step code' : 'Two-step sign-in could not be checked'
  const text =
    state === 'setup'
      ? `${what} shows money or access and opens for Admins only after a two-step code. Set up two-step sign-in once in Settings > Security, then enter the code once each time you sign in.`
      : state === 'verify'
      ? `${what} opens after you enter the 6-digit code from your authenticator app. You enter it once per sign-in.`
      : 'The page stays shut until the check works. Try again in a moment.'
  const body = (
    <>
      <div className={`flex items-center justify-center rounded-full bg-surface-head text-warning ${variant === 'page' ? 'mx-auto mb-4 h-11 w-11' : 'h-9 w-9 shrink-0'}`}>
        {state === 'setup' ? <ShieldAlert size={variant === 'page' ? 20 : 18} aria-hidden="true" /> : <Lock size={variant === 'page' ? 20 : 18} aria-hidden="true" />}
      </div>
      <div className={variant === 'page' ? '' : 'min-w-0 flex-1'}>
        <p className="text-fs-section font-semibold text-text">{title}</p>
        <p className="mt-1.5 text-fs-body text-text-muted">{text}</p>
        {state === 'setup' && (
          <Link to={TWO_STEP_SETUP_PATH} className="mt-4 inline-block rounded-btn bg-primary px-3 py-1.5 text-fs-body font-medium text-primary-ink hover:bg-primary-hover">
            Go to Settings &gt; Security
          </Link>
        )}
        {state === 'error' && (
          <button type="button" onClick={onDone} className="mt-4 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">
            Try again
          </button>
        )}
        {state === 'verify' && !open && (
          <button type="button" onClick={() => setOpen(true)} className="mt-3 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">
            Enter code
          </button>
        )}
        {state === 'verify' && open && <div className="mx-auto mt-4 max-w-xs"><CodePrompt bare onDone={onDone} /></div>}
      </div>
    </>
  )
  if (variant === 'card') {
    return <div className="col-span-full flex items-start gap-3 rounded-card border border-border bg-surface px-5 py-4" data-testid="two-step-lock">{body}</div>
  }
  return (
    <div className="flex min-h-[50vh] items-center justify-center" data-testid="two-step-lock">
      <div className="w-full max-w-md rounded-card border border-border bg-surface px-8 py-10 text-center">{body}</div>
    </div>
  )
}

/**
 * W1: warning card on Settings for Admins. Shows when two-step sign-in is off for this Admin (checked live) or,
 * as last recorded on their profiles, for other active Admins. Shows nothing when all Admins have it on.
 */
export function TwoStepAdminWarning({ onSetUp, className = '' }: { onSetUp?: () => void; className?: string }) {
  const user = useCurrentUser()
  const active = roleNeedsTwoStepForMoney(user?.role)
  const { state } = useTwoStepState(active, user?.id)
  const [others, setOthers] = useState<string[]>([])
  const uid = user?.id
  useEffect(() => {
    if (!active || !uid) return
    let gone = false
    void supabase
      .from('profiles')
      .select('id, name, email')
      .eq('role', 'admin')
      .neq('status', 'Suspended')
      .eq('mfa_enabled', false)
      .neq('id', uid)
      .then(({ data }) => {
        if (!gone) setOthers(((data ?? []) as { name: string | null; email: string | null }[]).map((r) => r.name || r.email || 'An Admin'))
      })
    return () => { gone = true }
  }, [active, uid])
  if (!active) return null
  const meOff = state === 'setup'
  if (!meOff && others.length === 0) return null
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-card border border-warning bg-chip-customs-bg px-5 py-4 text-chip-customs-fg ${className}`} data-testid="two-step-warning">
      <ShieldAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 text-fs-body">
        <p className="font-semibold">Two-step sign-in is off{meOff ? ' for you' : ''}{meOff && others.length ? ' and for other Admins' : !meOff ? ' for other Admins' : ''}</p>
        {meOff && (
          <p className="mt-1">Rates, Invoicing, SOA, Zoho sync, profit and Users and Roles stay shut for you until you set it up.</p>
        )}
        {others.length > 0 && (
          <p className="mt-1">
            {others.length === 1 ? '1 other Admin has' : `${others.length} other Admins have`} it off: {others.join(', ')}. They see the same lock on those pages until they set it up.
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {meOff && (onSetUp ? (
            <button type="button" onClick={onSetUp} className="font-medium underline">Set up two-step now</button>
          ) : (
            <Link to={TWO_STEP_SETUP_PATH} className="font-medium underline">Set up two-step now</Link>
          ))}
          {others.length > 0 && <Link to="/admin/users" className="font-medium underline">Open Users and Roles</Link>}
        </div>
      </div>
    </div>
  )
}
