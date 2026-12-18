import type { CompanyKind } from './company'
/** Final decisions (Company picker): the picker shows only on shippingdesk.in. A company address (rks.shippingdesk.in) opens straight into that company. */
export function hostCompanyKind(host: string = typeof window === 'undefined' ? '' : window.location.hostname): CompanyKind | null {
  const h = host.toLowerCase()
  if (/^rks[.-]/.test(h)) return 'rks'
  if (/^kinetic[.-]|^kl\./.test(h)) return 'kinetic'
  if (/^fedrex[.-]/.test(h)) return 'fedrex'
  return null
}
