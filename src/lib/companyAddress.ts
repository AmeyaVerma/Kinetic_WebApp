import type { CompanyKind } from './company'
import { hostCompanyKind } from './hostCompany'
import { PORTAL_SITES } from './portalHost'
import { devShippingdeskHost, isShippingdeskHost, sharedSessionOn } from './sharedSession'

/**
 * Plan 18 Dec, S2 and S3: each company on its own address (rks., kinetic., fedrex.shippingdesk.in).
 * Plain rules only (no Supabase, no React).
 */

/** The company of a real company address (rks.shippingdesk.in). Null on www, previews (kinetic-web-app.vercel.app
    also starts with "kinetic-") and localhost, so nothing changes there. */
export function companyAddressKind(host: string = typeof window === 'undefined' ? '' : window.location.hostname): CompanyKind | null {
  const h = host.toLowerCase()
  return h.endsWith('.shippingdesk.in') || devShippingdeskHost(h) ? hostCompanyKind(h) : null
}

/**
 * S3: people are moved between addresses only on shippingdesk.in, and only while the session is shared by every
 * address (VITE_SHARED_SESSION=1); without it, the new address would ask them to sign in again.
 */
export function addressMovesOn(host: string = typeof window === 'undefined' ? '' : window.location.hostname, shared: boolean = sharedSessionOn(host)): boolean {
  return shared && isShippingdeskHost(host)
}

/** A company's own address, keeping the path (and query) the person was on. */
export function companyAddressUrl(kind: CompanyKind, path: string = '/'): string {
  const p = path.startsWith('/') ? path : `/${path}`
  return `https://${PORTAL_SITES[kind].host}${p}`
}

/**
 * Subdomains v2 (22 Dec): a company address shows that company's own sign-in (logo, name, "Powered by
 * ShippingDesk"). Only with the shared session switch, so live stays as it is until Ameya says yes. Null = the normal sign-in.
 */
export function brandedLoginKind(host: string = typeof window === 'undefined' ? '' : window.location.hostname, shared: boolean = sharedSessionOn(host)): CompanyKind | null {
  return shared ? companyAddressKind(host) : null
}

/** Where a person lands on a company address after being moved there with no second sign-in (Ameya 22 Dec: rks.shippingdesk.in/home). */
export const COMPANY_HOME = '/home'
/** A move that starts at Home (the path is the plain "/") opens /home on the new address; any other page is kept. */
export const movePath = (path: string): string => (!path || path === '/' ? COMPANY_HOME : path)

/**
 * S3 (1), changed in v2: after sign-in on www, which company address does this staff member belong at? Only from www (or the bare
 * domain), only with exactly one company. Null = stay. Admins and others with two or more companies stay on www as today.
 * They are no longer moved silently: the app shows a "Continue at rks.shippingdesk.in" step first (ContinueAtScreen).
 */
export function homeAddressFor(host: string, companyKinds: CompanyKind[], movesOn: boolean): CompanyKind | null {
  if (!movesOn || companyKinds.length !== 1) return null
  if (companyAddressKind(host)) return null // already on a company address: right one opens, wrong one shows "No access"
  return companyKinds[0]
}

/** S3 (2, 3): a picked company opens on its own address unless this tab is already there. Null = stay here. */
export function switchAddressFor(host: string, kind: CompanyKind | null, movesOn: boolean): CompanyKind | null {
  if (!movesOn || !kind) return null
  return companyAddressKind(host) === kind ? null : kind
}

/**
 * Ameya (19 Dec): the page to open once a company is picked in front of it (a reload, or a link opened in a new tab),
 * so the person lands where they were and not on Home. The sign-in and picker addresses themselves open Home.
 */
export function keptPath(pathname: string, search: string = '', hash: string = ''): string {
  // one leading slash only: "//other-site.com" would be read by the browser as another website
  pathname = pathname && `/${pathname.replace(/^[/\\]+/, '')}`
  if (!pathname || pathname === '/' || /^\/(login|companies)\/?$/i.test(pathname) || /^\/agent\/login\/?$/i.test(pathname)) return '/'
  return `${pathname}${search}${hash}`
}
