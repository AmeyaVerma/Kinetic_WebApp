import { MIN_PASSWORD, passwordProblem } from '../lib/password'
import { PasswordMeter } from '../components/ui/PasswordMeter'
import { AuthShell, authInput, authLabel } from '../components/ui/AuthShell'
import { useState } from 'react'
import { Eye, EyeOff, Mail } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { useAuthStore } from '../store/useAuthStore'

type Mode = 'signin' | 'signup' | 'forgot'

export function LoginPage() {
  const { signIn, signUp, sendPasswordReset } = useAuthStore()
  const [mode, setMode] = useState<Mode>('signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [sent, setSent] = useState(false)
  // Set by the idle timeout when it ends a session, so the person is told why
  // they are back at the sign-in screen.
  const idleNotice = useAuthStore((st) => st.authError)

  const switchMode = (m: Mode) => {
    setMode(m)
    setError('')
    setInfo('')
    setSent(false)
  }

  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try { await run() } finally { setBusy(false) }
  }
  const run = async () => {
    setError('')
    setInfo('')
    if (mode === 'signin') {
      const { error } = await signIn(email.trim(), password)
      if (error) setError(error)
    } else if (mode === 'signup') {
      const problem = passwordProblem(password)
      if (problem) { setError(problem); return }
      const { error } = await signUp(email.trim(), password, name.trim())
      if (error) {
        setError(error)
      } else {
        setInfo('Account created. If email confirmation is required, check your inbox — otherwise you\'re signed in.')
      }
    } else {
      const { error } = await sendPasswordReset(email.trim())
      if (error) setError(error)
      else setSent(true)
    }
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

  const title = mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create your account' : 'Reset your password'
  const subtitle =
    mode === 'signin' ? 'Use your work email and password.'
    : mode === 'signup' ? 'First account created becomes Admin automatically.'
    : 'We\'ll email you a link to set a new one.'
  const cta = mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'

  return (
    <AuthShell title={title} subtitle={subtitle} footer="Access is role-based — you'll only see what your role allows.">
      <form onSubmit={submit} className="space-y-3.5">
        {mode === 'signup' && (
          <div>
            <label className={authLabel}>Full name</label>
            <input type="text" name="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Siddharth Singh" required className={authInput} />
          </div>
        )}
        <div>
          <label className={authLabel}>Work email</label>
          <input type="email" name="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required className={authInput} />
        </div>
        {mode !== 'forgot' && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="block text-[12.5px] font-semibold text-heading">Password</label>
              {mode === 'signin' && (
                <button type="button" onClick={() => switchMode('forgot')} className="text-[12.5px] font-semibold text-link hover:underline">Forgot password?</button>
              )}
            </div>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                name="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                minLength={mode === 'signup' ? MIN_PASSWORD : undefined}
                className={`${authInput} pr-10`}
              />
              <button type="button" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-body">
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {mode === 'signup' && <PasswordMeter value={password} />}
          </div>
        )}
        {error && <p className="text-xs text-accent-coral" role="alert">{error}</p>}
        {!error && idleNotice && <p className="text-xs text-muted">{idleNotice}</p>}
        {info && <p className="text-xs text-primary">{info}</p>}
        <Button type="submit" disabled={busy} className="w-full justify-center disabled:opacity-60">{busy ? 'Please wait…' : cta}</Button>
      </form>

      {mode === 'forgot' ? (
        <button type="button" onClick={() => switchMode('signin')} className="mt-4 block w-full text-center text-[13px] font-semibold text-link hover:underline">Back to sign in</button>
      ) : (
        <button type="button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')} className="mt-4 block w-full text-center text-xs text-link hover:underline">
          {mode === 'signin' ? "Don't have an account? Create one" : 'Already have an account? Sign in'}
        </button>
      )}
    </AuthShell>
  )
}
