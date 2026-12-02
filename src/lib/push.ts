import { supabase } from './supabaseClient'
import { deviceKey, deviceLabel } from './device'

/**
 * Phone notifications (Web Push), RKS. The service worker (public/sw.js) only shows notifications and opens the tapped page; it caches nothing.
 * The browser permission is asked only when the person presses the button, never on page load. The public key is public by design;
 * the private key lives only as a Supabase function secret.
 */
const VAPID_PUBLIC_KEY = 'BLcyRmGq1SBkLXF0tlwWTvZXAh93eLEwp01qL7EP1yEeXNRvENefBLyu8AA7JzuL7dPP6JPVeblFDp3JYL7buFU'

export const pushSupported = (): boolean => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export const isIos = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent)
export const isStandalone = (): boolean => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true

/** Registers the push-only service worker (also what makes the app installable). Safe to call twice. */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
  // a tap on a notification while the app is open (browsers that cannot navigate the window from the worker)
  navigator.serviceWorker.addEventListener('message', (e) => {
    const d = e.data as { type?: string; url?: string } | null
    if (d?.type === 'open' && d.url) window.location.assign(d.url)
  })
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

/** True when this device is subscribed and the browser still allows notifications. */
export async function pushEnabledHere(): Promise<boolean> {
  try { return Notification.permission === 'granted' && (await currentSubscription()) !== null } catch { return false }
}

/** Asks the browser for permission (call only from a button press), subscribes, and saves the device on the server. Returns an error message, or null. */
export async function enablePush(): Promise<string | null> {
  if (!pushSupported()) return isIos() && !isStandalone() ? 'On iPhone, first add the app to the home screen (Share, then Add to Home Screen), then open it from there.' : 'This browser cannot show phone notifications.'
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return perm === 'denied' ? 'Notifications are blocked for this site. Allow them in the browser settings, then try again.' : 'Notifications were not allowed.'
  try {
    const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js'))
    await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) })
    const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
    const { error } = await supabase.rpc('push_subscribe', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_label: deviceLabel(), p_device_key: deviceKey() })
    if (error) { await sub.unsubscribe().catch(() => undefined); return error.message }
    return null
  } catch (e) {
    return (e as Error).message || 'Could not turn on phone notifications.'
  }
}

/** Turns phone notifications off on this device: removes the browser subscription and the server record. */
export async function disablePush(): Promise<void> {
  try {
    const sub = await currentSubscription()
    if (!sub) return
    await Promise.resolve(supabase.rpc('push_unsubscribe', { p_endpoint: sub.endpoint })).catch(() => undefined)
    await sub.unsubscribe().catch(() => undefined)
  } catch { /* nothing to remove */ }
}

// "Install the app": Android and desktop Chrome offer a real install prompt; iPhone only has Share > Add to Home Screen.
let installPrompt: { prompt: () => Promise<void> } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e as unknown as { prompt: () => Promise<void> } })
  window.addEventListener('appinstalled', () => { installPrompt = null })
}
export const canPromptInstall = (): boolean => installPrompt !== null
export async function promptInstall(): Promise<void> { if (installPrompt) { const p = installPrompt; installPrompt = null; await p.prompt() } }
