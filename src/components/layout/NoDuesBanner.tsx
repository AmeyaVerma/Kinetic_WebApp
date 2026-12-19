import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { NO_DUES_EVENT, fetchNoDuesBanner, type NoDuesBanner as Banner } from '../../lib/noDues'

const todayKey = () => new Date().toISOString().slice(0, 10)

/**
 * Change 3 (19 Dec 2026): from 1 April, Admin and Accounts (the No-dues "do" box) see this until every customer and vendor of the
 * year that just ended has been asked for a no-dues certificate. The database decides who sees it and the count (no_dues_banner).
 * "Later" hides it on this device for the rest of the day; it is back the next day while anyone is still not asked.
 */
export function NoDuesBanner() {
  const uid = useAuthStore((s) => s.session?.user.id ?? '')
  const company = useAuthStore((s) => s.activeCompanyId)
  const { pathname } = useLocation()
  const [b, setB] = useState<Banner | null>(null)
  const store = `no-dues-banner-later:${uid}:${company ?? ''}`
  const [later, setLater] = useState(() => { try { return localStorage.getItem(store) === todayKey() } catch { return false } })

  useEffect(() => {
    if (!uid) return
    let live = true
    const read = () => { void fetchNoDuesBanner().then((r) => { if (live) setB(r) }) }
    // the shell's first moments are kept for the screen itself; this small read waits a little
    const t = setTimeout(read, 3000)
    window.addEventListener(NO_DUES_EVENT, read)
    return () => { live = false; clearTimeout(t); window.removeEventListener(NO_DUES_EVENT, read) }
  }, [uid, company])

  if (!b || later || pathname.startsWith('/finance/no-dues')) return null
  const hide = () => { try { localStorage.setItem(store, todayKey()) } catch { /* private mode */ } setLater(true) }
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-3 border-b border-line bg-was px-4 py-2 text-center text-fs-table font-medium text-wa" data-testid="no-dues-banner">
      <span>{b.label} has ended. {b.notAsked} of {b.parties} customers and vendors have not been asked for a no-dues certificate yet.</span>
      <Link to={`/finance/no-dues?fy=${b.fyCode}&show=not-asked`} className="rounded-btn border border-current px-2 py-0.5 font-semibold hover:bg-surface">Open the list</Link>
      <button type="button" onClick={hide} className="text-[12px] underline-offset-2 hover:underline">Later</button>
    </div>
  )
}
