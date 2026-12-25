import { supabase } from './supabaseClient'
import { gateRead } from './gateReads'

/** Sign-in code by email. Everything here is a no-op until security_settings.login_email_otp is on AND a mail sender is connected. */
export type LoginCodeNeed = 'none' | 'email' | 'authenticator'
export type LoginCodeMethod = 'email' | 'authenticator' | 'phone'

export async function loginCodeNeeded(uid?: string | null): Promise<LoginCodeNeed> {
  const { data, error } = await gateRead('login_otp_needed', uid)
  if (error) return 'none' // the function is not there yet (SQL not applied): behave as before
  return (data as LoginCodeNeed) ?? 'none'
}

/** Asks for a code to be mailed. sender:false means no mail is connected yet, so the step is skipped. */
export async function sendLoginCode(): Promise<{ sender: boolean; sent: boolean; to?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke('login-otp', { body: { action: 'send' } })
  if (error) {
    let text = error.message
    try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
    // the function is not deployed yet: same as no sender, nobody is locked out
    if (/not found|failed to send|404/i.test(text)) return { sender: false, sent: false }
    return { sender: true, sent: false, error: text }
  }
  return data as { sender: boolean; sent: boolean; to?: string }
}

export async function checkLoginCode(code: string): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await supabase.rpc('login_otp_check', { p_code: code })
  if (error) return { ok: false, reason: error.message }
  return data as { ok: boolean; reason?: string }
}

export async function getLoginMethod(): Promise<LoginCodeMethod> {
  const { data } = await supabase.from('login_code_prefs').select('method').maybeSingle()
  return ((data as { method?: LoginCodeMethod } | null)?.method) ?? 'email'
}

export async function setLoginMethod(method: Exclude<LoginCodeMethod, 'phone'>): Promise<string | null> {
  const { error } = await supabase.from('login_code_prefs').upsert({ method, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  return error ? error.message : null
}
