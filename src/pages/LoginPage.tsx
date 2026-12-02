import { useState } from 'react'
import { Eye, EyeOff, Lock, Mail } from 'lucide-react'
import { AuthShell, authInput, authLabel } from '../components/ui/AuthShell'
import { Button } from '../components/ui/Button'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { setStayIn, stayIn } from '../lib/device'

/**
 * Sign in. There is no public sign-up: an Admin adds people (Users & Roles, Add member) and they set their own password from the link they are sent.
 * The first field takes a username or an email; a username is turned into its email on the server.
 */
type Mode = 'signin' | 'forgot'

export function LoginPage() {
  const { signIn, sendPasswordReset } = useAuthStore()
  const [mode, setMode] = useState<Mode>('signin')
  const [who, setWho] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stay, setStay] = useState(stayIn())
  // Set by the idle timeout when it ends a session, so the person is told why they are back at the sign-in screen.
  const idleNotice = useAuthStore((st) => st.authError)

  const switchMode = (m: Mode) => { setMode(m); setError(''); setSent(false) }

  const emailFor = async (identifier: string): Promise<string> => {
    const v = identifier.trim()
    if (!v || v.includes('@')) return v
    const { data } = await supabase.rpc('resolve_login', { p_identifier: v })
    return typeof data === 'string' && data ? data : v
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const email = await emailFor(who)
      if (mode === 'signin') {
        setStayIn(stay)
        const { error } = await signIn(email, password)
        if (error) setError(error)
      } else {
        const { error } = await sendPasswordReset(email)
        if (error) setError(error)
        else setSent(true)
      }
    } finally { setBusy(false) }
  }

  if (mode === 'forgot' && sent) {
    return (
      <AuthShell title="Check your inbox">
        <div className="grid justify-items-center gap-3 text-center">
          <span className="rise-in flex h-14 w-14 items-center justify-center rounded-[18px] bg-primary/10 text-primary"><Mail size={24} /></span>
          <p className="text-[13px] text-muted">If an account exists for that email, a reset link is on its way. It works for 1 hour.</p>
          <button type="button" onClick={() => switchMode('signin')} className="text-[13px] font-semibold text-link hover:underline">Back to sign in</button>
        </div>
      </AuthShell>
    )
  }

  const forgot = mode === 'forgot'
  return (
    <AuthShell
      title={forgot ? 'Reset your password' : 'Hello, Welcome'}
      subtitle={forgot ? "We'll email you a link to set a new one." : 'Sign in with your username or work email.'}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className={authLabel}>{forgot ? 'Work email or username' : 'Username or email'}</label>
          <div className="relative">
            <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={who}
              onChange={(e) => setWho(e.target.value)}
              placeholder="firstname.lastname or you@company.com"
              required
              className={`${authInput} pl-10`}
            />
          </div>
        </div>
        {!forgot && (
          <div>
            <label className={authLabel}>Password</label>
            <div className="relative">
              <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input
                type={showPw ? 'text' : 'password'}
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className={`${authInput} pl-10 pr-10`}
              />
              <button
                type="button"
                aria-label={showPw ? 'Hide password' : 'Show password'}
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-body"
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
        )}
        {error && <p className="text-xs text-accent-coral" role="alert">{error}</p>}
        {!error && idleNotice && <p className="text-xs text-muted">{idleNotice}</p>}
        <Button type="submit" disabled={busy} className="w-full justify-center py-2.5 disabled:opacity-60">
          {busy ? 'Please wait…' : forgot ? 'Send reset link' : 'Sign in'}
        </Button>
        {!forgot && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-muted">
              <input type="checkbox" className="accent-primary" checked={stay} onChange={(e) => setStay(e.target.checked)} />
              Stay signed in (30 days)
            </label>
            <button type="button" onClick={() => switchMode('forgot')} className="font-semibold text-link hover:underline">
              Forgot password?
            </button>
          </div>
        )}
      </form>
      {forgot && (
        <button type="button" onClick={() => switchMode('signin')} className="mt-4 block w-full text-center text-[13px] font-semibold text-link hover:underline">
          Back to sign in
        </button>
      )}
    </AuthShell>
  )
}
