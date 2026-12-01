import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'

interface Dup { id: string; legal_name: string; gstin: string | null; reason: string }

/**
 * "Did you mean...": while a party's name or GSTIN is typed, the database lists parties of this company with the same GSTIN or a same or
 * similar name (party_duplicates). It only shows them; the person decides. The database also refuses a repeated GSTIN outright.
 */
export function PartyDuplicateHint({ name, gstin, excludeId }: { name: string; gstin: string; excludeId?: string }) {
  const rks = useCompanyKind() === 'rks'
  const [dups, setDups] = useState<Dup[]>([])
  useEffect(() => {
    if (!rks || (name.trim().length < 3 && gstin.trim().length < 15)) { setDups([]); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('party_duplicates', { p_name: name, p_gstin: gstin, p_exclude: excludeId ?? null })
      setDups((data as Dup[] | null) ?? [])
    }, 400)
    return () => clearTimeout(t)
  }, [name, gstin, excludeId, rks])
  if (dups.length === 0) return null
  return (
    <div className="rounded-btn border border-[#F59E0B]/40 bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E]">
      <p className="font-semibold">Did you mean one of these? Check before adding another.</p>
      <ul className="mt-1 space-y-0.5">
        {dups.map((d) => <li key={d.id}>{d.legal_name}{d.gstin ? ` · ${d.gstin}` : ''} <span className="text-[#B45309]">({d.reason})</span></li>)}
      </ul>
    </div>
  )
}
