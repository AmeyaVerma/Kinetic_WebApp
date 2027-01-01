import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'

/** SQL 4080 (siddharth, A17): at Kinetic, a person who may not see NVOCC amounts gets these figures without them, and is told so. The database leaves them out; this only says it. */
export function NvoccLeftOut({ className = '' }: { className?: string }) {
  const kin = useCompanyKind() === 'kinetic', sees = useAccess().can('kl.amounts.view')
  return kin && !sees ? <p className={`text-[12px] text-text-2 ${className}`} data-testid="nvocc-left-out">NVOCC invoices are not in these figures. Admins and Accounts see them.</p> : null
}
