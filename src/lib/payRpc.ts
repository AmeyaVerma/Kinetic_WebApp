import { onRks, paidNow } from './doneMotion'
import { supabase } from './supabaseClient'

/**
 * Recording a payment (SQL 3302). The database refuses a payment that does not fit (another payer, TDS at no real rate, a date long before the proforma) and
 * says with a hint whether a reason can pass it. `ask` is then who may give one: 'anyone' with the payments right, or 'admin'.
 */
export type PayCall = 'record_receipt' | 'bank_record_receipt' | 'bank_match_many'
export interface PayResult<T> { data: T | null; error: string; ask: '' | 'anyone' | 'admin' }

export async function payRpc<T = unknown>(call: PayCall, args: Record<string, unknown>, reason = ''): Promise<PayResult<T>> {
  const { data, error } = reason.trim() ? await supabase.rpc('pay_with_reason', { p_call: call, p_args: args, p_reason: reason.trim() }) : await supabase.rpc(call, args)
  if (!error) return { data: data as T, error: '', ask: '' }
  const hint = (error as { hint?: string | null }).hint
  return { data: null, error: error.message, ask: hint === 'reason' ? 'anyone' : hint === 'admin_reason' ? 'admin' : '' }
}

/** After a payment was recorded here: the invoices with nothing left get their Paid stamp (RKS). The database says what is left, not the screen. */
export async function stampPaid(ids: string[]): Promise<string[]> {
  if (!ids.length || !onRks()) return []
  const { data, error } = await supabase.rpc('invoice_balances', { p_ids: ids })
  if (error) return []
  const left = new Map(((data as { invoice_id: string; balance: number }[] | null) ?? []).map((b) => [b.invoice_id, Number(b.balance)]))
  const paid = ids.filter((i) => (left.get(i) ?? 1) <= 0.005)
  paidNow(paid)
  return paid
}
