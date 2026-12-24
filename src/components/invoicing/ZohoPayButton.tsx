import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { zohoFunctionError } from '../../lib/zohoErrors'
import { Button } from '../ui/Button'

interface State { receipt_id: string; stop: string | null; invoices: number; error: string | null }

/**
 * F153 (SQL 3305): puts a payment recorded here into Zoho too, so it is not typed there a second time. One press per bank line, always by a person; Zoho is
 * asked again first. Nothing shows for people who cannot link to Zoho, or on a payment with no bank line.
 */
export function ZohoPayButton({ invoiceId, receiptId }: { invoiceId: string; receiptId: string }) {
  const [s, setS] = useState<State | null>(null)
  const [sure, setSure] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const read = useCallback(async () => {
    const { data, error } = await supabase.rpc('zoho_payment_state', { p_invoice: invoiceId })
    setS(error || !Array.isArray(data) ? null : ((data as State[]).find((x) => x.receipt_id === receiptId) ?? null))
  }, [invoiceId, receiptId])
  useEffect(() => { void read() }, [read])
  if (!s) return null
  const go = async () => {
    setMsg(null)
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'payment_write', receipt_id: receiptId } })
    setMsg(error ? { ok: false, text: await zohoFunctionError(error) } : { ok: true, text: String((data as { message?: string } | null)?.message ?? 'Put in Zoho.') })
    setSure(false); await read()
  }
  return (
    <div className="mt-1.5 text-[11.5px]" data-testid="zoho-pay">
      {msg ? <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-primary' : 'text-accent-coral'}>{msg.text}</p> : s.error && !s.stop && <p className="text-accent-coral">Last try: {s.error}</p>}
      {s.stop ? (!msg && <p className="text-muted">Zoho: {s.stop}</p>) : sure ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body">Record it in Zoho{s.invoices > 1 ? `, on all ${s.invoices} invoices this payment paid` : ''}? This changes the books in Zoho.</span>
          <Button size="sm" className="min-h-10 sm:min-h-0" onClick={go}>Yes, record in Zoho</Button>
          <Button size="sm" variant="ghost" className="min-h-10 sm:min-h-0" onClick={() => setSure(false)}>No</Button>
        </div>
      ) : <button type="button" className="min-h-10 font-medium text-link hover:underline sm:min-h-0" onClick={() => setSure(true)}>Record in Zoho too</button>}
    </div>
  )
}
