/**
 * kr/021: the robot check on sign-in, sign-up and Forgot password (Cloudflare Turnstile, free). Off until VITE_TURNSTILE_SITE_KEY is set on the website.
 * Order when switching on: first the key on the website, then "Enable CAPTCHA protection" with the secret key in Supabase. The other way round nobody can sign in.
 * It is asked for at the moment of signing in and stays unseen for nearly everybody; when Cloudflare wants a tick, its box shows at the bottom of the screen.
 */
type Turnstile = { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void }
const api = () => (window as unknown as { turnstile?: Turnstile }).turnstile
const key = () => (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() ?? ''
export const NO_CAPTCHA = 'The robot check could not be loaded. Look at your connection, switch off any ad blocker for this site, and try again.'

let loading: Promise<void> | null = null
const load = () => (loading ??= new Promise<void>((ok, no) => {
  const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true
  const t = window.setTimeout(() => no(new Error(NO_CAPTCHA)), 15000)
  s.onload = () => { window.clearTimeout(t); ok() }; s.onerror = () => { window.clearTimeout(t); s.remove(); no(new Error(NO_CAPTCHA)) }
  document.head.appendChild(s)
}).catch((e) => { loading = null; throw e }))

/** A fresh answer for one request (each works once); undefined while the check is off. Throws in plain words when it cannot be had. */
export async function captchaToken(): Promise<string | undefined> {
  const sitekey = key(); if (!sitekey) return undefined
  await load(); const t = api(); if (!t) throw new Error(NO_CAPTCHA)
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999'; document.body.appendChild(box)
  let id = ''
  try {
    return await new Promise<string>((ok, no) => {
      const bad = () => no(new Error(NO_CAPTCHA)), late = window.setTimeout(bad, 120000)
      id = t.render(box, { sitekey, appearance: 'interaction-only', callback: (v: string) => { window.clearTimeout(late); ok(v) }, 'error-callback': () => { window.clearTimeout(late); bad(); return true }, 'timeout-callback': bad })
    })
  } finally { if (id) t.remove(id); box.remove() }
}
