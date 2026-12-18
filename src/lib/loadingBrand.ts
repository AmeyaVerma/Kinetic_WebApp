import { companyKindOf, type CompanyKind } from './companyKind'
import { hostCompanyKind } from './hostCompany'

/**
 * Row 001 (Kinetic audit, 17 Dec): which company's look the loading screen wears before the company list has arrived.
 * The open company wins; then the company of the address (kinetic.shippingdesk.in), the same rule the sign-in page uses;
 * then the company last opened on this browser (its name is kept under sd.companyName). Anything else keeps the plain loading look.
 */
export function loadingKind(opts: { activeName?: string | null; host?: string; storedName?: string | null }): CompanyKind | null {
  if (opts.activeName) return companyKindOf(opts.activeName)
  const byHost = hostCompanyKind(opts.host ?? '')
  if (byHost) return byHost
  if (opts.storedName && opts.storedName.trim()) return companyKindOf(opts.storedName)
  return null
}

/** loadingKind() for this browser: the address bar and the last company name saved by the shell. */
export function browserLoadingKind(activeName?: string | null): CompanyKind | null {
  let storedName: string | null = null
  try { storedName = localStorage.getItem('sd.companyName') } catch { /* private mode */ }
  return loadingKind({ activeName, host: typeof window === 'undefined' ? '' : window.location.hostname, storedName })
}
