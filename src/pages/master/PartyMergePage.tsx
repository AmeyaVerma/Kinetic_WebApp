import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'

interface Pair { a_id: string; a_name: string; a_test: boolean; b_id: string; b_name: string; b_test: boolean; reason: string }

/**
 * Duplicate parties (C2, E1.13). The list below is only a PROPOSAL from the database (same GSTIN, same PAN, same or similar name). Nothing
 * changes until an Admin picks which record to keep and writes the reason. The record that is not kept stays, Inactive and marked merged,
 * and everything that pointed at it (bookings, invoices, contacts) now points at the kept one. A test party is never merged with a real one.
 */
export function PartyMergePage() {
  const user = useCurrentUser()
  const isAdmin = user?.role === 'admin'
  const [pairs, setPairs] = useState<Pair[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    const { data, error } = await supabase.rpc('party_merge_proposals')
    if (error) { setMsg(error.message); setPairs([]); return }
    setPairs((data as Pair[]) ?? [])
  }
  useEffect(() => { if (isAdmin) void load(); else setPairs([]) }, [isAdmin])

  const merge = async (keep: string, drop: string) => {
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('merge_parties', { p_keep: keep, p_drop: drop, p_reason: why })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg('Merged. The other record is kept as Inactive and marked merged.')
    setOpen(null); setWhy('')
    await load()
  }

  return (
    <div className="space-y-4">
      <Link to="/master/parties" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Parties</Link>
      <div>
        <h1 className="text-2xl font-bold">Duplicate parties</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">The system only proposes pairs. Open each pair, choose the record to keep and write the reason. Nothing is merged on its own and nothing is deleted.</p>
      </div>
      {!isAdmin && <p className="rounded-btn bg-surface-2 px-3 py-2 text-sm text-muted">Only an Admin can look for and merge duplicate parties.</p>}
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}
      {pairs && isAdmin && (
        <Card className="divide-y divide-line">
          {pairs.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">No duplicates found.</p>}
          {pairs.map((p) => {
            const key = p.a_id + p.b_id
            const mixed = p.a_test !== p.b_test
            return (
              <div key={key} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="rounded-badge bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">{p.reason}</span>
                  <span className="text-sm text-heading">{p.a_name}{p.a_test ? ' (test)' : ''}</span>
                  <span className="text-muted">and</span>
                  <span className="text-sm text-heading">{p.b_name}{p.b_test ? ' (test)' : ''}</span>
                  <Button size="sm" variant="secondary" className="ml-auto" onClick={() => { setOpen(open === key ? null : key); setWhy('') }}>{open === key ? 'Close' : 'Review'}</Button>
                </div>
                {open === key && (
                  <div className="mt-3 space-y-2 rounded-btn bg-surface-2/50 p-3">
                    {mixed && <p className="text-xs text-accent-coral">One is a test party and one is real. They cannot be merged.</p>}
                    <TextInput placeholder="Reason for the merge (required)" value={why} onChange={(e) => setWhy(e.target.value)} />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={busy || mixed || !why.trim()} className="disabled:opacity-50" onClick={() => void merge(p.a_id, p.b_id)}>Keep “{p.a_name}”</Button>
                      <Button size="sm" disabled={busy || mixed || !why.trim()} className="disabled:opacity-50" onClick={() => void merge(p.b_id, p.a_id)}>Keep “{p.b_name}”</Button>
                    </div>
                    <p className="text-[11px] text-muted">Everything linked to the other record moves to the one you keep. If a linked record cannot move (for example an issued invoice), the merge is refused and nothing changes.</p>
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}
    </div>
  )
}
