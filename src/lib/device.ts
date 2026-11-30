import { supabase } from './supabaseClient'

/**
 * This browser's device key, kept on the server as a "remembered device" (spec A1): stay signed in for 30 days, and Logout and forget this device.
 * The key is random and only identifies this browser; nothing else about the person is in it.
 */
const KEY = 'kinetic.deviceKey'
const REMEMBER = 'kinetic.stayIn'

export function deviceKey(): string {
  try {
    let k = localStorage.getItem(KEY)
    if (!k) { k = crypto.randomUUID(); localStorage.setItem(KEY, k) }
    return k
  } catch { return 'no-storage' }
}

export const stayIn = (): boolean => { try { return localStorage.getItem(REMEMBER) !== 'no' } catch { return true } }
export const setStayIn = (v: boolean) => { try { localStorage.setItem(REMEMBER, v ? 'yes' : 'no') } catch { /* private window */ } }

export function deviceLabel(): string {
  const ua = navigator.userAgent
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device'
  return `${browser} on ${os}`
}

/** Records this device on the server at sign-in (remembered for 30 days when "stay signed in" is on). Never blocks the sign-in. */
export async function registerThisDevice(): Promise<void> {
  try { await supabase.rpc('register_device', { p_key: deviceKey(), p_label: deviceLabel(), p_remember: stayIn() }) } catch { /* the sign-in goes on */ }
}

/** Logout and forget this device: the server deletes this device's record, so the next sign-in here is a new device. */
export async function forgetThisDevice(): Promise<void> {
  try { await supabase.rpc('forget_device', { p_key: deviceKey() }) } catch { /* signing out goes on */ }
}
