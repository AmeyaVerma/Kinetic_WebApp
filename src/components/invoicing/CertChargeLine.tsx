import { useEffect, useState } from 'react'
import { certCharge, type CertCharge } from '../../lib/certCharge'

/** Under the freight certificate in Documents: the invoice its charge is on, or that it is on none yet. `again`: anything that changes when a certificate was made. */
export function CertChargeLine({ ffId, bookingId, again }: { ffId?: string | null; bookingId?: string | null; again?: unknown }) {
  const [s, setS] = useState<CertCharge | null>(null)
  useEffect(() => {
    let live = true
    void certCharge({ ffId, bookingId }).then((x) => { if (live) setS(x) })
    return () => { live = false }
  }, [ffId, bookingId, again])
  if (!s?.made) return null
  return <span data-testid="cert-charge" className={`text-[12px] ${s.on ? 'text-text-muted' : 'font-medium text-danger'}`}>{s.on ? `Charge on ${s.on}` : 'Charge not on any invoice yet'}</span>
}
