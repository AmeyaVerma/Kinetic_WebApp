import { useAccess } from './access'
import { useCompanyKind } from './company'
import { canSetContainerDates } from './rbac'
import { useCurrentUser } from '../store/useAuthStore'

/**
 * What this person may do with a booking's containers. The database decides the same way (SQL 3342).
 * RKS (Siddharth, 24 Dec): dates, last day and damage, and number, seal, weight and type: Chitra, Dhananjay and the admins, by their ticks. Repair cost:
 * Dhananjay and the admins. Only an admin removes a container. Kinetic is as it was: any staff login for the dates, its own roles for the rest.
 */
export interface ContainerRights { dates: boolean; edit: boolean; repairs: boolean; remove: boolean }
const EDIT_ROLES = ['admin', 'staff', 'ops', 'sales', 'documentation']
export function useContainerRights(): ContainerRights {
  const user = useCurrentUser(), access = useAccess(), rks = useCompanyKind() === 'rks'
  const role = String(user?.role ?? ''), staff = canSetContainerDates(user?.role)
  if (!rks) return { dates: staff, edit: EDIT_ROLES.includes(role), repairs: staff, remove: EDIT_ROLES.includes(role) }
  return { dates: staff && access.can('rb.lifecycle.container_dates.use'), edit: staff && access.can('rb.container.use'), repairs: staff && access.can('rb.container.repairs.use'), remove: role === 'admin' }
}
