import { KINETIC_TENANT_ID, RKS_TENANT_ID } from './klDomain'

/**
 * 1380 (18 Dec): RKS and Kinetic share one set of exchange rates. The database keeps a row per company and a trigger keeps the
 * sister company's row identical (rate, source, entered by, proof file, correction history). This only names the other company
 * for the screens; Fedrex is not part of the pair.
 */
export function fxSisterName(tenantId: string | null | undefined): string | null {
  if (tenantId === RKS_TENANT_ID) return 'Kinetic Line'
  if (tenantId === KINETIC_TENANT_ID) return 'RKS Global Logistics'
  return null
}
