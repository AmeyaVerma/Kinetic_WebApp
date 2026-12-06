import { Suspense, useEffect } from 'react'
import { PageLoading } from '../ui/Loading'
import { TopProgress } from '../ui/TopProgress'
import { StartScreen } from '../ui/StartScreen'
import { CompanyIntro } from '../ui/CompanyIntro'
import { PlannedDownPage, UnreachableOverlay } from '../ui/DownPages'
import { useMaintenance } from '../../lib/maintenance'
import { AskTextHost } from '../ui/AskTextHost'
import { UndoBar } from '../ui/UndoBar'
import { Toaster } from '../ui/Toast'
import { Outlet, useLocation } from 'react-router-dom'
import { NAV_ITEMS } from './nav'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { RksSidebar } from './RksSidebar'
import { RksTopbar } from './RksTopbar'
import { useUiStore } from '../../store/useUiStore'
import { loadThemePref } from '../../lib/themePref'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { loadHr, loadMnrJobs } from '../../store/persistedSlices'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { useCompanyKind } from '../../lib/company'

export function Layout() {
  const user = useCurrentUser()
  const { pathname } = useLocation()

  // MNR jobs and HR records live in the database; load the ones this role may read.
  // A role the database refuses simply gets nothing back.
  const role = user?.role
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const kind = useCompanyKind()
  // The RKS look (spec A13) is scoped by this attribute, so Kinetic screens keep their own look
  useEffect(() => {
    document.documentElement.dataset.company = kind
    return () => { delete document.documentElement.dataset.company }
  }, [kind])
  useEffect(() => {
    if (kind === 'rks') return // RKS has no MNR or HR module, so nothing of theirs is loaded there
    if (role && ['admin', 'ops', 'finance', 'mnr', 'documentation', 'management'].includes(role)) void loadMnrJobs()
    if (role && ['admin', 'hr', 'finance'].includes(role)) void loadHr()
  }, [role, kind])

  // Browser tab title: the section the person is in, so several open tabs of
  // the ERP can be told apart. Longest matching nav path wins.
  useEffect(() => {
    const hit = NAV_ITEMS.filter((n) => pathname === n.path || pathname.startsWith(n.path + '/')).sort(
      (a, b) => b.path.length - a.path.length,
    )[0]
    document.title = hit ? `${companyName ? companyName + ': ' : ''}${hit.labelFor?.[kind] ?? hit.label}` : companyName || 'ShippingDesk'
  }, [pathname, companyName, kind])

  // The saved theme of this person (profiles.theme_pref) wins over this device's last choice once they are signed in
  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    let live = true
    void loadThemePref(userId).then((m) => { if (live && m && m !== useUiStore.getState().themeMode) useUiStore.getState().setThemeMode(m, false) })
    return () => { live = false }
  }, [userId])

  const maint = useMaintenance(kind === 'rks')
  const isAdmin = String(user?.role) === 'admin'
  // RKS maintenance mode: everyone except Admins sees the planned-upgrade page; Admins keep working with a banner
  if (kind === 'rks' && maint.on && !isAdmin) return <PlannedDownPage message={maint.message} endsAt={maint.endsAt} />
  return (
    <div className="flex min-h-screen bg-bg">
      {kind === 'rks' && <UnreachableOverlay />}
      <TopProgress />
      <Toaster />
      <StartScreen />
      <CompanyIntro />
      {kind === 'rks' ? <RksSidebar /> : <Sidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        {user && (kind === 'rks' ? <RksTopbar user={user} /> : <Topbar user={user} />)}
        {kind === 'rks' && maint.on && isAdmin && <div className="bg-was px-4 py-2 text-center text-xs font-semibold text-wa">Maintenance mode is on. Everyone except Admins sees the upgrade page.</div>}
        <main className={`mx-auto w-full max-w-content flex-1 px-4 py-6 lg:px-8 lg:py-8`}>
          <ErrorBoundary where={`Screen: ${pathname}`} resetKey={pathname}>
            <div key={kind === 'rks' ? pathname : undefined} className={kind === 'rks' ? 'page-in' : undefined}>
              <Suspense fallback={<PageLoading />}><Outlet /></Suspense>
            </div>
            <UndoBar />
            <AskTextHost />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
