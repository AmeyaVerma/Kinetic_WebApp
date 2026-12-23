import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { DATA_USE_VERSION, gateRead } from '../../lib/gateReads'
import { useAuthStore } from '../../store/useAuthStore'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Loading } from '../ui/Loading'
import { VeilWhileOpening } from '../ui/CompanyVeil'

/**
 * The data-use rule (spec D6.9): RKS staff accept it at first login, before anything else opens. The acceptance (who, when, device, version) is written by the
 * database and cannot be edited. If the check itself cannot run, the person is not locked out (the database is the control for data; this is the notice).
 */
const VERSION = DATA_USE_VERSION
const RULES = [
  'Company and customer data in this ERP is for RKS work only. Do not copy, forward or share it outside the company.',
  'Use only your own login. Never share your password or let someone else use your account.',
  'Everything you do here is recorded: what you opened, changed, approved or exported, with the time and your device.',
  'Customer, agent and staff documents (KYC, invoices, bills of lading) are confidential. Do not download or print them unless your work needs it.',
  'Report a lost device, a wrong login, or data that should not be visible to you to an Admin straight away.',
]

export function DataUseGate({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  const [needed, setNeeded] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let live = true
    void gateRead('data_use_needed', useAuthStore.getState().session?.user.id).then(({ data, error }) => { if (live) setNeeded(error ? false : data === true) }, () => { if (live) setNeeded(false) })
    return () => { live = false }
  }, [])
  const accept = async () => {
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('accept_data_use', { p_version: VERSION })
    setBusy(false)
    if (error) setMsg(error.message); else setNeeded(false)
  }
  if (needed === null) return <VeilWhileOpening><div className="flex min-h-screen items-center justify-center bg-bg"><Loading /></div></VeilWhileOpening>
  if (!needed) return <>{children}</>
  return (
    <div className="flex min-h-screen items-start justify-center bg-bg p-6">
      <Card className="mt-10 w-full max-w-xl space-y-4 p-6">
        <div>
          <h1 className="text-xl font-bold text-heading">Before you start: how we use data</h1>
          <p className="mt-1 text-sm text-muted">Please read and accept this once. Your acceptance is recorded.</p>
        </div>
        <ul className="list-disc space-y-2 pl-5 text-sm text-body">{RULES.map((r) => <li key={r}>{r}</li>)}</ul>
        {msg && <p className="text-xs text-accent-coral" role="alert">{msg}</p>}
        <div className="flex items-center justify-between gap-3 pt-1">
          <button type="button" onClick={onSignOut} className="text-xs text-muted hover:text-heading">Sign out</button>
          <Button disabled={busy} onClick={() => void accept()}>I have read and accept</Button>
        </div>
      </Card>
    </div>
  )
}
