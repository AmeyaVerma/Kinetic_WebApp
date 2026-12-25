import { Check } from 'lucide-react'
import { AuthShell, authButton, authInput, authLabel } from './AuthShell'

/** The sign-in screen as it looks the moment a sign-in succeeds (fields kept, button reads "Signed in" with a tick).
 *  Shown while the profile and companies load, and drawn once more over the company chooser where it flies away (Siddharth, 20 Dec). */
export function SignInHold() {
  return (
    <div className="sd-hold contents">
    <AuthShell title="Sign in" subtitle="Use your username or email and password.">
      <label className={authLabel}>Username or email</label><div className={authInput}>&nbsp;</div>
      <label className={authLabel}>Password</label><div className={authInput}>••••••••</div>
      <div className={`${authButton} inline-flex items-center justify-center gap-1.5`}><Check size={16} strokeWidth={2.6} aria-hidden="true" />Signed in</div>
      {/* the same height as the real form's "Forgot password?" line, so the card does not jump when this copy replaces it (22 Dec) */}
      <div className="mt-4 flex justify-end text-xs" aria-hidden="true"><span className="invisible font-semibold">Forgot password?</span></div>
    </AuthShell>
    </div>
  )
}
