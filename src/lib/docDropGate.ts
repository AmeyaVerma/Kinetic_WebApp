import { companyKindOf } from './companyKind'
/** Doc Drop is for RKS and Kinetic; Fedrex has none. */
export const tenantKindIs = (name: string | undefined): boolean => { const k = companyKindOf(name); return k === 'rks' || k === 'kinetic' }
