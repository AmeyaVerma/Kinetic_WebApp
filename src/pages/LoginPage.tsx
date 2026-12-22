import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, Mail } from 'lucide-react'
import { AuthShell, authButton, authInput, authLabel } from '../components/ui/AuthShell'
import { clearSignedIn, markSignedIn } from '../lib/authTransition'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { setStayIn, stayIn } from '../lib/device'
import { hostCompanyKind } from '../lib/hostCompany'
import { brandedLoginKind } from '../lib/companyAddress'
import { loginBrand } from '../lib/loginBrand'
import { PORTAL_KINDS } from '../lib/portalHost'
import { isAgentLoginPath, isNotRecognised, pickerUrl } from '../lib/portalHost'
import { loginKind } from '../lib/loginBrand'
import { reducedMotion } from '../components/ui/motion'

/**
 * RKS animation 60: after a successful sign-in the Sign in button shows a tick that draws itself, for a moment, while the app opens.
 * The sign-in is not held back at all: a copy of the button is laid over the page for ~450 ms and fades away (the page under it moves on
 * as before, so the globe and the login-out fade are untouched). RKS sign-in page only; nothing under reduce motion.
 */
function signedInTick(btn: HTMLButtonElement | null) {
  if (!btn || !btn.isConnected || loginKind() !== 'rks' || reducedMotion() || typeof btn.animate !== 'function') return
  const r = btn.getBoundingClientRect()
  const ghost = btn.cloneNode(false) as HTMLElement
  ghost.removeAttribute('type')
  ghost.removeAttribute('disabled')
  ghost.setAttribute('aria-hidden', 'true')
  Object.assign(ghost.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '9999', pointerEvents: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', opacity: '1' })
  ghost.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="30" stroke-dashoffset="30"/></svg>Signed in'
  document.body.appendChild(ghost)
  ghost.querySelector('path')?.animate([{ strokeDashoffset: 30 }, { strokeDashoffset: 0 }], { duration: 280, easing: 'ease-out', fill: 'forwards' })
  ghost.animate([{ opacity: 1 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], { duration: 450, easing: 'ease-in', fill: 'forwards' }).onfinish = () => ghost.remove()
  window.setTimeout(() => ghost.remove(), 800)
}

/* 20 Dec (Ameya): after signing in, everyone starts on Home. The login form shows at whatever address the browser
   was on (a sign-out or an expired session on Finance left /finance/overview there), and the app used to open that
   page. Resetting the address to / sends staff to their landing page (LANDING, Home for most roles) and portal
   users to their portal home. A reload while signed in still keeps the page; this runs only on a real sign-in. */
function openHomeAfterSignIn() {
  try { if (window.location.pathname !== '/') window.history.replaceState(null, '', '/') } catch { /* old browser: leave the address */ }
}

/**
 * Sign in. There is no public sign-up: an Admin adds people (Users & Roles, Add member) and they set their own password from the link they are sent.
 * The first field takes a username or an email; a username is turned into its email on the server.
 */
type Mode = 'signin' | 'forgot'

export function LoginPage() {
  // Siddharth 20 Dec: the company chooser's code is fetched while the sign-in is open, so nothing blank sits between sign-in and the cards
  useEffect(() => { void import('./CompanyChooserPage') }, [])
  const { signIn, sendPasswordReset } = useAuthStore()
  const [mode, setMode] = useState<Mode>('signin')
  const [who, setWho] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitBtn = useRef<HTMLButtonElement>(null)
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
        // Siddharth 20 Dec "the screen goes white": the app switches screens as soon as the session arrives, which can be before signIn
        // returns, so the flag is set first (and cleared on a failed sign-in) and the sign-in screen stays up instead of a white loader.
        markSignedIn()
        const { error } = await signIn(email, password)
        if (error) { clearSignedIn(); setError(error) }
        else { signedInTick(submitBtn.current); markSignedIn(); openHomeAfterSignIn() }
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
  // Subdomains v2 (22 Dec): on a company address the page says "Customer login" for the companies that have customers; Fedrex has none.
  const own = brandedLoginKind()
  const customerPage = own !== null && !agentPage && PORTAL_KINDS[own].includes('customer')
  const signInTitle = customerPage ? 'Customer login' : 'Sign in'
  const signInSub = customerPage ? `${loginBrand(own).name}. Staff sign in here too. Use your username or email and password.` : 'Use your username or email and password.'
  return (
    <AuthShell
      title={forgot ? 'Reset your password' : agentPage ? 'Agent sign in' : signInTitle}
      subtitle={forgot ? "We'll email you a link to set a new one." : agentPage ? 'For agent offices. Your logins come from Kinetic Mumbai.' : signInSub}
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
        <button ref={submitBtn} type="submit" disabled={busy} className={authButton}>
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
      {hostCompanyKind() && !own && (
        <p className="mt-5 text-center text-xs text-text-muted" data-testid="choose-company">
          Booking with another company? <a href={pickerUrl(window.location.hostname)} className="font-semibold text-accent hover:underline">Choose company</a>
        </p>
      )}
    </AuthShell>
  )
}
