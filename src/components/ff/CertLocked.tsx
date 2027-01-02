import { useState } from 'react'
import { Lock } from 'lucide-react'
import type { LockedCert } from '../../lib/certLocked'
import { signCertificate } from '../../lib/signDocument'
import { toastOk } from '../ui/Toast'
import { Button } from '../ui/Button'

/** An issued freight certificate without our sign and stamp: why it cannot be opened, and the way out of it. */
export function CertLocked({ path, cert, onSigned, className = '' }: { path: string; cert: LockedCert; onSigned: () => unknown; className?: string }) {
  const [busy, setBusy] = useState(false), [why, setWhy] = useState('')
  const again = async () => {
    setBusy(true); setWhy('')
    const no = await signCertificate(path)
    setBusy(false)
    if (no) { setWhy(no); return }
    toastOk('Signed and stamped. The certificate can be opened now.')
    await onSigned()
  }
  return (
    <div role="status" data-testid="cert-locked" className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] ${className}`}>
      <span className="flex min-w-0 items-start gap-1.5 font-medium text-er"><Lock size={13} aria-hidden="true" className="mt-0.5 shrink-0" /><span>Our sign and stamp are not on this certificate, so it cannot be opened or sent.{why ? ` ${why}` : cert.mine ? '' : ` ${cert.by ?? 'The person who issued it'} can sign it again, or issue a new one with Re-issue.`}</span></span>
      {cert.mine && <Button size="sm" variant="secondary" className="max-sm:min-h-10" disabled={busy} onClick={() => void again()}>{busy ? 'Signing…' : 'Sign again'}</Button>}
    </div>
  )
}
