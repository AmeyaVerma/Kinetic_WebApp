import type { CompanyKind } from './company'
import { hostCompanyKind } from './hostCompany'
import { PORTAL_SITES } from './portalHost'
import { isShippingdeskHost, sharedSessionOn } from './sharedSession'

/**
 * Plan 18 Dec, S2 and S3: each company on its own address (rks., kinetic., fedrex.shippingdesk.in).
 * Plain rules only (no Supabase, no React).
 */

/** The company of a real company address (rks.shippingdesk.in). Null on www, previews (kinetic-web-app.vercel.app
    also starts with "kinetic-") and localhost, so nothing changes there. */
export function companyAddressKind(host: string = typeof window === 'undefined' ? '' : window.location.hostname): CompanyKind | null {
  const h = host.toLowerCase()
  return h.endsWith('.shippingdesk.in') ? hostCompanyKind(h) : null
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
 * S3 (1): after sign-in, where should this staff member go? Only from www (or the bare domain), only with exactly one
 * company. Null = stay. Admins and others with two or more companies stay for the picker.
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
  if (!pathname || pathname === '/' || /^\/(login|companies)\/?$/i.test(pathname) || /^\/agent\/login\/?$/i.test(pathname)) return '/'
  return `${pathname}${search}${hash}`
}
