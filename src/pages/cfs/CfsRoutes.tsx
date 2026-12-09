import { lazy, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { useCurrentUser } from '../../store/useAuthStore'
import { NoAccess } from '../../components/cfs/ui'

const SettingsPage = lazy(() => import('./CfsSettingsPage').then((m) => ({ default: m.CfsSettingsPage })))
const MastersPage = lazy(() => import('./CfsMastersPage').then((m) => ({ default: m.CfsMastersPage })))
const UsersPage = lazy(() => import('./CfsUsersPage').then((m) => ({ default: m.CfsUsersPage })))

/** One gate for every Fedrex screen: the person must hold at least one of the ticks (Admin holds all). The database refuses the data regardless. */
function Need({ any, admin, children }: { any?: string[]; admin?: boolean; children: ReactNode }) {
  const a = useAccess()
  const user = useCurrentUser()
  if (!a.loaded) return null
  if (admin) return user?.role === 'admin' ? <>{children}</> : <NoAccess what="this page" />
  return !any || any.some((k) => a.can(k)) ? <>{children}</> : <NoAccess what="this page" />
}

export function CfsRoutes() {
  return (
    <Routes>
      <Route path="settings" element={<Need any={['cfs.settings.view', 'cfs.zoho.view', 'cfs.readiness.view']}><SettingsPage /></Need>} />
      <Route path="masters" element={<Need any={['cfs.masters.view', 'cfs.tariffs.view']}><MastersPage /></Need>} />
      <Route path="users" element={<Need admin><UsersPage /></Need>} />
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  )
}
