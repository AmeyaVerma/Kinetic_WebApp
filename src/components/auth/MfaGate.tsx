import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { roleRequiresMfa } from '../../lib/mfa'
import { loginCodeNeeded, sendLoginCode, checkLoginCode } from '../../lib/loginOtp'
import { TwoFactorSection } from '../settings/TwoFactorSection'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import type { Role } from '../../lib/types'
import { gateRead } from '../../lib/gateReads'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { VeilWhileOpening } from '../ui/CompanyVeil'

type State = 'loading' | 'ok' | 'enrol' | 'verify' | 'email' | 'failed'

// the last time a code was asked for, so a re-render or a second check does not mail two codes
let lastSent = 0
let lastMask = ''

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
    // Sign-in code by email (off until security_settings.login_email_otp is on). With no mail sender connected the step is skipped, so nobody is locked out.
    const mayNeedSettings = roleRequiresMfa(role) || (kind === 'kinetic' && role === 'admin')
    const settings = mayNeedSettings ? gateRead('security_settings', useAuthStore.getState().session?.user.id) : null
    const need = await loginCodeNeeded(useAuthStore.getState().session?.user.id)
    if (need !== 'none') {
      const { data: aal0 } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      const { data: f0 } = await supabase.auth.mfa.listFactors()
      const hasTotp = (f0?.totp ?? []).some((f) => f.status === 'verified')
      if (need === 'authenticator' && hasTotp) return setState(aal0?.currentLevel === 'aal2' ? 'ok' : 'verify')
      if (Date.now() - lastSent > 20_000) {
        lastSent = Date.now()
        const r = await sendLoginCode()
        if (!r.sender) lastSent = 0 // no mail connected: skip the step and carry on as before
        else { lastMask = r.to ?? ''; return setState('email') }
      } else return setState('email')
    }
    // K1 (plan default O4): two-factor is required for Admins at Kinetic only, switched on at go-live by
    // security_settings.mfa_enforced_kinetic_admins. The older company-wide switch (mfa_enforced, off) still works as before.
    const kineticAdmin = kind === 'kinetic' && role === 'admin'
    if (!roleRequiresMfa(role) && !kineticAdmin) return setState('ok')
    const rows = (await settings!).data as { key: string; value: unknown }[] | null
    const on = (k: string) => (rows ?? []).find((r) => r.key === k)?.value === true
    if (!((roleRequiresMfa(role) && on('mfa_enforced')) || (kineticAdmin && on('mfa_enforced_kinetic_admins')))) return setState('ok')
    const { data: factors } = await supabase.auth.mfa.listFactors()
    const verified = (factors?.totp ?? []).filter((f) => f.status === 'verified')
    if (verified.length === 0) return setState('enrol')
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    setState(aal?.currentLevel === 'aal2' ? 'ok' : 'verify')
  }, [role, kind])

  // Stability check 20 Dec: a dropped connection during the check used to leave "Checking sign-in security…" on screen for good.
  // It now stops on a Try again screen. It never lets the person in on an error (fails closed).
  const run = useCallback(() => {
    setState('loading')
    check().catch(() => setState('failed'))
  }, [check])
  useEffect(() => { run() }, [run])

  if (state === 'loading') {
    return (
      <VeilWhileOpening>
        <div className="flex min-h-screen items-center justify-center bg-bg">
          <p className="text-sm text-muted">Checking sign-in security…</p>
        </div>
      </VeilWhileOpening>
    )
  }
  if (state === 'ok') return <>{children}</>
  if (state === 'failed') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-4">
        <div className="rounded-card border border-line bg-surface p-6 text-center shadow-card">
          <p className="text-sm text-heading">Could not check sign-in security. Check your connection and try again.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={run}>Try again</Button>
            <Button variant="ghost" onClick={onSignOut}>Sign out</Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <div className="w-full max-w-xl space-y-4">
        <div className="rounded-card border border-line bg-surface p-6 text-center shadow-card">
          <h1 className="text-base font-semibold text-heading">
            {state === 'enrol' ? 'Set up two-factor sign-in' : state === 'email' ? 'Enter your sign-in code' : 'Enter your two-factor code'}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {state === 'enrol'
              ? 'Your role requires two-factor sign-in. Set it up below; you can use the system as soon as it is confirmed.'
              : state === 'email'
              ? `We sent a 6-digit code to your email${lastMask ? ` (${lastMask})` : ''}. It works once and expires in 10 minutes.`
              : 'Open your authenticator app and enter the 6-digit code.'}
          </p>
          <button onClick={onSignOut} className="mt-4 text-xs font-medium text-link hover:underline">
            Sign out
          </button>
        </div>
        {state === 'enrol' ? <EnrolPanel onDone={check} /> : state === 'email' ? <EmailCodePanel onDone={check} /> : <CodePrompt onDone={check} />}
      </div>
    </div>
  )
}

/** Sign-in code by email: the code box, a Resend button, and the way back to the authenticator app for people who use one. */
function EmailCodePanel({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(30)
  useEffect(() => { if (wait <= 0) return; const t = window.setTimeout(() => setWait((w) => w - 1), 1000); return () => window.clearTimeout(t) }, [wait])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg('')
    const r = await checkLoginCode(code.trim())
    setBusy(false)
    if (!r.ok) return setMsg(r.reason ?? 'That code is not right.')
    lastSent = 0; onDone()
  }
  const resend = async () => {
    setMsg(''); setBusy(true)
    const r = await sendLoginCode()
    setBusy(false)
    if (r.error) return setMsg(r.error)
    lastSent = Date.now(); if (r.to) lastMask = r.to
    setWait(30); setMsg('A new code was sent.')
  }
  return (
    <form onSubmit={submit} className="rounded-card border border-line bg-surface p-6 shadow-card" data-testid="email-code-panel">
      <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" autoFocus />
      {msg && <p className="mt-2 text-xs text-accent-coral">{msg}</p>}
      <Button type="submit" disabled={busy || code.length < 6} className="mt-3 w-full justify-center disabled:opacity-50">{busy ? 'Checking…' : 'Verify'}</Button>
      <button type="button" disabled={busy || wait > 0} onClick={() => void resend()} className="mt-3 text-xs font-medium text-link hover:underline disabled:opacity-50 disabled:no-underline">{wait > 0 ? `Resend code (${wait}s)` : 'Resend code'}</button>
      <p className="mt-2 text-[11px] text-muted">Prefer your authenticator app? Change "How I get my sign-in code" under Security in your settings (My settings at RKS) once you are in. Not getting the email? Check spam, or ask an Admin.</p>
    </form>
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

