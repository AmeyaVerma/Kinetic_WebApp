import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { stampPaid } from '../../lib/payRpc'
import { Button } from '../ui/Button'
import { fmtDate } from '../../lib/dates'

interface Sug { id: string; amount: number; paid_on: string | null; reference: string | null }

/**
 * Z4: "Zoho shows INR x received on <date>. Confirm?" Confirming records an ordinary receipt (same rules as typing it: date, balance, reference).
 * Nothing is written to Zoho. A payment with no UTR from Zoho asks for the reference first.
 */
export function ZohoPaymentSuggestions({ invoiceId, onChanged }: { invoiceId: string; onChanged: () => void | Promise<void> }) {
  const [rows, setRows] = useState<Sug[]>([])
  const [ref, setRef] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('zoho_payment_suggestions_for', { p_invoice: invoiceId })
    setRows((data as Sug[]) ?? [])
  }, [invoiceId])
  useEffect(() => { void load() }, [load])
  const confirm = async (s: Sug) => {
    const { error } = await supabase.rpc('confirm_zoho_payment', { p_suggestion: s.id, p_reference: ref[s.id] ?? null, p_mode: 'Bank transfer' })
    setMsg(error ? error.message : 'Receipt recorded.')
    if (!error) { void stampPaid([invoiceId]); await load(); await onChanged() }
  }
  const dismiss = async (s: Sug) => {
    const { error } = await supabase.rpc('dismiss_zoho_payment', { p_suggestion: s.id })
    setMsg(error ? error.message : '')
    await load()
  }
  if (!rows.length) return null
  return (
    <div className="space-y-1 rounded-btn border border-line bg-surface-2 p-2 text-xs">
      {rows.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-2">
          <span>Zoho shows <b>INR {Number(s.amount).toLocaleString('en-IN')}</b> received{s.paid_on ? ` on ${fmtDate(s.paid_on)}` : ''}{s.reference ? ` (ref ${s.reference})` : ''}. Confirm?</span>
          {!s.reference && <input value={ref[s.id] ?? ''} onChange={(e) => setRef({ ...ref, [s.id]: e.target.value })} placeholder="UTR / reference" className="w-36 rounded-input border border-line bg-surface px-2 py-1" />}
          <Button size="sm" onClick={() => void confirm(s)}>Confirm</Button>
          <Button size="sm" variant="ghost" onClick={() => void dismiss(s)}>Not this one</Button>
        </div>
      ))}
      {msg && <p className="text-muted">{msg}</p>}
    </div>
  )
}
