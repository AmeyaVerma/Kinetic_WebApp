import { useAccess, moduleOpenByTicks, useRoleOnlyView } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { effectiveAccess, type ModuleKey } from '../../lib/rbac'

/** Is the person an Admin right now? A preview of a staff member ("Preview as") counts as that staff member, as in the side rail. */
export function useAdminNow(): boolean {
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const previewAs = useAuthStore((s) => s.previewAs)
  return (viewAsRole ?? user?.role) === 'admin' && !previewAs
}

/**
 * Whether a module opens for the person, by the same rule Guard uses for a page of that module (ticks, or the role when an Admin
 * previews a role). Used to decide which tabs a merged page shows; each tab's content is still wrapped in Guard.
 */
export function useModuleOpen(): (module: ModuleKey) => boolean {
  const user = useCurrentUser()
  const access = useAccess()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const roleOnly = useRoleOnlyView()
  const role = viewAsRole ?? user?.role
  const overrides = viewAsRole ? undefined : user?.overrides
  return (module) => {
    if (!user || !role) return false
    if (role === 'admin') return true
    if (roleOnly) return effectiveAccess(role, overrides, module) !== 'none'
    if (module === 'approvals') return access.can('appr.page.view')
    if (module === 'master') return access.any((k) => k.startsWith('master.') && k.endsWith('.view'))
    if (module === 'reports') return ['rep.bookings.view', 'rep.gp.view', 'rep.receivables.view', 'rep.shipments.view', 'rep.overdue.view', 'rep.exceptions.view'].some((k) => access.can(k))
    if (module === 'soa') return access.can('soa.page.view')
    if (module === 'accounts') return access.can('acc.invoices.view')
    return moduleOpenByTicks(module, role, access)
  }
}
