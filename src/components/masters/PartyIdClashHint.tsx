import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { partyIdClash, type IdClash } from '../../lib/gstinAutofill'

/**
 * Part E (final decisions): "warn when the GSTIN or IEC already belongs to another party". Only warns; the person decides.
 * Shows nothing until SQL 1181 is applied.
 */
export function PartyIdClashHint({ gstin, iec, excludeId }: { gstin: string; iec: string; excludeId?: string }) {
  const [rows, setRows] = useState<IdClash[]>([])
  useEffect(() => {
    if (gstin.trim().length < 10 && iec.trim().length < 10) { setRows([]); return }
    const t = setTimeout(() => { void partyIdClash(gstin, iec, excludeId).then(setRows) }, 400)
    return () => clearTimeout(t)
  }, [gstin, iec, excludeId])
  if (rows.length === 0) return null
  return (
    <div className="rounded-btn border border-[#F59E0B]/40 bg-was px-3 py-2 text-xs text-[#92400E]">
      <p className="font-semibold">{rows.some((r) => r.reason === 'Same GSTIN') ? 'This GSTIN' : 'This IEC'} already belongs to another party.</p>
      <ul className="mt-1 space-y-0.5">
        {rows.map((r) => <li key={r.id}><Link to={`/customers/${r.id}`} className="underline">{r.name}</Link>{r.code ? ` · ${r.code}` : ''} <span className="text-wa">({r.reason})</span></li>)}
      </ul>
    </div>
  )
}
