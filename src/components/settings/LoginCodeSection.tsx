import { useEffect, useState } from 'react'
import { getLoginMethod, setLoginMethod, type LoginCodeMethod } from '../../lib/loginOtp'

/** "How I get my sign-in code". Email now; the authenticator app for people who already use one; phone is coming. The choice only matters once the sign-in code is switched on for the company. */
export function LoginCodeSection() {
  const [method, setMethod] = useState<LoginCodeMethod>('email')
  const [msg, setMsg] = useState('')
  useEffect(() => { void getLoginMethod().then(setMethod) }, [])
  const pick = async (m: Exclude<LoginCodeMethod, 'phone'>) => {
    setMsg(''); const prev = method; setMethod(m)
    const err = await setLoginMethod(m)
    if (err) { setMethod(prev); setMsg(err) } else setMsg('Saved.')
  }
  const row = (m: LoginCodeMethod, title: string, note: string, disabled = false) => (
    <label key={m} className={`flex items-start gap-3 rounded-btn border border-border px-3 py-2.5 ${disabled ? 'opacity-60' : 'cursor-pointer hover:bg-surface-head'}`}>
      <input type="radio" name="login-code-method" className="mt-1" checked={method === m} disabled={disabled} onChange={() => m !== 'phone' && void pick(m)} />
      <span><span className="block text-fs-body font-medium text-text">{title}</span><span className="block text-xs text-text-muted">{note}</span></span>
    </label>
  )
  return (
    <section className="rounded-card border border-border bg-surface p-5" data-testid="login-code-method">
      <h2 className="text-fs-section font-semibold text-text">How I get my sign-in code</h2>
      <p className="mt-1 text-fs-body text-text-muted">After your password, you enter a one-time code. Choose where it comes from.</p>
      <div className="mt-3 space-y-2">
        {row('email', 'Email', 'A 6-digit code is mailed to your login email each time you sign in.')}
        {row('authenticator', 'Authenticator app', 'Use the app you already set up under Two-factor sign-in above.')}
        {row('phone', 'Text message to my phone', 'Coming soon.', true)}
      </div>
      {msg && <p className="mt-2 text-xs text-text-muted">{msg}</p>}
    </section>
  )
}
