import type { CompanyKind } from './company'
import { hostCompanyKind } from './hostCompany'

/** Companies with a privacy page (A11). Fedrex has none: there /privacy is not a page and nothing links to it. */
export type PrivacyKind = Exclude<CompanyKind, 'fedrex'>
export const PRIVACY_PATH = '/privacy'
const kindOf = (k: string | null): PrivacyKind | null => (k === 'rks' || k === 'kinetic' ? k : null)

/** Whose page an address shows: the company of the web address; on the shared address the one asked for, else both to choose from. Null = no such page here. */
export function privacyKinds(host: string, search: string): PrivacyKind[] | null {
  const own = hostCompanyKind(host)
  if (own) { const k = kindOf(own); return k && [k] }
  const asked = kindOf(new URLSearchParams(search).get('company'))
  return asked ? [asked] : ['rks', 'kinetic']
}
/** The link to a company's page, or null for a company without one. */
export const privacyLink = (k: CompanyKind | null): string | null => (k === null ? PRIVACY_PATH : kindOf(k) && `${PRIVACY_PATH}?company=${k}`)
