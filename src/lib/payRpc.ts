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
