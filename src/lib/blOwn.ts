import { useCompanyKind } from './company'
import { useAuthStore } from '../store/useAuthStore'
import { companyKindFrom } from './company'
import { ownDetailsOf, type OwnDetails } from './blOwnDetails'

/** Whose name, GST and PAN must stand on an import's MBL and HBL: the open company's own. */
export function ownBlDetails(): OwnDetails | null {
  const s = useAuthStore.getState()
  return ownDetailsOf(companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)))
}
export const useOwnBlDetails = (): OwnDetails | null => ownDetailsOf(useCompanyKind())
