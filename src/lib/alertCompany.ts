import type { CompanyKind } from './company'

/**
 * Row 005a (Kinetic audit): the bell and the warnings list show only the open company's alerts. Rows read from the notifications table
 * carry their company (tenant_id) and are filtered by it; the live alerts and warnings are worked out by the server for the saved active
 * company, which another tab or a cached answer can leave pointing at the other company. As a safety net, a line that names the other
 * company's booking or invoice number (RKS: RKSF2627000010, RKS2627056; Kinetic: KLF..., KLNVO..., KLINV...) is left out.
 */
const REF: Partial<Record<CompanyKind, RegExp>> = {
  rks: /\bRKS[A-Z]{0,4}\d{6,}/i,
  kinetic: /\bKL[A-Z]{0,4}\d{6,}/i,
}

/** Does this text name a booking or invoice number of a company other than `kind`? */
export function namesOtherCompany(text: string, kind: CompanyKind): boolean {
  return (Object.keys(REF) as CompanyKind[]).some((k) => k !== kind && REF[k]!.test(text))
}
