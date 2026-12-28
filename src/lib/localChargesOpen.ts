import { useAccess } from './access'
import { useCompanyKind } from './company'
import { useIsAdmin } from '../components/finance/shared'

/** Who sees the local charges page and tab: Admins, and a person given the one named right (nobody today). The database checks the same. */
export function useLocalChargesOpen(): { open: boolean; loaded: boolean } {
  const access = useAccess(); const admin = useIsAdmin()
  return { open: admin || access.can('local_charges.page.view'), loaded: admin || access.loaded }
}

/** Kinetic's terminal tariff, what we pay the terminals (Siddharth, 28 Dec: Admins and Accounts). The database checks the same (SQL 4024). */
export function useTerminalTariffOpen(): boolean {
  const access = useAccess(); const admin = useIsAdmin(); const kinetic = useCompanyKind() === 'kinetic'
  return kinetic && (admin || access.can('acc.receipts.use'))
}
