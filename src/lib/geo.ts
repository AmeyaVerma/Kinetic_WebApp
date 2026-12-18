import { useEffect, useState } from 'react'
import { gstStateName } from './invoiceCalc'

/**
 * Countries and their states (Ameya, 17 Dec: pick the country, then the states of that country are listed, everywhere a state or
 * country is entered). The list is bundled with the app (src/data/countries-states.json, made by scripts/gen-countries-states.cjs
 * from the country-state-city package) and loaded on first use, so no outside service is called.
 *
 * India's states are the GST list (the same names save_invoice and the tax type use), so a state picked here always maps to its
 * GST state code. Saved values that are not on the list are still shown as saved; nothing already stored is rewritten.
 */
export interface GeoCountry { c: string; n: string; s: string[] }

/** India's states and union territories, by GST state code order of name (no "Other Territory"). */
export const INDIA_STATES: string[] = Array.from({ length: 38 }, (_, i) => gstStateName(String(i + 1).padStart(2, '0')))
  .filter((n): n is string => !!n)
  .sort((a, b) => a.localeCompare(b))

let cache: GeoCountry[] | null = null
let loading: Promise<GeoCountry[]> | null = null
export function loadGeo(): Promise<GeoCountry[]> {
  if (cache) return Promise.resolve(cache)
  loading ??= import('../data/countries-states.json').then((m) => {
    const list = (m.default as GeoCountry[]).map((c) => (c.c === 'IN' ? { ...c, s: INDIA_STATES } : c))
    cache = list
    return list
  })
  return loading
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  .replace(/\./g, '').replace(/ & /g, ' and ').replace(/\s*\(the\)$/, '').replace(/^the /, '').replace(/\s+/g, ' ')
/** Short forms seen in saved data, mapped to the list's names. */
const ALIASES: Record<string, string> = {
  in: 'India', ind: 'India', bharat: 'India',
  uae: 'United Arab Emirates', 'u a e': 'United Arab Emirates', dubai: 'United Arab Emirates',
  usa: 'United States', us: 'United States', 'united states of america': 'United States', america: 'United States',
  uk: 'United Kingdom', 'great britain': 'United Kingdom', england: 'United Kingdom', britain: 'United Kingdom',
  ksa: 'Saudi Arabia', 'south korea': 'South Korea', korea: 'South Korea', 'republic of korea': 'South Korea',
  russia: 'Russia', vietnam: 'Vietnam', 'viet nam': 'Vietnam', holland: 'Netherlands', 'the netherlands': 'Netherlands',
  china: 'China', prc: 'China', turkey: 'Turkey', turkiye: 'Turkey', 'hong kong': 'Hong Kong S.A.R.',
  // the ISO-style spellings the Sea Ports master and older imports use
  'korea, republic of': 'South Korea', 'russian federation': 'Russia', 'iran, islamic republic of': 'Iran', 'syrian arab republic': 'Syria',
  'taiwan (province of china)': 'Taiwan', 'tanzania, united republic of': 'Tanzania', 'venezuela (bolivarian republic of)': 'Venezuela',
  'congo, the democratic republic of the': 'Congo, Democratic Republic of the', 'cote d\'ivoire': "Cote D'Ivoire (Ivory Coast)", 'ivory coast': "Cote D'Ivoire (Ivory Coast)",
  'brunei darussalam': 'Brunei', 'lao people\'s democratic republic': 'Laos', 'timor-leste': 'East Timor', 'eswatini': 'Swaziland',
  'virgin islands (us)': 'Virgin Islands (US)', 'saint barthelemy': 'Saint-Barthelemy', 'sint maarten (dutch part)': 'Sint Maarten (Dutch part)',
  'philippines': 'Philippines', 'sudan': 'Sudan', 'bahamas': 'The Bahamas', gambia: 'The Gambia', 'cabo verde': 'Cape Verde',
}

/** The list entry a saved country means (any case, short forms like UAE or USA), or null. */
export function findCountry(list: GeoCountry[], value: string | null | undefined): GeoCountry | null {
  if (!value || !value.trim()) return null
  const n = norm(value)
  const alias = ALIASES[n]
  return list.find((c) => norm(c.n) === n || c.c.toLowerCase() === n || (alias && c.n === alias)) ?? null
}

/** The countries, once loaded (empty until then). */
export function useGeo(): GeoCountry[] {
  const [list, setList] = useState<GeoCountry[]>(cache ?? [])
  useEffect(() => {
    if (cache) return
    let live = true
    void loadGeo().then((l) => { if (live) setList(l) })
    return () => { live = false }
  }, [])
  return list
}

export function useCountryNames(): string[] {
  return useGeo().map((c) => c.n)
}

/**
 * The states of a country. `fallback` is the country to use when none is entered (parties: blank means India).
 * null while the list loads or when the country is not on the list; [] when the country has no states on record.
 */
export function useStatesOf(country: string | null | undefined, fallback?: string): string[] | null {
  const list = useGeo()
  const c = (country ?? '').trim() || fallback || ''
  if (!c) return null
  if (findCountry([{ c: 'IN', n: 'India', s: [] }], c)) return INDIA_STATES // no need to wait for the file
  if (!list.length) return null
  return findCountry(list, c)?.s ?? null
}

/** The list's spelling of a saved state (any case), or the saved text as it is. */
export function canonicalState(states: string[] | null, value: string | null | undefined): string {
  const v = (value ?? '').trim()
  if (!v || !states) return v
  return states.find((s) => norm(s) === norm(v)) ?? v
}

/** Whether a state belongs to a country's list (used to clear the state when the country changes). */
export function stateFits(states: string[] | null, value: string | null | undefined): boolean {
  const v = (value ?? '').trim()
  if (!v || !states) return true
  return states.some((s) => norm(s) === norm(v))
}
