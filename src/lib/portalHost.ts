import type { CompanyKind } from './company'
import { hostCompanyKind } from './hostCompany'

/**
 * Portal dev pack (Siddharth, 14 Dec 2026), section 2: every company lives on its own subdomain and the subdomain decides
 * the company. This file holds the plain rules (no Supabase, no React) so tests/portal can run them in node.
 *
 * The header below is sent with every database call while a portal user is signed in on a company subdomain.
 * SQL 1200 makes auth_tenant_id() read it first and return that company only if the person has a login there.
 * Staff do not send it yet: that is the two-device fix (docs/PORTAL_PLAN.md, section 4).
 */
export const COMPANY_HEADER = 'x-sd-company'

export type PortalKind = 'customer' | 'agent'

/** Which outside portals each company runs. Fedrex has none: fedrex.shippingdesk.in is for staff and Admins only. */
export const PORTAL_KINDS: Record<CompanyKind, PortalKind[]> = { kinetic: ['customer', 'agent'], rks: ['customer'], fedrex: [] }

export interface PortalSite {
  kind: CompanyKind
  name: string
  host: string
  /** Main colour, dark and light tints (pack section 5; open decision Q6). */
  colour: string
  colourDark: string
  colourLight: string
  logo: string
  favicon: string
}

export const PORTAL_SITES: Record<CompanyKind, PortalSite> = {
  kinetic: { kind: 'kinetic', name: 'Kinetic Line', host: 'kinetic.shippingdesk.in', colour: '#4B50C8', colourDark: '#3A3EA6', colourLight: '#ECEDFB', logo: '/brand/kinetic-line.png', favicon: '/brand/kinetic-line.png' },
  rks: { kind: 'rks', name: 'RKS Global Logistics', host: 'rks.shippingdesk.in', colour: '#0E8C80', colourDark: '#0B6F66', colourLight: '#E3F3F1', logo: '/brand/rks.png', favicon: '/favicon.svg?v=2' },
  fedrex: { kind: 'fedrex', name: 'Fedrex Terminals', host: 'fedrex.shippingdesk.in', colour: '#B45309', colourDark: '#92400E', colourLight: '#FEF3C7', logo: '/brand/fedrex.png', favicon: '/brand/fedrex.png' },
}

/** The company cards on the picker, in this order. The Fedrex card is for staff. */
export const PICKER_ORDER: CompanyKind[] = ['kinetic', 'rks', 'fedrex']

// ---------------------------------------------------------------------------------------------------------------------
// Switches set in Vercel once the matching DEV step is done (docs/PORTAL_PLAN.md, section 6). All off by default.
// ---------------------------------------------------------------------------------------------------------------------
type Env = Record<string, string | undefined>
const env = (): Env => ((import.meta as unknown as { env?: Env }).env ?? {})
/** shippingdesk.in shows the company cards and no login form (step 6). Moves staff sign-in to the subdomains. */
export const rootPickerOn = (e: Env = env()) => e.VITE_ROOT_PICKER === '1'
/** Password reset links go back to the subdomain they were asked from (step 3: Supabase redirect URLs added). */
export const subdomainRedirectsOn = (e: Env = env()) => e.VITE_SUBDOMAIN_REDIRECTS === '1'
/** Edge functions get the company header too (step 5: functions redeployed with the new CORS list). */
export const functionsHeaderOn = (e: Env = env()) => e.VITE_FUNCTIONS_COMPANY_HEADER === '1'

/** shippingdesk.in itself or www: the address that shows the picker once rootPickerOn is set. */
export function isRootHost(host: string): boolean {
  const h = host.toLowerCase()
  return h === 'shippingdesk.in' || h === 'www.shippingdesk.in'
}

// ---------------------------------------------------------------------------------------------------------------------
// The company this tab speaks for. Set once the signed-in person is known to be a portal user on a company subdomain.
// ---------------------------------------------------------------------------------------------------------------------
let tabCompany: CompanyKind | null = null
export function setTabCompany(kind: CompanyKind | null) { tabCompany = kind }
export function tabCompanyKind(): CompanyKind | null { return tabCompany }

/**
 * Kinetic two-device fix (sweep 18 Dec): staff working in Kinetic send the company with every database call too, so a
 * Kinetic tab keeps reading Kinetic even when the same login is open on RKS or Fedrex somewhere else. SQL 1200 already
 * accepts the header for a staff membership. RKS and Fedrex staff are unchanged until it is approved for them.
 */
let staffCompany: CompanyKind | null = null
export function setStaffCompany(kind: CompanyKind | null) { staffCompany = kind }
export function staffCompanyKind(): CompanyKind | null { return staffCompany }

/**
 * The header to add to one request, or null. Database calls (/rest/v1/) always carry it while a company is set;
 * edge functions only once they are redeployed to accept it (a header they do not list fails the browser's check).
 */
export function companyHeaderFor(url: string, kind: CompanyKind | null = tabCompany ?? staffCompany, functionsOn: boolean = functionsHeaderOn()): string | null {
  if (!kind) return null
  if (url.includes('/rest/v1/')) return kind
  // files too: without it a login of both companies is judged by its home company, and an upload on the other portal is refused. Fedrex as it was
  if (kind !== 'fedrex' && url.includes('/storage/v1/')) return kind
  if (functionsOn && url.includes('/functions/v1/')) return kind
  return null
}

/** Adds the company header to fetch options, keeping every header already set. */
export function withCompanyHeader(url: string, init: RequestInit | undefined, kind: CompanyKind | null = tabCompany ?? staffCompany, functionsOn: boolean = functionsHeaderOn()): RequestInit | undefined {
  const code = companyHeaderFor(url, kind, functionsOn)
  if (!code) return init
  const headers = new Headers(init?.headers ?? undefined)
  headers.set(COMPANY_HEADER, code)
  return { ...(init ?? {}), headers }
}

// ---------------------------------------------------------------------------------------------------------------------
// Login on a company subdomain
// ---------------------------------------------------------------------------------------------------------------------
/** The plain message for a login that does not belong to this company. Never says where else the email exists. */
export function notRecognisedMessage(kind: CompanyKind): string {
  return `Email or password not recognised for ${PORTAL_SITES[kind].name}.`
}
export const isNotRecognised = (msg: string | null | undefined) => !!msg && /^Email or password not recognised for /.test(msg)

/**
 * The sign-in error shown on a company subdomain. A wrong password reads exactly like a login from another company,
 * so the page cannot be used to find out whether an email and password are right somewhere else.
 */
export function signInErrorFor(host: string, authMessage: string): string {
  const kind = hostCompanyKind(host)
  if (kind && /invalid login credentials/i.test(authMessage)) return notRecognisedMessage(kind)
  return authMessage
}

/** Pack KA01: /agent/login (and anything under /agent) shows the agent sign-in wording. */
export function isAgentLoginPath(path: string): boolean {
  return /^\/agent(\/|$)/.test(path)
}

/** What portal_login_check (SQL 1200) answered for this company. */
export type LoginCheck = 'customer' | 'agent' | 'staff' | null

/**
 * May this portal user stay signed in on this host?
 *  - no company host (shippingdesk.in, a preview, localhost): yes, as before the pack.
 *  - check not available (1200 not applied yet): yes, as before.
 *  - otherwise only a customer or agent login of a kind this company offers.
 */
export function portalLoginAllowed(hostKind: CompanyKind | null, check: LoginCheck | 'unavailable'): boolean {
  if (!hostKind || check === 'unavailable') return true
  if (check !== 'customer' && check !== 'agent') return false
  return PORTAL_KINDS[hostKind].includes(check)
}

/**
 * What a portal login sees when the home call gave no home. `failed`: the call broke, or the login is known to have a home.
 * The old portal page has a statement of account and another company's name on it, so a customer of RKS or Kinetic, or a Kinetic agent, never gets it (rule 21 of docs/RKS_PORTAL_RULES.md):
 * 'retry' says that it did not open, 'closed' that this login opens nothing here (any more). When we cannot tell whose login it is, 'retry' too.
 * `at`: the company of the address, for a customer; on those two addresses a customer without any login left gets 'closed' as well.
 */
export function pageWithoutHome(failed: boolean, rks: LoginCheck | 'unavailable', kinetic: LoginCheck | 'unavailable', at: CompanyKind | null = null): 'retry' | 'closed' | 'old' {
  if (rks === 'unavailable' || kinetic === 'unavailable') return 'retry'
  if (rks === 'customer' || kinetic === 'customer' || kinetic === 'agent') return failed ? 'retry' : 'closed'
  if (rks === null && kinetic === null && (at === 'rks' || at === 'kinetic')) return failed ? 'retry' : 'closed'
  return 'old'
}

/**
 * Features 19 Dec 2026, section 4 (Siddharth, Dec 13 decision): a company's customer and agent logins work only on that
 * company's own address. Any other address (www.shippingdesk.in, the vercel.app name, another company's subdomain) shows
 * a page pointing to the right one and no data. localhost stays open for development.
 */
export function portalHostAllowed(company: CompanyKind, host: string): boolean {
  const h = host.toLowerCase()
  if (h === 'localhost' || h === '127.0.0.1') return true
  return h === PORTAL_SITES[company].host
}

/** Browser tab title per portal page: "RKS Global Logistics · Customer portal". */
export function portalTitle(kind: CompanyKind, portal: PortalKind, page?: string): string {
  const base = `${PORTAL_SITES[kind].name} · ${portal === 'agent' ? 'Agent portal' : 'Customer portal'}`
  return page ? `${page} · ${base}` : base
}

/** Reset links: back to the company subdomain once allowed, else the old canonical address. */
export function resetRedirectFor(origin: string, host: string, redirectsOn: boolean = subdomainRedirectsOn()): string {
  const h = host.toLowerCase()
  if (redirectsOn && hostCompanyKind(h) && h.endsWith('.shippingdesk.in')) return origin
  if (h === 'shippingdesk.in' || h.endsWith('.shippingdesk.in')) return 'https://shippingdesk.in'
  return origin
}

/** Picker link on a subdomain's login page. */
export function pickerUrl(host: string, rootOn: boolean = rootPickerOn()): string {
  const h = host.toLowerCase()
  if (h.endsWith('.shippingdesk.in')) return rootOn ? 'https://shippingdesk.in/' : 'https://shippingdesk.in/companies'
  return '/companies'
}

/** Tab title and icon for a portal page on a company subdomain (pack 2.1). No-op elsewhere, so staff tabs are untouched. */
export function applyPortalTab(hostKind: CompanyKind | null, portal: PortalKind, page?: string): void {
  if (!hostKind || typeof document === 'undefined') return
  document.title = portalTitle(hostKind, portal, page)
  const href = PORTAL_SITES[hostKind].favicon
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]').forEach((l) => {
    l.href = href
    l.removeAttribute('type')
  })
}
