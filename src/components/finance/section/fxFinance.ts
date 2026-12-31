import { useAuthStore } from '../../../store/useAuthStore'
import { companyKindOf } from '../../../lib/companyKind'

/**
 * Fedrex 025 (siddharth, 31 Dec 2026, "make fedrex finance like this too"): the RKS Finance screens also stand at /cfs/finance, on Fedrex's own tables.
 * Everything that differs is asked here, so RKS and Kinetic get the same words, links and data as before.
 */
export const isFx = (): boolean => { const s = useAuthStore.getState(); return companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) === 'fedrex' }
/** A Finance address for the open company: /finance/payables, at Fedrex /cfs/finance/payables. */
export const fp = (path: string): string => (isFx() ? `/cfs${path}` : path)
/** The word for the open company. */
export const fxWord = <T,>(usual: T, fedrex: T): T => (isFx() ? fedrex : usual)
