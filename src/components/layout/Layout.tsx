import { useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { NAV_ITEMS } from './nav'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { loadHr, loadMnrJobs } from '../../store/persistedSlices'

export function Layout() {
  const user = useCurrentUser()
  const { pathname } = useLocation()

  // MNR jobs and HR records live in the database; load the ones this role may read.
  // A role the database refuses simply gets nothing back.
  const role = user?.role
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  useEffect(() => {
    if (role && ['admin', 'ops', 'finance', 'mnr', 'documentation', 'management'].includes(role)) void loadMnrJobs()
    if (role && ['admin', 'hr', 'finance'].includes(role)) void loadHr()
  }, [role])

  // Browser tab title: the section the person is in, so several open tabs of
  // the ERP can be told apart. Longest matching nav path wins.
  useEffect(() => {
    const hit = NAV_ITEMS.filter((n) => pathname === n.path || pathname.startsWith(n.path + '/')).sort(
      (a, b) => b.path.length - a.path.length,
    )[0]
    document.title = hit ? `${companyName ? companyName + ': ' : ''}${hit.label}` : companyName || 'Kinetic ERP'
  }, [pathname, companyName])

  return (
    <div className="flex min-h-screen bg-bg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        {user && <Topbar user={user} />}
        <main className="mx-auto w-full max-w-content flex-1 px-4 py-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
