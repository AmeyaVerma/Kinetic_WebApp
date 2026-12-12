import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { assertActiveCompany, useCurrentUser } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'

/**
 * Who sold this booking or shipment (REQ-149). The choices are the company's members
 * with the Sales role; the choice feeds the Tracker's sales-owner filter and column.
 */
export function SalesOwnerPicker({ table, id }: { table: 'bookings' | 'ff_shipments'; id?: string }) {
  const role = useCurrentUser()?.role
  const hidden = useCompanyKind() === 'rks' // F4: RKS has no sales owners
  const canEdit = role === 'admin' || role === 'staff' || role === 'ops' || role === 'sales'
  const [owners, setOwners] = useState<{ id: string; name: string }[]>([])
  const [value, setValue] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (!id || hidden) return
    void (async () => {
      await assertActiveCompany({ throttleMs: 15000 })
      const [o, r] = await Promise.all([
        supabase.rpc('sales_owners'),
        // on RKS bookings the sales owner is Admin-only in the database (0831): read it through the Admin-only money function
        table === 'ff_shipments'
          ? supabase.rpc('ff_booking_money', { p_ids: [id] }).then((x) => ({ data: (x.data as { sales_owner_id: string | null }[] | null)?.[0] ?? null }))
          : supabase.from(table).select('sales_owner_id').eq('id', id).maybeSingle(),
      ])
      setOwners((o.data as { id: string; name: string }[]) ?? [])
      setValue(((r.data as { sales_owner_id?: string | null } | null)?.sales_owner_id as string | null) ?? '')
    })()
  }, [table, id, hidden])

  if (!id || hidden) return null
  const change = async (v: string) => {
    setMsg('')
    setValue(v)
    const { error } = await supabase.from(table).update({ sales_owner_id: v || null }).eq('id', id)
    if (error) setMsg(error.message)
  }
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      Sales owner
      <select
        value={value}
        disabled={!canEdit}
        onChange={(e) => void change(e.target.value)}
        className="rounded-input border border-line bg-surface px-2 py-1 text-xs text-heading focus:border-primary focus:outline-none disabled:opacity-60"
      >
        <option value="">Not set</option>
        {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        {value && !owners.some((o) => o.id === value) && <option value={value}>Saved owner (not in the list)</option>}
      </select>
      {msg && <span className="text-accent-coral">{msg}</span>}
    </label>
  )
}
