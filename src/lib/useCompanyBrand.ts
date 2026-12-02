import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyCode, companyKindOf, type CompanyKind } from './company'

export interface CompanyBrand {
  /** The company's own name, uppercased, as printed top-left. Known as soon as the company is, so it never shows the other company's. */
  name: string
  shortName: string
  initials: string
  kind: CompanyKind
  /** Signed URL of the wide mark (or logo), or null while loading / when the company has none. */
  logoUrl: string | null
  loading: boolean
}

// One signed URL per company, kept for most of its life so switching screens never refetches or flashes.
const cache = new Map<string, { url: string | null; until: number }>()
const TTL_SECONDS = 3600

/**
 * Trims the empty margins (transparent or plain white) around a logo, so it fills its box evenly and never looks cropped or tiny.
 * Only empty edges are removed; no part of the drawing is touched. Any problem (no canvas, no CORS) returns the original image.
 */
async function trimMargins(url: string): Promise<string> {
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
    // in its box even when its edges are centred. Pad the lighter side with transparency (at most 25% of the width) so the weight sits nearer the middle.
    const dx = sx / n - (x0 + x1) / 2
    const pad2 = Math.abs(dx) > tw * 0.03 ? Math.min(Math.round(Math.abs(dx) * 2), Math.round(tw * 0.25)) : 0
    if (tw >= w - 2 && th >= h - 2 && !pad2) return url
    const out = document.createElement('canvas')
    out.width = tw + pad2; out.height = th
    out.getContext('2d')?.drawImage(cv, x0, y0, tw, th, dx < 0 ? pad2 : 0, 0, tw, th)
    return out.toDataURL('image/png')
  } catch { return url }
}

async function load(tenantId: string): Promise<string | null> {
  const hit = cache.get(tenantId)
  if (hit && hit.until > Date.now()) return hit.url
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
  cache.set(tenantId, { url, until: Date.now() + (TTL_SECONDS - 120) * 1000 })
  return url
}

/** Forget a company's cached mark (after the Admin uploads a new one). */
export const forgetBrand = (tenantId: string) => cache.delete(tenantId)

export function useCompanyBrand(): CompanyBrand {
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId))
  const id = company?.id ?? null
  const name = company?.name ?? ''
  const kind = companyKindOf(name)
  const [state, setState] = useState<{ id: string | null; url: string | null; done: boolean }>({ id: null, url: null, done: false })

  useEffect(() => {
    if (!id) return
    let live = true
    void load(id).then((url) => { if (live) setState({ id, url, done: true }) })
    return () => { live = false }
  }, [id])

  // A result that belongs to a different company than the active one is never shown.
  const mine = state.id === id
  return {
    name: name.toUpperCase(),
    shortName: name,
    initials: companyCode(name),
    kind,
    logoUrl: mine ? state.url : null,
    loading: !mine || !state.done,
  }
}
