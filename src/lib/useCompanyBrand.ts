import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyKindOf, type CompanyKind } from './company'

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

const initialsOf = (name: string) => {
  if (/^rks/i.test(name)) return 'RKS'
  if (/^kinetic/i.test(name)) return 'KL'
  return name.split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0]).join('').toUpperCase()
}

// One signed URL per company, kept for most of its life so switching screens never refetches or flashes.
const cache = new Map<string, { url: string | null; until: number }>()
const TTL_SECONDS = 3600

async function load(tenantId: string, kind: CompanyKind): Promise<string | null> {
  const hit = cache.get(tenantId)
  if (hit && hit.until > Date.now()) return hit.url
  const { data } = await supabase
    .from('company_settings')
    .select('brand_mark_path, logo_path')
    .eq('tenant_id', tenantId)
    .maybeSingle()
  const row = data as { brand_mark_path: string | null; logo_path: string | null } | null
  // The mark, else the full logo. Kinetic keeps its icon rather than a full logo that already carries its own wording.
  const path = row?.brand_mark_path || (kind === 'rks' ? row?.logo_path : null) || null
  let url: string | null = null
  if (path) {
    const { data: signed } = await supabase.storage.from('company-assets').createSignedUrl(path, TTL_SECONDS)
    url = signed?.signedUrl ?? null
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
    void load(id, kind).then((url) => { if (live) setState({ id, url, done: true }) })
    return () => { live = false }
  }, [id, kind])

  // A result that belongs to a different company than the active one is never shown.
  const mine = state.id === id
  return {
    name: name.toUpperCase(),
    shortName: name,
    initials: initialsOf(name),
    kind,
    logoUrl: mine ? state.url : null,
    loading: !mine || !state.done,
  }
}
