import { LiquidBack } from '../ui/Liquid'
import { useTabArrows } from '../../lib/tabArrows'
import { SaleDuePrompt } from '../finance/SaleDuePrompt'
import { YearLedgerPrompt } from '../yearEnd/YearLedgers'
import { DoCheckPrompt } from '../ff/DoCheckPrompt'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAccess, moduleOpenByTicks } from '../../lib/access'
import { PageLoading } from '../ui/Loading'
import { AccessFailed } from '../ui/LockPage'
import { TopProgress } from '../ui/TopProgress'
import { StartScreen } from '../ui/StartScreen'
import { CompanyIntro } from '../ui/CompanyIntro'
import { MomentHost } from '../ui/Moments'
import { PlannedDownPage, UnreachableOverlay } from '../ui/DownPages'
import { useMaintenance } from '../../lib/maintenance'
import { AskTextHost } from '../ui/AskTextHost'
import { UndoBar } from '../ui/UndoBar'
import { SceneHost } from '../rks-booking/SceneHost'
import { Navigate, Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { noteLocation } from '../../lib/arrival'
import { keepOnStep, nameStep, pageKey, seedEntry, trackEntry } from '../../lib/backState'
import { useBackScroll } from '../../lib/backScroll'
import { NAV_ITEMS, KL_NAV, klActivePath, simpleInvoicingPath } from './nav'
import { useMdView, useSimpleView } from '../../lib/simpleView'
import { MdReportsRow } from './MdReportsRow'
import { PageExport } from './PageExport'
import { isFxView } from '../list/SaveView'
import { simpleRedirect } from '../../lib/simplePages'
import { RksSidebar } from './RksSidebar'
import { RksTopbar } from './RksTopbar'
import { RksTopNav } from './RksTopNav'
import { HeroSlotContext } from '../ui/heroSlot'
import { FedrexTopNav } from './FedrexTopNav'
import { useUiStore } from '../../store/useUiStore'
import { applySavedTheme, resyncSavedTheme } from '../../lib/themePref'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { staffLabel } from '../../lib/rbac'
import { loadHr, loadMnrJobs } from '../../store/persistedSlices'
import { loadPackageTypes } from '../../lib/packageTypes'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { useCompanyKind, rksLook as rksLookOf } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { OPEN_COMPANY_KEY } from '../../lib/loadingBrand'
import { StaffTermsScreen } from '../auth/StaffTermsScreen'
import { useStaffTerms } from '../../lib/staffTerms'
import { KycBanner } from './KycBanner'
import { BlAutoSync } from './BlAutoSync'
import { NoDuesBanner } from './NoDuesBanner'
import { ReportProblemHost, ReportProblemButton } from '../ui/ReportProblem'
import { BackToTop, TopBanners, useStickyHeadShadow } from './MotionExtras'
import { installPageWarming } from '../../lib/warmPages'
import { fullWidthShell } from './shellPrefs'
import { RksHeroArt } from '../rks/RksHeroArt'
import { SeasonSky } from '../ui/Season'
import { FedrexHeroArt } from './FedrexHeroArt'
import { KineticHeroArt, KineticPageFlow } from '../kinetic/KineticHeroArt'

const INVOICING_TAB: Record<string, string> = { ageing: 'Receipts and ageing', payables: 'Payables', fx: 'Exchange rates', zoho: 'Zoho sync', deleted: 'Deleted' }

/** A14: pages that stand in no menu of their own still name their browser tab (RKS and Kinetic). */
const OTHER_TITLES: Record<string, string> = {
  '/work': 'My work', '/me': 'My page', '/my-settings': 'My settings', '/my-requests': 'My requests', '/help': 'Help', '/weekly-check': 'Weekly check', '/morning': 'Morning summary', '/delivery-orders': 'Delivery orders', '/customer-summary': 'Customer summary',
}

export function Layout() {
  useEffect(() => installPageWarming(), []) // the menu's pages are fetched ahead, so a tap opens them at once
  const user = useCurrentUser()
  const { pathname, state, search, key } = useLocation()
  noteLocation(pathname)
  const navType = useNavigationType()
  // Siddharth (21 Dec): Back or Forward opens a page exactly as it was left (view, tab, filters, sort, page and scroll).
  // This replaces Ameya's 19 Dec rule that dropped the filters on Back. Each history step keeps its own view (lib/backState.ts).
  const backScope = trackEntry(key, navType, pathname)
  // My Views (kr/003): a saved view brings its filters with it; they are laid down before the page renders
  const viewKept = (state as { myView?: { kept: Record<string, unknown> } } | null)?.myView?.kept
  const pageAs = pageKey(backScope, pathname, !!viewKept && seedEntry(viewKept, backScope))
  useBackScroll(backScope, navType)
  const stepWas = useRef(backScope)
  useEffect(() => { keepOnStep(backScope, stepWas.current); stepWas.current = backScope }, [backScope])
  // full check bug 20: a page the person may not open sends them here with its address, so say why instead of a silent jump
  const bounced = (state as { noAccess?: string } | null)?.noAccess

  // MNR jobs and HR records live in the database; load the ones this role may read.
  // A role the database refuses simply gets nothing back.
  const role = user?.role
  const access = useAccess()
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const kind = useCompanyKind()
  const rksLook = rksLookOf(kind)
  // The RKS look (spec A13) is scoped by this attribute, so Kinetic screens keep their own look.
  // Set before the browser paints (useLayoutEffect), so the shell never shows one frame in the wrong colours or width.
  useLayoutEffect(() => {
    document.documentElement.dataset.company = 'rks' // K4: both companies wear the RKS look; `kind` still decides content
    // Final decisions (Shell): RKS's own colours (blue #0A3FB4, red #EC3501, navy rail) apply to RKS alone
    // Fedrex (Siddharth 20 Dec): the same glass layout as RKS, in the Fedrex logo colours (styles/fedrex-glass.css)
    if (kind === 'rks' || kind === 'fedrex' || kind === 'kinetic') document.documentElement.dataset.tenant = kind // Kinetic joined 21 Dec (kinetic-glass.css)
    else delete document.documentElement.dataset.tenant
    // Siddharth, 20 Dec: RKS and Fedrex fill the whole screen (styles/full-width.css); Kinetic keeps its centred page
    // the phone's status bar takes the company's header colour (Android, older iPhones; newer ones read styles/screen-edges.css)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', kind === 'kinetic' ? '#0B5A58' : kind === 'fedrex' ? '#7A241D' : '#0A2A78')
    if (fullWidthShell(kind)) document.documentElement.dataset.shell = 'full'
    else delete document.documentElement.dataset.shell
    return () => { delete document.documentElement.dataset.company; delete document.documentElement.dataset.tenant; delete document.documentElement.dataset.shell }
  }, [kind])
  const companyId = useAuthStore((s) => s.activeCompanyId)
  useEffect(() => { if (user && kind !== 'fedrex') void loadPackageTypes(true) }, [user?.id, companyId]) // names for printing "120 BUNDLES"
  useEffect(() => {
    if (kind === 'rks' || kind === 'fedrex') return // RKS and Fedrex have no MNR or HR module, so nothing of theirs is loaded there
    if (!role || !access.loaded) return
    if (moduleOpenByTicks('mnr', role, access)) void loadMnrJobs()
    if (moduleOpenByTicks('hr', role, access)) void loadHr()
  }, [role, kind, access.loaded])

  // Browser tab title: the section the person is in, so several open tabs of
  // the ERP can be told apart. Longest matching nav path wins.
  useEffect(() => {
    const hit = NAV_ITEMS.filter((n) => pathname === n.path || pathname.startsWith(n.path + '/')).sort(
      (a, b) => b.path.length - a.path.length,
    )[0]
    // #102: Invoicing's tabs name themselves in the browser tab (Invoicing · Payables), so each sub-page has its own title
    const tab = rksLook && pathname === '/accounts' ? INVOICING_TAB[new URLSearchParams(search).get('tab') ?? ''] : ''
    // Kinetic names its pages by its own rail (merged pages and their old addresses included)
    const klHit = kind === 'kinetic' ? KL_NAV.find((n) => n.path === klActivePath(pathname, search)) : undefined
    const label = kind === 'kinetic' ? klHit?.alone ?? klHit?.label : hit ? hit.labelFor?.[kind] ?? hit.label : undefined
    const name = label ?? (kind !== 'fedrex' ? Object.entries(OTHER_TITLES).find(([p]) => pathname === p || pathname.startsWith(p + '/'))?.[1] : undefined)
    document.title = name ? `${companyName ? companyName + ': ' : ''}${name}${tab ? ` · ${tab}` : ''}` : companyName || 'ShippingDesk'
    nameStep(/^\/(freight|nvocc)\/./.test(pathname) ? 'Booking' : /^\/customers\/./.test(pathname) ? 'Customer' : tab || name || '') // what a Back button calls this page
    if (companyName) { try { localStorage.setItem('sd.companyName', companyName); sessionStorage.setItem(OPEN_COMPANY_KEY, companyName) } catch { /* private mode */ } }
  }, [pathname, search, companyName, kind, rksLook])
  // Signed-out pages (login, reset) carry the product name, never the last company used on this browser
  useEffect(() => () => { document.title = 'ShippingDesk' }, [])

  // The saved theme of this person (profiles.theme_pref) wins over this device's last choice once they are signed in,
  // unless they already picked one on the chooser this visit (45: that choice carries into the app)
  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    applySavedTheme(userId, (m) => { if (m !== useUiStore.getState().themeMode) useUiStore.getState().setThemeMode(m, false) })
    // 20 Dec (Ameya): the choice made anywhere is this account's choice everywhere, so a tab shown again picks up a switch made elsewhere
    const onShow = () => {
      if (document.visibilityState !== 'visible') return
      resyncSavedTheme(userId, useUiStore.getState().themeMode, (m) => useUiStore.getState().setThemeMode(m, false))
    }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [userId])

  // RKS glass design (Ameya, 20 Dec): the page title row and Home's figures sit in the gradient hero under the top bar.
  // The bar is see-through over the hero and takes its own glass once the page scrolls.
  const glass = kind === 'rks' || kind === 'fedrex' || kind === 'kinetic' // Siddharth 21 Dec: Kinetic gets the RKS glass shell too
  const [heroEl, setHeroEl] = useState<HTMLElement | null>(null)
  const [stuck, setStuck] = useState(false)
  // the hero runs up under the bar, by the bar's own height (one row on a computer, two on a phone with the search row)
  const [barEl, setBarEl] = useState<HTMLDivElement | null>(null)
  const [barH, setBarH] = useState(56)
  useEffect(() => {
    if (!barEl || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setBarH(Math.round(barEl.getBoundingClientRect().height) || 56))
    ro.observe(barEl)
    return () => ro.disconnect()
  }, [barEl])
  // the bar's height for pop-ups that open under it on a phone (glass.css, fedrex-glass.css): logo row, menu row and search row
  useLayoutEffect(() => {
    if (!glass) return
    document.documentElement.style.setProperty('--rks-bar-h', `${barH}px`)
    return () => { document.documentElement.style.removeProperty('--rks-bar-h') }
  }, [glass, barH])
  useEffect(() => {
    if (!glass) return
    const on = () => setStuck(window.scrollY > 8)
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [glass])

  useTabArrows()

  // Motion 65 (RKS): sticky table headers get a soft shadow once their box is scrolled
  useStickyHeadShadow()

  // simple view (22 Dec, lib/simplePages.ts): an old link to a staff page opens the nearest page the person keeps
  const simple = useSimpleView()
  const md = useMdView()
  const scenesF = useFeature('booking_top'), scenesN = useFeature('nv_booking_top'), scenesOn = scenesF || scenesN // the short booking scenes: RKS, and Kinetic with its booking tops
  const elsewhere = simple ? simpleRedirect(pathname, simpleInvoicingPath(), md) : null
  const previewAs = useAuthStore((s) => s.previewAs)
  const setPreviewAs = useAuthStore((s) => s.setPreviewAs)
  const maint = useMaintenance(true)
  const [terms, termsDone] = useStaffTerms(userId && kind ? `${userId} ${kind}` : null, kind === 'rks' || kind === 'kinetic' || kind === 'fedrex') // kr/028, fr/008
  const isAdmin = String(user?.role) === 'admin'
  // RKS maintenance mode: everyone except Admins sees the planned-upgrade page; Admins keep working with a banner
  if (maint.on && !isAdmin) return <PlannedDownPage message={maint.message} endsAt={maint.endsAt} />
  if (terms) return <StaffTermsScreen ask={terms} onDone={termsDone} />
  return (
    <div className={`flex min-h-screen bg-bg font-sans text-text ${glass ? 'rks-app' : ''}`}>
      {(kind === 'kinetic' || kind === 'rks') && <a href="#page" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-btn focus:bg-surface focus:px-4 focus:py-2 focus:text-[14px] focus:font-semibold focus:text-text focus:shadow-card">Skip to content</a>}
      {kind === 'kinetic' && <KineticPageFlow />}
      <UnreachableOverlay />
      <TopProgress />
      {/* Motion 72, 73 (RKS): sign-out warning and connection banner; 64: Back to top */}
      {(rksLook || kind === 'fedrex') && <TopBanners />}
      {(rksLook || kind === 'fedrex') && <BackToTop />}
      <StartScreen />
      <CompanyIntro />
      <MomentHost />
      <SaleDuePrompt />
      <DoCheckPrompt />
      {(rksLook || kind === 'fedrex') && !previewAs && !simple && <YearLedgerPrompt />}
      {/* Ameya (21 Dec): RKS and Fedrex have no side menu at any width; the menu is in the top bar. Kinetic keeps its side menu. */}
      {!glass && <RksSidebar />}
      <div className="flex min-w-0 flex-1 flex-col">
        {user && glass && <div className="edge-top" aria-hidden="true" />}
        {user && glass && <div ref={setBarEl} className={`rks-topnav-wrap print:hidden ${stuck ? 'is-stuck' : ''}`}>{kind === 'fedrex' ? <FedrexTopNav /> : <RksTopNav />}</div>}
        {glass && user && <section className="rks-hero" aria-label="Page title" style={{ marginTop: -barH, paddingTop: barH }}>{kind === 'rks' && <RksHeroArt />}{kind === 'fedrex' && <FedrexHeroArt />}{kind === 'kinetic' && <KineticHeroArt />}<SeasonSky lightsAt={barH - 4} /><div className="we-hero"><LiquidBack /><div ref={setHeroEl} className="rks-hero-slot" /></div></section>}
        {user && !glass && <RksTopbar user={user} />}
        {maint.on && isAdmin && <div className="bg-chip-customs-bg px-4 py-2 text-center text-fs-table font-semibold text-chip-customs-fg">Maintenance mode is on. Everyone except Admins sees the upgrade page.</div>}
        {rksLook && !previewAs && <KycBanner />}
        {!previewAs && <BlAutoSync />}
        {rksLook && !previewAs && !simple && <NoDuesBanner />}
        {previewAs && (
          <div className="flex flex-wrap items-center justify-center gap-3 bg-chip-customs-bg px-4 py-2 text-fs-table font-semibold text-chip-customs-fg" data-testid="preview-banner">
            Previewing as {previewAs.name} ({staffLabel(previewAs.role, rksLook)}). View only. This shows the menus and sections they get, exactly as ticked. Nothing can be saved while you preview.
            <button className="rounded-btn border border-current px-2 py-0.5 hover:bg-surface" onClick={() => setPreviewAs(null)}>Exit preview</button>
          </div>
        )}
        <HeroSlotContext.Provider value={glass ? heroEl : null}>
        {/* RKS and Fedrex: no width cap, side padding from full-width.css (Siddharth, 20 Dec). Kinetic: the old centred 1480 px page */}
        <main id="page" tabIndex={-1} style={{ outline: 'none' }} className={fullWidthShell(kind)
          ? `app-main w-full min-w-0 flex-1 ${glass ? 'pb-6 pt-5 lg:pt-6' : 'py-6 lg:py-page'}`
          : `mx-auto w-full max-w-[1480px] flex-1 px-4 lg:p-page ${glass ? 'pb-6 pt-5 lg:pt-6' : 'py-6'}`}>
          <ErrorBoundary where={`Screen: ${pathname}`} resetKey={pathname}>
            {bounced && bounced !== pathname && (
              <div role="status" className="mb-4 rounded-card border border-border bg-surface-head px-3 py-2 text-fs-body text-text-muted" data-testid="no-access-note">
                You don't have access to {bounced}, so you're on your home page instead. Ask an Admin for the tick if you need it.
              </div>
            )}
            {md && <MdReportsRow />}
            {(rksLook || (kind === 'fedrex' && isFxView(pathname))) && <PageExport />}
            <div key={pageAs} className="page-in">
              <Suspense fallback={<PageLoading />}>{access.failed && kind !== 'fedrex' ? <AccessFailed /> : elsewhere ? <Navigate to={elsewhere} replace /> : <Outlet />}</Suspense>
            </div>
            <UndoBar />
            <AskTextHost />
            {scenesOn && <SceneHost />}
            {/* sweep 38: room under the last row so the floating "Report a problem" button never covers it */}
            {/* RKS (Ameya, 21 Dec): the floating button covered cards; Report a problem stays in the profile menu */}
            {(rksLook || kind === 'fedrex') && <>{kind === 'fedrex' && <><div aria-hidden="true" className="h-14 print:hidden" /><ReportProblemButton /></>}</>}
          </ErrorBoundary>
          {/* F195: outside the boundary, so a page that failed can still be reported */}
          {(rksLook || kind === 'fedrex') && <ReportProblemHost />}
        </main>
        </HeroSlotContext.Provider>
      </div>
    </div>
  )
}
