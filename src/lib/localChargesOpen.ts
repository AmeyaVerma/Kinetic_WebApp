import { useAccess } from './access'
import { useIsAdmin } from '../components/finance/shared'

/** Who sees the local charges page and tab: Admins, and a person given the one named right (nobody today). The database checks the same. */
export function useLocalChargesOpen(): { open: boolean; loaded: boolean } {
  const access = useAccess(); const admin = useIsAdmin()
  return { open: admin || access.can('local_charges.page.view'), loaded: admin || access.loaded }
}
