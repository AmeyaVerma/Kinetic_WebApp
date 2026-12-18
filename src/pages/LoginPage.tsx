import { useState } from 'react'
import { Eye, EyeOff, Mail } from 'lucide-react'
import { AuthShell, authButton, authInput, authLabel } from '../components/ui/AuthShell'
import { markSignedIn } from '../lib/authTransition'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { setStayIn, stayIn } from '../lib/device'
import { hostCompanyKind } from '../lib/hostCompany'
import { isAgentLoginPath, isNotRecognised, pickerUrl } from '../lib/portalHost'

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
  // Pack KA01: kinetic.shippingdesk.in/agent/login is the agent sign-in. Same form and checks, agent wording.
  const agentPage = isAgentLoginPath(window.location.pathname)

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
        else markSignedIn()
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
          <span className="rise-in flex h-14 w-14 items-center justify-center rounded-[18px] bg-accent-tint text-accent"><Mail size={24} /></span>
          <p className="text-[13px] text-text-muted">If an account exists for that email, a reset link is on its way. It works for 1 hour.</p>
          <button type="button" onClick={() => switchMode('signin')} className="text-[13px] font-semibold text-accent hover:underline">Back to sign in</button>
        </div>
      </AuthShell>
    )
  }

  const forgot = mode === 'forgot'
  return (
    <AuthShell
      title={forgot ? 'Reset your password' : agentPage ? 'Agent sign in' : 'Sign in'}
      subtitle={forgot ? "We'll email you a link to set a new one." : agentPage ? 'For agent offices. Your logins come from Kinetic Mumbai.' : 'Use your username or email and password.'}
    >
      <form onSubmit={submit}>
        <div>
          <label className={authLabel}>{forgot ? 'Work email or username' : 'Username or email'}</label>
          <div className="relative">
            <input
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={who}
              onChange={(e) => setWho(e.target.value)}
              required
              className={authInput}
            />
          </div>
        </div>
        {!forgot && (
          <div>
            <label className={authLabel}>Password</label>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className={`${authInput} pr-10`}
              />
              <button
                type="button"
                aria-label={showPw ? 'Hide password' : 'Show password'}
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
        )}
        {error && <p className="mt-3 text-xs text-danger" role="alert">{error}</p>}
        {!error && idleNotice && <p className={`mt-3 text-xs ${isNotRecognised(idleNotice) ? 'text-danger' : 'text-text-muted'}`} role={isNotRecognised(idleNotice) ? 'alert' : undefined}>{idleNotice}</p>}
        <button type="submit" disabled={busy} className={authButton}>
          {busy ? 'Please wait…' : forgot ? 'Send reset link' : 'Sign in'}
        </button>
        {!forgot && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2 text-text-muted">
              <input type="checkbox" className="accent-[color:var(--accent)]" checked={stay} onChange={(e) => setStay(e.target.checked)} />
              Stay signed in (7 days)
            </label>
            <button type="button" onClick={() => switchMode('forgot')} className="font-semibold text-accent hover:underline">
              Forgot password?
            </button>
          </div>
        )}
      </form>
      {forgot && (
        <button type="button" onClick={() => switchMode('signin')} className="mt-4 block w-full text-center text-[13px] font-semibold text-accent hover:underline">
          Back to sign in
        </button>
      )}
      {agentPage && !forgot && (
        <p className="mt-5 text-center text-xs text-text-muted">Customers sign in on the <a href="/login" className="font-semibold text-accent hover:underline">customer page</a>.</p>
      )}
      {!agentPage && !forgot && hostCompanyKind() === 'kinetic' && (
        <p className="mt-5 text-center text-xs text-text-muted">Agent office? Sign in on the <a href="/agent/login" className="font-semibold text-accent hover:underline">agent page</a>.</p>
      )}
      {/* Portal pack 2.1: on a company address, a way back to the company cards. Never says where else an email exists. */}
      {hostCompanyKind() && (
        <p className="mt-5 text-center text-xs text-text-muted" data-testid="choose-company">
          Booking with another company? <a href={pickerUrl(window.location.hostname)} className="font-semibold text-accent hover:underline">Choose company</a>
        </p>
      )}
    </AuthShell>
  )
}
