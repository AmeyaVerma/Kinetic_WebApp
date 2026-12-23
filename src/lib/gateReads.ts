import { supabase } from './supabaseClient'
import { deviceKey } from './device'

/**
 * Faster opening (Siddharth, 23 Dec: "the loading is so slow"): the sign-in checks (code by email, remembered device, data-use rule) used to be
 * asked one after another, each only once the one before had answered. They are now asked side by side and each gate picks up its own answer.
 * Nothing is skipped: every gate still decides from the server's answer, in the same order, before the app opens. An answer is used once, only
 * for the person it was asked for and only for 20 seconds; otherwise the gate asks again.
 * The data-use rule and the two-factor switches are read as the open company, so they are asked early only where the address settles the company (`companySettled`).
 */
export type GateRead = 'login_otp_needed' | 'otp_needed' | 'data_use_needed' | 'security_settings'
type Answer = { data: unknown; error: unknown }
const FRESH_MS = 20_000
const ask: Record<GateRead, () => Promise<Answer>> = {
  login_otp_needed: async () => { const { data, error } = await supabase.rpc('login_otp_needed'); return { data, error } },
  otp_needed: async () => { const { data, error } = await supabase.rpc('otp_needed', { p_device: deviceKey() }); return { data, error } },
  data_use_needed: async () => { const { data, error } = await supabase.rpc('data_use_needed', { p_version: DATA_USE_VERSION }); return { data, error } },
  security_settings: async () => { const { data, error } = await supabase.from('security_settings').select('key, value').in('key', ['mfa_enforced', 'mfa_enforced_kinetic_admins']); return { data, error } },
}
export const DATA_USE_VERSION = 'v1'
const early = new Map<GateRead, { uid: string; at: number; p: Promise<Answer> }>()

export function startGateReads(uid: string, companySettled: boolean) {
  for (const k of ['login_otp_needed', 'otp_needed', ...(companySettled ? ['data_use_needed' as const, 'security_settings' as const] : [])] as GateRead[]) {
    const hit = early.get(k)
    if (hit && hit.uid === uid && Date.now() - hit.at < FRESH_MS) continue
    const p = ask[k]()
    p.catch(() => undefined) // the gate that picks it up handles the failure
    early.set(k, { uid, at: Date.now(), p })
  }
}

/** The early answer for this person if there is a fresh one (used once), else asks now. */
export function gateRead(k: GateRead, uid: string | null | undefined): Promise<Answer> {
  const hit = early.get(k)
  early.delete(k)
  return hit && uid && hit.uid === uid && Date.now() - hit.at < FRESH_MS ? hit.p : ask[k]()
}
export const forgetGateReads = () => early.clear()
