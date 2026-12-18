import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyCode, companyKindOf, type CompanyKind } from './company'
import { useUiStore } from '../store/useUiStore'

export interface CompanyBrand {
  /** The company's own name, uppercased, as printed top-left. Known as soon as the company is, so it never shows the other company's. */
  name: string
  shortName: string
  initials: string
  kind: CompanyKind
  /** The wide mark (or logo) for the current theme: dark-mode colours in dark mode, so it needs no white tile. Null while loading / when the company has none. */
  logoUrl: string | null
  /** True in dark mode: the logo is already recoloured, so draw it on the plain panel. */
  dark: boolean
  loading: boolean
}

// One signed URL per company, kept for most of its life so switching screens never refetches or flashes.
const cache = new Map<string, { url: string | null; until: number }>()
const TTL_SECONDS = 3600

// Siddharth 155: the logo shows with the first paint. The trimmed logo (a small picture held as text) is kept in this browser,
// so the next page load draws it at once instead of an empty tile until the database answers. It is refreshed in the background.
const keptKey = (tenantId: string) => `brand-logo-img:${tenantId}`
const RKS_KEPT = 'brand-logo-img:rks'
/** The RKS logo for places with no signed-in company (login page, intro, picker): the copy kept from the last visit, else the bundled file. */
export function rksLogoSrc(): string {
  try { return localStorage.getItem(RKS_KEPT) || RKS_LOGO_FILE } catch { return RKS_LOGO_FILE }
}
/** Bundled RKS logo (public/brand/rks.png). Ameya adds the original file there; until then the kept copy or the name is shown. */
export const RKS_LOGO_FILE = '/brand/rks.png'
function keptImage(tenantId: string): string | null {
  try { return localStorage.getItem(keptKey(tenantId)) } catch { return null }
}
function keepImage(tenantId: string, url: string | null, kind?: CompanyKind) {
  try {
    // Final decisions (Login): the sign-in page shows the RKS logo before anyone is signed in, so the RKS copy is also kept under a fixed name
    if (kind === 'rks' && url && url.startsWith('data:image/') && url.length < 600_000) localStorage.setItem(RKS_KEPT, url)
    if (url && url.startsWith('data:image/') && url.length < 600_000) localStorage.setItem(keptKey(tenantId), url)
    else if (!url) localStorage.removeItem(keptKey(tenantId))
  } catch { /* full or private mode */ }
}
/** What can be drawn right now, without waiting: the bundled screen logo, a fresh cached one, or the one kept from last time. */
function peek(tenantId: string, kind: CompanyKind): string | null {
  if (SCREEN_LOGO[kind]) return SCREEN_LOGO[kind] ?? null
  const hit = cache.get(tenantId)
  if (hit && hit.until > Date.now() && hit.url) return hit.url
  return keptImage(tenantId)
}

/**
 * Trims the empty margins (transparent or plain white) around a logo, so it fills its box evenly and never looks cropped or tiny.
 * Only empty edges are removed; no part of the drawing is touched. Any problem (no canvas, no CORS) returns the original image.
 */
export async function trimMargins(url: string): Promise<string> {
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const w = img.naturalWidth, h = img.naturalHeight
    if (!w || !h || w * h > 16_000_000) return url
    const cv = document.createElement('canvas')
    cv.width = w; cv.height = h
    const cx = cv.getContext('2d', { willReadFrequently: true })
    if (!cx) return url
    cx.drawImage(img, 0, 0)
    const d = cx.getImageData(0, 0, w, h).data
    const empty = (i: number) => d[i + 3] < 12 || (d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245)
    let x0 = w, y0 = h, x1 = -1, y1 = -1, sx = 0, n = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!empty((y * w + x) * 4)) { sx += x; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    if (x1 < 0) return url
    const pad = Math.round(Math.max(w, h) * 0.01)
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad)
    const tw = x1 - x0 + 1, th = y1 - y0 + 1
    // Optical centring: a mark whose weight sits to one side (RKS: lettering on the right, faint speed lines on the left) looks shifted
    // in its box even when its edges are centred. Pad the lighter side with transparency (at most 35% of the width) so the weight sits nearer the middle.
    const dx = sx / n - (x0 + x1) / 2
    const pad2 = Math.abs(dx) > tw * 0.03 ? Math.min(Math.round(Math.abs(dx) * 3), Math.round(tw * 0.35)) : 0
    if (tw >= w - 2 && th >= h - 2 && !pad2) return url
    const out = document.createElement('canvas')
    out.width = tw + pad2; out.height = th
    out.getContext('2d')?.drawImage(cv, x0, y0, tw, th, dx < 0 ? pad2 : 0, 0, tw, th)
    return out.toDataURL('image/png')
  } catch { return url }
}

/** Dark-mode version of a logo: dark neutral ink (black lettering) becomes near-white and dark saturated ink (navy, blue) is lifted to a lighter shade of the same hue.
 *  Bright colours (orange, red, teal) and transparency are untouched. Any problem returns the original. Cached per source. */
const darkCache = new Map<string, Promise<string>>()
const darkDone = new Map<string, string>()
export function lightenForDark(url: string): Promise<string> {
  let hit = darkCache.get(url)
  if (!hit) {
    hit = (async () => {
      try {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.src = url
        await img.decode()
        const w = img.naturalWidth, h = img.naturalHeight
        if (!w || !h || w * h > 16_000_000) return url
        const cv = document.createElement('canvas')
        cv.width = w; cv.height = h
        const cx = cv.getContext('2d', { willReadFrequently: true })
        if (!cx) return url
        cx.drawImage(img, 0, 0)
        const im = cx.getImageData(0, 0, w, h)
        const d = im.data
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue
          const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
          const l = (mx + mn) / 2
          if (l >= 0.5) continue
          const dl = mx - mn
          const s = dl === 0 ? 0 : dl / (1 - Math.abs(2 * l - 1))
          if (s < 0.3) { // neutral dark ink -> near white
            d[i] = 241; d[i + 1] = 245; d[i + 2] = 249
          } else { // dark colour -> same hue, lighter
            let hh = 0
            if (dl) hh = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4
            hh = (hh * 60 + 360) % 360
            const L = 0.68, S = Math.min(1, s), C = (1 - Math.abs(2 * L - 1)) * S, X = C * (1 - Math.abs(((hh / 60) % 2) - 1)), m = L - C / 2
            const [rr, gg, bb] = hh < 60 ? [C, X, 0] : hh < 120 ? [X, C, 0] : hh < 180 ? [0, C, X] : hh < 240 ? [0, X, C] : hh < 300 ? [X, 0, C] : [C, 0, X]
            d[i] = Math.round((rr + m) * 255); d[i + 1] = Math.round((gg + m) * 255); d[i + 2] = Math.round((bb + m) * 255)
          }
        }
        cx.putImageData(im, 0, 0)
        return cv.toDataURL('image/png')
      } catch { return url }
    })()
    darkCache.set(url, hit)
    void hit.then((u) => { darkDone.set(url, u) })
  }
  return hit
}

/** A logo URL in the colours of the current theme (recoloured in dark mode, otherwise as given). */
export function useThemedLogo(url: string | null): string | null {
  const dark = useUiStore((s) => s.theme === 'dark')
  const [out, setOut] = useState<{ src: string | null; dark: boolean; url: string | null }>({ src: null, dark: false, url: null })
  useEffect(() => {
    let live = true
    if (!url || !dark) return
    void lightenForDark(url).then((u) => { if (live) setOut({ src: u, dark: true, url }) })
    return () => { live = false }
  }, [url, dark])
  if (!url) return null
  if (!dark) return url
  return out.dark && out.url === url ? out.src : darkDone.get(url) ?? null
}

/** The screen logo bundled for a company whose stored file is not clean (Kinetic: transparent, name and arrow only, no tagline). The stored file still feeds PDFs. */
export const SCREEN_LOGO: Partial<Record<CompanyKind, string>> = { kinetic: '/brand/kinetic-line.png', fedrex: '/brand/fedrex.png' }

async function load(tenantId: string, kind: CompanyKind): Promise<string | null> {
  if (SCREEN_LOGO[kind]) return SCREEN_LOGO[kind] ?? null
  const hit = cache.get(tenantId)
  if (hit && hit.until > Date.now()) return hit.url
  // kept for the browser session too, so a page reload does not sign the logo again
  try {
    const kept = JSON.parse(sessionStorage.getItem(`brand-logo:${tenantId}`) ?? 'null') as { url: string | null; until: number } | null
    if (kept && kept.until > Date.now()) { cache.set(tenantId, kept); return kept.url }
  } catch { /* private mode */ }
  const { data } = await supabase
    .from('company_settings')
    .select('brand_mark_path, logo_path')
    .eq('tenant_id', tenantId)
    .maybeSingle()
  const row = data as { brand_mark_path: string | null; logo_path: string | null } | null
  // The WHOLE logo (it carries the company name and its tagline), else the small mark. Both companies are treated the same.
  const path = row?.logo_path || row?.brand_mark_path || null
  let url: string | null = null
  if (path) {
    const { data: signed } = await supabase.storage.from('company-assets').createSignedUrl(path, TTL_SECONDS)
    url = signed?.signedUrl ? await trimMargins(signed.signedUrl) : null
  }
  const entry = { url, until: Date.now() + (TTL_SECONDS - 120) * 1000 }
  cache.set(tenantId, entry)
  try { sessionStorage.setItem(`brand-logo:${tenantId}`, JSON.stringify(entry)) } catch { /* too big or private mode: the memory copy still works */ }
  keepImage(tenantId, url, kind)
  return url
}

/** Forget a company's cached mark (after the Admin uploads a new one). */
export const forgetBrand = (tenantId: string) => { cache.delete(tenantId); try { sessionStorage.removeItem(`brand-logo:${tenantId}`); localStorage.removeItem(keptKey(tenantId)) } catch { /* ignore */ } }

export function useCompanyBrand(): CompanyBrand {
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const id = company?.id ?? null
  const name = company?.name ?? ''
  const kind = companyKindOf(name)
  const [state, setState] = useState<{ id: string | null; url: string | null; done: boolean }>(() => {
    const now = id ? peek(id, kind) : null
    return now ? { id, url: now, done: false } : { id: null, url: null, done: false }
  })

  useEffect(() => {
    if (!id) return
    let live = true
    const now = peek(id, kind)
    if (now) setState((s) => (s.id === id && s.url === now ? s : { id, url: now, done: false }))
    void load(id, kind).then((url) => { if (live) setState({ id, url, done: true }) })
    return () => { live = false }
  }, [id, kind])

  // A result that belongs to a different company than the active one is never shown.
  const mine = state.id === id
  const dark = useUiStore((s) => s.theme === 'dark')
  // Final decisions (Shell): the RKS logo is never recoloured; it sits on a white tile in both modes
  const isRks = kind === 'rks'
  const themed = useThemedLogo(mine && !isRks ? state.url : null)
  const logoUrl = isRks ? (mine ? state.url : null) : themed
  return {
    name: name.toUpperCase(),
    shortName: name,
    initials: companyCode(name),
    kind,
    logoUrl,
    dark: isRks ? false : dark,
    loading: !mine || (!state.done && !state.url),
  }
}
