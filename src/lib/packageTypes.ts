import { supabase } from './supabaseClient'

/**
 * Package types (Quick Changes 8). The booking holds the type's code ("PX", "BE"); documents print the count with the type's name in
 * capitals, plural when the count is more than one: "120 BUNDLES". The code-to-name list is loaded once after sign-in (Layout);
 * a value that is not in the list (an older free-text value such as "Cartons") prints as it was typed, in capitals.
 */
let names = new Map<string, string>()
let loading: Promise<void> | null = null

export function loadPackageTypes(force = false): Promise<void> {
  if (loading && !force) return loading
  loading = Promise.resolve(supabase.from('package_types').select('code,name').then(({ data }) => {
    const m = new Map<string, string>()
    for (const r of (data ?? []) as { code: string; name: string | null }[]) if (r.name) m.set(r.code.toUpperCase(), r.name)
    names = m
  }))
  return loading
}

function plural(word: string): string {
  const w = word.toUpperCase()
  if (/(S|X|CH|SH)$/.test(w)) return w.endsWith('S') ? w : `${w}ES`
  return `${w}S`
}

/** The kind of package as printed: the name in capitals, plural for more than one ("BUNDLES"). */
export function packageKind(code: string | null | undefined, count?: number | string | null): string {
  const raw = String(code ?? '').trim()
  if (!raw) return ''
  const name = names.get(raw.toUpperCase()) ?? raw
  const many = Number(count) > 1
  return many ? plural(name) : name.toUpperCase()
}

/** "120 BUNDLES" -- the count and the kind together. */
export function packageLine(count: number | string | null | undefined, code: string | null | undefined): string {
  return [count === null || count === undefined || count === '' || Number(count) === 0 ? '' : String(count), packageKind(code, count)].filter(Boolean).join(' ')
}

/**
 * 18 Dec tidy-up (Kinetic): a package type on screen as "PX – Pallets", from the same code-to-name list. A code not in the list (or an
 * older free-text value) shows as it is.
 */
export function packageLabel(code: string | null | undefined): string {
  const raw = String(code ?? '').trim()
  if (!raw) return ''
  const name = names.get(raw.toUpperCase())
  return name && name.toUpperCase() !== raw.toUpperCase() ? `${raw} – ${name}` : raw
}
