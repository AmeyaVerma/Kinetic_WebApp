import { MIN_PASSWORD, passwordProblem } from '../lib/password'
import { PasswordMeter } from '../components/ui/PasswordMeter'
import { useState } from 'react'
import { AuthShell, authInput, authLabel } from '../components/ui/AuthShell'
import { Button } from '../components/ui/Button'
import { useAuthStore } from '../store/useAuthStore'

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
      clearRecoveryMode()
    }
  }

  return (
    <AuthShell title="Set a new password" subtitle="At least 10 characters. Use a mix of words and numbers.">
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <label className={authLabel}>New password</label>
          <input type="password" name="new-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={MIN_PASSWORD} className={authInput} />
          <PasswordMeter value={password} />
        </div>
        <div>
          <label className={authLabel}>Confirm new password</label>
          <input type="password" name="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="••••••••" required className={authInput} />
        </div>
        {error && <p className="text-xs text-accent-coral" role="alert">{error}</p>}
        <Button type="submit" disabled={busy} className="w-full justify-center disabled:opacity-60">{busy ? 'Saving…' : 'Save and sign in'}</Button>
      </form>
      <button type="button" onClick={async () => { await signOut() }} className="mt-4 block w-full text-center text-xs text-link hover:underline">Cancel and sign out</button>
    </AuthShell>
  )
}
