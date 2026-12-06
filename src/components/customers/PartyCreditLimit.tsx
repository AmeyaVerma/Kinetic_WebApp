import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'

/**
 * F5 (K16, F3 follow-up): the credit limit of a customer, an amount and a number of days. Shown on New booking beside the overdue
 * warning. The columns (parties.credit_limit_amount, credit_limit_days) were added in 0217. Admin and Finance edit; every change is audited.
 */
export function PartyCreditLimit({ partyId }: { partyId: string }) {
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const canEdit = role === 'admin' || role === 'finance'
  const [amount, setAmount] = useState('')
  const [days, setDays] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void supabase.from('parties').select('credit_limit_amount, credit_limit_days').eq('id', partyId).maybeSingle().then(({ data }) => {
      const d = data as { credit_limit_amount: number | null; credit_limit_days: number | null } | null
      setAmount(d?.credit_limit_amount != null ? String(d.credit_limit_amount) : '')
      setDays(d?.credit_limit_days != null ? String(d.credit_limit_days) : '')
    })
  }, [partyId])
  const save = async () => {
    setMsg('')
    const a = amount.trim() === '' ? null : Number(amount)
    const d = days.trim() === '' ? null : Number(days)
    if ((a !== null && !(a >= 0)) || (d !== null && !(Number.isInteger(d) && d >= 0))) { setMsg('Amount must be a number, days a whole number.'); return }
    const { error } = await supabase.from('parties').update({ credit_limit_amount: a, credit_limit_days: d }).eq('id', partyId)
    setMsg(error ? error.message : 'Saved.')
  }
  return (
    <div className="mb-4 rounded-btn border border-line p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Credit limit</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <TextInput type="number" min="0" placeholder="Amount (INR)" value={amount} disabled={!canEdit} onChange={(e) => setAmount(e.target.value)} className="w-44" />
        <TextInput type="number" min="0" step="1" placeholder="Days" value={days} disabled={!canEdit} onChange={(e) => setDays(e.target.value)} className="w-28" />
        {canEdit ? <Button size="sm" variant="secondary" onClick={() => void save()}>Save</Button> : <span className="text-xs text-muted">Admin and Finance can change this.</span>}
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </div>
  )
}
