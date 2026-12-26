import { useState } from 'react'
import { AuthShell, authButton, authInput, authLabel } from '../../../components/ui/AuthShell'
import { PasswordMeter } from '../../../components/ui/PasswordMeter'
import { passwordProblem } from '../../../lib/password'
import { useAuthStore } from '../../../store/useAuthStore'

/** Rule 4: the customer signed in with the password we gave. Nothing opens (the database sees to it) until they set their own. */
export function FirstPassword({ onDone }: { onDone: () => void }) {
  const { updatePassword, signOut } = useAuthStore()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const bad = passwordProblem(password) || (password !== again ? 'Passwords do not match.' : '')
    if (bad) return setErr(bad)
    setErr(''); setBusy(true)
    const r = await updatePassword(password)
    setBusy(false)
    if (r.error) setErr(r.error); else onDone()
  }
  return (
    <AuthShell title="Set your own password" subtitle="You signed in with a temporary password. Choose your own to open the portal. At least 10 characters.">
      <form onSubmit={(e) => void save(e)} className="space-y-3.5" data-testid="first-password">
        <div>
          <label className={authLabel} htmlFor="fp1">New password</label>
          <input id="fp1" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required className={authInput} />
          <PasswordMeter value={password} />
        </div>
        <div><label className={authLabel} htmlFor="fp2">New password again</label><input id="fp2" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required className={authInput} /></div>
        {err && <p className="text-xs text-accent-coral" role="alert">{err}</p>}
        <button type="submit" disabled={busy} className={authButton}>{busy ? 'Saving…' : 'Save and open the portal'}</button>
      </form>
      <button type="button" onClick={() => void signOut()} className="mt-4 block w-full text-center text-xs text-[#0f766e] dark:text-[#14b8a6] hover:underline">Sign out</button>
    </AuthShell>
  )
}
