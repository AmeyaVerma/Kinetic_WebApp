import { MIN_PASSWORD, passwordProblem } from '../lib/password'
import { PasswordMeter } from '../components/ui/PasswordMeter'
import { useState } from 'react'
import { AuthShell, authButton, authInput, authLabel } from '../components/ui/AuthShell'
import { useAuthStore } from '../store/useAuthStore'
import { supabase } from '../lib/supabaseClient'

/** Shown after a user clicks the reset link in their email (Supabase has put
    them in a temporary recovery session). They set a new password here; on
    success we drop the recovery flag and the app routes them in normally. */
export function ResetPasswordPage() {
  const { updatePassword, clearRecoveryMode, signOut } = useAuthStore()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const problem = passwordProblem(password)
    if (problem) {
      setError(problem)
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    const { error } = await updatePassword(password)
    setBusy(false)
    if (error) {
      setError(error)
    } else {
      // Final decisions (Login): the company's Admins get a bell note that this person reset their password (SQL 1100)
      try { await supabase.rpc('password_reset_done') } catch { /* the reset itself already worked */ }
      clearRecoveryMode()
    }
  }

  return (
    <AuthShell title="Set a new password" subtitle="At least 10 characters. Use a mix of words and numbers.">
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <label className={authLabel} htmlFor="new-password">New password</label>
          <input id="new-password" type="password" name="new-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={MIN_PASSWORD} className={authInput} />
          <PasswordMeter value={password} />
        </div>
        <div>
          <label className={authLabel} htmlFor="confirm-password">Confirm new password</label>
          <input id="confirm-password" type="password" name="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="••••••••" required className={authInput} />
        </div>
        {error && <p className="text-xs text-accent-coral" role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={authButton}>{busy ? 'Saving…' : 'Save and sign in'}</button>
      </form>
      <button type="button" onClick={async () => { await signOut() }} className="mt-4 block w-full text-center text-xs text-[#0f766e] dark:text-[#14b8a6] hover:underline">Cancel and sign out</button>
    </AuthShell>
  )
}
