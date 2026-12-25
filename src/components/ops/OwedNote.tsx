import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCompanyKind } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { inrShort } from '../../lib/companyReport'
import { customersOwe, owedParts, type CustomersOwe } from '../../lib/customersOwe'

/**
 * F62, F170 (RKS): above a list that shows only some of what customers owe, the whole figure with its parts, the same as Home, Finance and the
 * Company report, and a link to the one full list. Nothing for someone who may not see what customers owe, or at the other companies.
 */
export function OwedNote({ here }: { /** what the list below holds, in a few words */ here: string }) {
  const rks = useCompanyKind() === 'rks', full = useAccess().can('fin.receivables.view')
  const [o, setO] = useState<CustomersOwe | null>(null)
  useEffect(() => { if (!rks) return; let live = true; void customersOwe().then((r) => { if (live) setO(r) }); return () => { live = false } }, [rks])
  if (!rks || !o?.n) return null
  return (
    <p className="rounded-card border border-border bg-surface px-4 py-3 text-[13px] text-text" data-testid="owed-note">
      Customers owe <b className="font-semibold">{inrShort(Number(o.inr))}</b> in all: {owedParts(o).map((p) => `${p.label.charAt(0).toLowerCase()}${p.label.slice(1)} ${inrShort(p.inr)}`).join('; ')}. <span className="text-text-muted">{here}</span>
      {full && <> <Link className="font-semibold text-link hover:underline" to="/finance/receivables">Open the full list</Link></>}
    </p>
  )
}
