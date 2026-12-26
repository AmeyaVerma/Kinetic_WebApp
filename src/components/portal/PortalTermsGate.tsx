import { useEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Button } from '../ui/Button'
import { useDialogKeys } from '../ui/useDialogKeys'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind, type CompanyKind } from '../../lib/company'
import { privacyLink } from '../../lib/privacyPage'

interface Status {
  required: boolean
  text?: string
  version?: string
  accepted?: boolean
}

/**
 * Asks a portal user to accept the terms before using the portal, and records
 * it. It is an overlay, not a route, so there is nothing behind it to reach
 * until it has been accepted. The text is the company's own, set by an Admin;
 * when none has been set yet, only the plain statement of what the portal
 * shows is displayed. The acceptance is stored with the user, the version
 * (a hash of the text) and the time, so changing the terms asks again.
 */
export function PortalTermsGate({ company, agent = false }: { /** the portal it stands on: a portal login has no open company to ask */ company?: CompanyKind; agent?: boolean } = {}) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = useCompanyKind(), kind = company ?? open, privacy = privacyLink(kind)
  // A13: the keyboard goes into the window and stays there until the terms are accepted (Fedrex as it was)
  const box = useRef<HTMLDivElement>(null), asks = !!status && status.required && !status.accepted
  useDialogKeys(box, asks && kind !== 'fedrex', 'window')

  useEffect(() => {
    let cancelled = false
    void supabase.rpc('portal_terms_status').then(({ data }) => {
      if (!cancelled) setStatus((data as Status) ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (!status || !status.required || status.accepted) return null

  const accept = async () => {
    setError(null)
    setBusy(true)
    const { error: err } = await supabase.rpc('accept_portal_terms', { p_version: status.version })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setStatus({ ...status, accepted: true })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div ref={box} {...(kind === 'fedrex' ? {} : { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'portal-terms', tabIndex: -1, style: { outline: 'none' } })} className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-card border border-line bg-surface p-6 shadow-card">
        <h2 id="portal-terms" className="flex items-center gap-2 text-lg font-bold">
          <ShieldCheck size={20} className="text-primary" /> Terms and privacy
        </h2>
        <p className="text-sm text-body">
          {agent ? 'This portal shows you only the bookings, containers, documents and messages of your own office.' : 'This portal shows you only the shipments, invoices, documents and messages that belong to your own account.'}{' '}
          Everything you do here is recorded.
        </p>
        {status.text ? (
          <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-btn border border-line bg-surface-2 p-3 text-xs text-body">
            {status.text}
          </div>
        ) : (
          <p className="text-xs text-muted">No further terms have been published yet.</p>
        )}
        {privacy && <p className="text-sm"><a href={privacy} target="_blank" rel="noopener" className="font-semibold text-link hover:underline">How we keep your details</a></p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button disabled={busy} onClick={() => void accept()}>
          {busy ? 'Saving…' : 'I accept'}
        </Button>
      </div>
    </div>
  )
}
