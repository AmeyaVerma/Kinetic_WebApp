import { useEffect, useRef, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { gateRead } from '../../lib/gateReads'
import { useAuthStore } from '../../store/useAuthStore'
import { deviceKey, deviceLabel, registerThisDevice, setStayIn, stayIn } from '../../lib/device'
import { AuthShell, authButton, authInput, authLabel } from '../ui/AuthShell'
import { Loading } from '../ui/Loading'
import { VeilWhileOpening } from '../ui/CompanyVeil'

/**
 * Sign-in code by email (spec A1). Built, and OFF until an Admin switches on "Require OTP" (Settings), which waits for the real email sender.
 * After the password, a 6-digit code goes to the person's email: it lasts 10 minutes, works once, five wrong tries lock it for 15 minutes, and a new
 * code can be asked for after 60 seconds. A device the person chose to remember (until that sign-in ends, SQL 2680) is not asked again. If the check cannot run, the app does not lock people out.
 * The same gate records this device on the server (the remembered-device list in Settings).
 */
export function OtpGate({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  const [needed, setNeeded] = useState<boolean | null>(null)
  const [code, setCode] = useState('')
  const [remember, setRemember] = useState(stayIn())
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(60)
  const sent = useRef(false)

  const ask = async () => {
    setMsg('')
    const { error } = await supabase.rpc('issue_otp')
    if (error) setMsg(error.message); else setWait(60)
  }

  useEffect(() => {
    let live = true
    void gateRead('otp_needed', useAuthStore.getState().session?.user.id).then(({ data, error }) => {
      if (!live) return
      const need = !error && data === true
      // recorded beside the opening, not before it: nothing the app shows waits for this write
      if (!need) void registerThisDevice()
      setNeeded(need)
    }, () => { if (live) setNeeded(false) })
    return () => { live = false }
  }, [])
  useEffect(() => { if (needed && !sent.current) { sent.current = true; void ask() } }, [needed])
  useEffect(() => {
    if (!needed || wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [needed, wait])

  const verify = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setMsg('')
    setStayIn(remember)
    const { data, error } = await supabase.rpc('verify_otp', { p_code: code.trim(), p_device: deviceKey(), p_label: deviceLabel(), p_remember: remember })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    if (data === true) setNeeded(false); else setMsg('That code is not right.')
  }

  if (needed === null) return <VeilWhileOpening><div className="flex min-h-screen items-center justify-center bg-bg"><Loading /></div></VeilWhileOpening>
  if (!needed) return <>{children}</>
  return (
    <AuthShell title="Enter your sign-in code" subtitle="We emailed you a 6-digit code. It works for 10 minutes.">
      <form onSubmit={verify} className="space-y-3.5">
        <div>
          <label className={authLabel}>Code</label>
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" className={`${authInput} text-center font-mono text-lg tracking-[0.4em]`} autoFocus />
        </div>
        <label className="flex items-center gap-2 text-xs text-[#64748b] dark:text-[#94a3b8]"><input type="checkbox" className="accent-[#0f766e]" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember this device</label>
        {msg && <p className="text-xs text-accent-coral" role="alert">{msg}</p>}
        <button type="submit" disabled={busy || code.length !== 6} className={authButton}>{busy ? 'Checking…' : 'Verify and continue'}</button>
      </form>
      <div className="mt-4 flex items-center justify-between text-xs">
        <button type="button" disabled={wait > 0} onClick={() => void ask()} className="font-semibold text-[#0f766e] dark:text-[#14b8a6] hover:underline disabled:text-[#94a3b8] disabled:no-underline">{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
        <button type="button" onClick={onSignOut} className="text-[#64748b] dark:text-[#94a3b8] hover:underline">Sign out</button>
      </div>
    </AuthShell>
  )
}
