import { companyKindOf, type CompanyKind } from './companyKind'
import { hostCompanyKind } from './hostCompany'

/** sessionStorage key: the company opened in this browser tab since sign-in. Set by the shell, cleared on sign-out. */
export const OPEN_COMPANY_KEY = 'sd.openCompanyName'

/**
 * Row 001 (Kinetic audit, 17 Dec): which company's look the loading screen wears before the company list has arrived.
 * The open company wins; then the company of the address (kinetic.shippingdesk.in), the same rule the sign-in page uses;
 * then the company already opened in this tab since sign-in (a refresh). Anything else keeps the plain loading look.
 * 18 Dec (Sidd): shippingdesk.in shows no company's animation until a company is picked, so the company last used on this
 * browser (localStorage sd.companyName) no longer counts: it made Kinetic play on shippingdesk.in before anyone chose Kinetic.
 */
export function loadingKind(opts: { activeName?: string | null; host?: string; openName?: string | null }): CompanyKind | null {
  if (opts.activeName) return companyKindOf(opts.activeName)
  const byHost = hostCompanyKind(opts.host ?? '')
  if (byHost) return byHost
  if (opts.openName && opts.openName.trim()) return companyKindOf(opts.openName)
  return null
}

/** loadingKind() for this browser tab: the address bar and the company opened in this tab since sign-in. */
export function browserLoadingKind(activeName?: string | null): CompanyKind | null {
  let openName: string | null = null
  try { openName = sessionStorage.getItem(OPEN_COMPANY_KEY) } catch { /* private mode */ }
  return loadingKind({ activeName, host: typeof window === 'undefined' ? '' : window.location.hostname, openName })
}

/** Forget the company opened in this tab (sign-out), so the next sign-in on shippingdesk.in starts on the plain loader. */
export function forgetOpenCompany() {
  try { sessionStorage.removeItem(OPEN_COMPANY_KEY) } catch { /* nothing to clear */ }
}
