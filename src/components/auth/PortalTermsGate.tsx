import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'

/**
 * J8: a customer with portal access must accept the Terms and the Privacy notice at first sign-in, and again when Admin saves a new version.
 * The acceptance (who, when, version) is stored by the database. Staff are never asked here. If the check cannot run, nobody is locked out.
 */
interface Needed { version: number; terms: string; privacy: string; draft: boolean }

export function PortalTermsGate({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  const [needed, setNeeded] = useState<Needed | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('portal_terms_needed')).then(({ data, error }) => { if (live) setNeeded(error ? null : (data as Needed | null)) }, () => { if (live) setNeeded(null) })
    return () => { live = false }
  }, [])
  const accept = async () => {
    if (!needed) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('accept_portal_terms', { p_version: needed.version })
    setBusy(false)
    if (error) setMsg(error.message); else setNeeded(null)
  }
  if (needed === undefined) return <div className="flex min-h-screen items-center justify-center bg-bg"><Loading /></div>
  if (!needed) return <>{children}</>
  return (
    <div className="flex min-h-screen items-start justify-center bg-bg p-6">
      <Card className="mt-10 w-full max-w-2xl space-y-4 p-6">
        <div>
          <h1 className="text-xl font-bold text-heading">Terms of use and Privacy notice</h1>
          <p className="mt-1 text-sm text-muted">Please read and accept to continue. Version {needed.version}.{needed.draft ? ' Draft, legal review pending.' : ''}</p>
        </div>
        <p className="text-sm text-body">{needed.terms}</p>
        <p className="text-sm text-body">{needed.privacy}</p>
        {msg && <p className="text-xs text-er" role="alert">{msg}</p>}
        <div className="flex items-center justify-between gap-3 pt-1">
          <button type="button" onClick={onSignOut} className="text-xs text-muted hover:text-ink">Sign out</button>
          <Button disabled={busy} onClick={() => void accept()}>I have read and accept</Button>
        </div>
      </Card>
    </div>
  )
}
