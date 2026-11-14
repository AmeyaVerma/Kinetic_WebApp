import { useState } from 'react'
import { GitMerge } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { PartySearchField } from '../nvocc/PartySearchField'

/**
 * Admin merges a duplicate party INTO this one (REQ-028). Bookings, shipments,
 * invoice records, portal logins, branches, contacts and documents move to this
 * party; the duplicate's code and names stay on this party as aliases and the
 * duplicate is marked merged, never deleted.
 */
export function PartyMerge({ survivorId, survivorName }: { survivorId: string; survivorName: string }) {
  const [dupId, setDupId] = useState<string | null>(null)
  const [dupName, setDupName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const merge = async () => {
    if (!dupId) return
    if (!window.confirm(`Merge "${dupName}" into "${survivorName}"? Their bookings, invoices and logins move to ${survivorName}. This cannot be undone from here.`)) return
    setBusy(true)
    setMsg('')
    const { data, error } = await supabase.rpc('merge_parties', { p_survivor: survivorId, p_duplicate: dupId })
    setBusy(false)
    if (error) return setMsg(error.message)
    const r = data as Record<string, number>
    setMsg(`Merged. Moved ${r.bookings} booking(s), ${r.shipments} shipment record(s), ${r.invoices} invoice record(s) and ${r.portal_accounts} portal login(s).`)
    setDupId(null)
    setDupName('')
  }

  return (
    <section className="rounded-card border border-line bg-surface p-5 shadow-card">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-heading"><GitMerge size={16} /> Merge a duplicate into this party</h3>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="w-72">
          <PartySearchField value={dupName} roles={['Importer', 'Exporter', 'Forwarder']} placeholder="Search the duplicate…" onSelect={(p: { id: string; name: string }) => { setDupId(p.id); setDupName(p.name) }} />
        </div>
        <Button size="sm" variant="secondary" disabled={busy || !dupId || dupId === survivorId} className="disabled:opacity-50" onClick={() => void merge()}>
          {busy ? 'Merging…' : 'Merge into this party'}
        </Button>
      </div>
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
    </section>
  )
}
