import type { CompanyKind } from './company'
import { rksLogoSrc } from './useCompanyBrand'

/**
 * Final decisions (Login): the sign-in page no longer shows the ShippingDesk name or logo. It shows the company of the address:
 * kinetic.* is Kinetic Line, fedrex.* is Fedrex Terminals, every other address (rks.shippingdesk.in, shippingdesk.in, a preview) is RKS Global Logistics.
 */
export function loginKind(host: string = typeof window === 'undefined' ? '' : window.location.hostname): CompanyKind {
  const h = host.toLowerCase()
  if (/^kinetic[.-]|^kl\./.test(h)) return 'kinetic'
  if (/^fedrex[.-]/.test(h)) return 'fedrex'
  return 'rks'
}

export interface LoginBrand {
  kind: CompanyKind
  name: string
  logo: string
  /** The globe's hue turn from its own teal (degrees), so each company's globe wears its colours. */
  globeHue: number
  /** Panel background and the sign-in button colours. */
  panel: { bg: string; image: string }
  button: string
}

export function loginBrand(kind: CompanyKind = loginKind()): LoginBrand {
  if (kind === 'kinetic') return {
    kind, name: 'Kinetic Line', logo: '/brand/kinetic-line.webp', globeHue: 0,
    panel: { bg: '#0b2b2b', image: 'radial-gradient(circle at 82% 18%, rgba(20, 184, 166, 0.16), transparent 46%), linear-gradient(145deg, #07191b 0%, #0b2b2b 48%, #0f3d3a 100%)' },
    button: 'bg-[#0f766e] hover:bg-[#0d6b64] dark:bg-[#14b8a6] dark:text-[#04201d] dark:hover:bg-[#2dc7b6]',
  }
  if (kind === 'fedrex') return {
    kind, name: 'Fedrex Terminals', logo: '/brand/fedrex.webp', globeHue: -150,
    panel: { bg: '#2a1a0b', image: 'radial-gradient(circle at 82% 18%, rgba(245, 158, 11, 0.16), transparent 46%), linear-gradient(145deg, #1b1207 0%, #2a1a0b 48%, #3d2a0f 100%)' },
    button: 'bg-[#b45309] hover:bg-[#92400e] dark:bg-[#f59e0b] dark:text-[#1b1207] dark:hover:bg-[#fbbf24]',
  }
  return {
    kind: 'rks', name: 'RKS Global Logistics', logo: rksLogoSrc(), globeHue: 48,
    panel: { bg: '#0B1630', image: 'radial-gradient(circle at 82% 18%, rgba(59, 111, 224, 0.20), transparent 46%), radial-gradient(circle at 12% 92%, rgba(236, 53, 1, 0.12), transparent 40%), linear-gradient(145deg, #070F22 0%, #0B1630 48%, #10224A 100%)' },
    button: 'bg-[#0A3FB4] hover:bg-[#08318C] dark:bg-[#3B6FE0] dark:text-white dark:hover:bg-[#5A86E8]',
  }
}

export { hostCompanyKind } from './hostCompany'
