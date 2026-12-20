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
    </AuthShell>
    </div>
  )
}
