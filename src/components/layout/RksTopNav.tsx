import { useUiStore } from '../../store/useUiStore'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, Download, LogOut, Search } from 'lucide-react'
import { KL_NAV_GROUPS, klActivePath, rowActive, type NavItem } from './nav'
import { useFeature } from '../../lib/features'
import { useRksNav, useKlNav, RKS_NAV_GROUPS, byNavRank } from './RksSidebar'
import { RksGlassLogo } from './RksGlassLogo'
import { SeasonHat } from '../ui/Season'
import { GlobalSearch } from './GlobalSearch'
import { RksNotifications } from './RksNotifications'
import { MyTodos } from './MyTodos'
import { RksWarnings } from './RksWarnings'
import { CompanySwitcher } from './CompanySwitcher'
import { FxButton } from './FxButton'
import { ThemeMoonButton } from './ThemeToggle'
import { useAuthStore } from '../../store/useAuthStore'
import { useDismiss } from '../../lib/useDismiss'
import { canPromptInstall, isIos, isStandalone, promptInstall } from '../../lib/push'
import { openReportProblem } from '../ui/reportStore'
import { useExit } from '../ui/motionKit'
import { inMenuLayer, useMenuSpot } from './useMenuSpot'
import { APPROVALS_PATH, useInvoiceApprovalCount } from '../../lib/invoiceApprovals'
import { BL_APPROVALS_PATH, useBlApprovalCount } from '../../lib/blApprovals'
import { useMdView, useSimpleBookings, useSimpleView } from '../../lib/simpleView'
import { mdReportOf } from '../../lib/simplePages'
import { slideTo, useMoreHint } from '../../lib/slideRow'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { useInboxLive } from '../../lib/inboxLive'
import { WEEKLY_PATH, useMayPutRight, useWeeklyReader } from '../../lib/weeklyCheck'

// Kinetic (21 Dec) wears this bar too, with its own menu names
type BarItem = Pick<NavItem, 'path' | 'label' | 'icon'> & { labelFor?: NavItem['labelFor'] }
const label = (i: BarItem) => (typeof document !== 'undefined' && document.documentElement.dataset.tenant === 'kinetic' ? i.labelFor?.kinetic : i.labelFor?.rks) ?? i.label
const isOn = (pathname: string, path: string) => pathname === path || pathname.startsWith(path + '/')


/** 22 Dec: how many invoices wait for this person, on Invoice approvals and on the menu group that holds it (RKS). */
function WaitingChip({ n }: { n: number }) {
  return n > 0 ? <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[11px] font-bold leading-none text-white" aria-label={`${n} to approve`}>{n > 99 ? '99+' : n}</span> : null
}

/** A group of the menu (Finance, Control) as one button with a dropdown; the button names the page you are on when it is in the group. */
export function NavGroup({ title, items }: { title: string; items: BarItem[] }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box, menu)
  useEffect(() => { setOpen(false) }, [pathname])
  const exit = useExit(open, 120)
  const btn = useRef<HTMLButtonElement>(null)
  const { style, layer } = useMenuSpot(exit.show, btn, 224)
  const current = items.find((i) => isOn(pathname, i.path))
  const count = useInvoiceApprovalCount(), bls = useBlApprovalCount() ?? 0
  const waits = (path: string) => (path === APPROVALS_PATH ? count : path === BL_APPROVALS_PATH ? bls : 0), waiting = items.reduce((n, i) => n + waits(i.path), 0)
  return (
    <div ref={box} className="relative shrink-0">
      <button ref={btn} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className={`rks-nav-link ${current ? 'is-active' : ''}`}>
        {/* RKS (Ameya, 21 Dec): the group keeps its own name (Finance, Control); the highlight says you are in it. Fedrex is unchanged. */}
        {current && !['rks', 'kinetic'].includes(document.documentElement.dataset.tenant ?? '') ? label(current) : title}<WaitingChip n={waiting} /><ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {exit.show && inMenuLayer(layer,
        <div ref={menu} role="menu" aria-label={title} style={style} className={`z-50 overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card ${exit.closing ? 'm-x-menu' : ''}`}>
          {items.map((i) => {
            const Icon = i.icon
            return (
              <NavLink key={i.path} to={i.path} role="menuitem" onClick={() => setOpen(false)}
                className={({ isActive }) => `flex items-center gap-2.5 px-3 py-2.5 text-fs-body ${isActive ? 'bg-accent-tint font-semibold text-accent' : 'text-text hover:bg-surface-head'}`}>
                <Icon size={16} strokeWidth={1.7} className="shrink-0" />{label(i)}{(i.path === APPROVALS_PATH || i.path === BL_APPROVALS_PATH) && <span className="ml-auto"><WaitingChip n={waits(i.path)} /></span>}
              </NavLink>
            )
          })}
        </div>,
      )}
    </div>
  )
}

/** Fedrex (20 Dec) uses the same menu; it has no My requests page. */
export function ProfileMenu({ fedrex = false }: { fedrex?: boolean } = {}) {
  const { user } = useRksNav()
  const { signOut, signOutForgetDevice } = useAuthStore()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const simple = useSimpleView() // no My page (tasks, quick booking) and no My requests (staff ask an Admin) for the MD
  const access = useAccess(), kl = useCompanyKind() === 'kinetic' && !fedrex
  // Kinetic (E5): portal requests and mail, from the day a portal login, a request or a mail exists
  const inbox = useInboxLive(useAuthStore((s) => s.activeCompanyId), kl, true)
  const weekly = useWeeklyReader() // the one person the weekly check is made for
  const still = useUiStore((s) => s.reduceMotion), setStill = useUiStore((s) => s.setReduceMotion) // A14: the choice of My settings, one press away
  const putRight = useMayPutRight(weekly) // Kinetic: the other admins see its data faults
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  useEffect(() => { setOpen(false) }, [pathname])
  const exit = useExit(open, 120)
  if (!user) return null
  const initials = (user.name ?? '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const go = (to: string) => { setOpen(false); nav(to) }
  const item = 'flex w-full items-center gap-2 px-3 py-2.5 text-left text-fs-body font-medium text-text hover:bg-surface-head'
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Profile menu" aria-haspopup="menu" aria-expanded={open} className="rks-avatar" title={user.name ?? ''}>{initials}</button>
      {exit.show && (
        <div role="menu" aria-label="Profile menu" className={`absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card ${exit.closing ? 'm-x-menu' : ''}`}>
          <div role="presentation" className="border-b border-border px-3 py-2.5">
            <p className="truncate text-fs-body font-semibold text-text">{user.name}</p>
            <p className="truncate font-mono text-fs-caption text-text-muted">{user.email}</p>
          </div>
          {!isStandalone() && (canPromptInstall() || isIos()) && (
            <button role="menuitem" onClick={() => { if (canPromptInstall()) { setOpen(false); void promptInstall() } }} className={item}>
              <Download size={14} className="shrink-0" />
              <span>Install the app{isIos() && !canPromptInstall() && <span className="block text-fs-caption font-normal text-text-muted">Tap Share, then Add to Home Screen.</span>}</span>
            </button>
          )}
          {!simple && <button role="menuitem" onClick={() => go('/me')} className={item}>My page</button>}
          {weekly && <button role="menuitem" onClick={() => go(WEEKLY_PATH)} className={item} data-testid="menu-weekly-check">Weekly check</button>}
          {putRight && <button role="menuitem" onClick={() => go(WEEKLY_PATH)} className={item} data-testid="menu-put-right">To put right</button>}
          <button role="menuitem" onClick={() => go('/my-settings')} className={item} data-testid="menu-my-settings">My settings</button>
          {!fedrex && <button role="menuitemcheckbox" aria-checked={still} onClick={() => setStill(!still)} className={item} data-testid="menu-less-motion"><span className="flex-1">Less motion</span><span className="text-fs-caption font-normal text-text-muted">{still ? 'On' : 'Off'}</span></button>}
          <button role="menuitem" onClick={() => go('/help')} className={item}>Help</button>
          <button role="menuitem" onClick={() => { setOpen(false); openReportProblem() }} className={item} data-testid="menu-report-problem">Report a problem</button>
          {!fedrex && !simple && <button role="menuitem" onClick={() => go('/my-requests')} className={item}>My requests</button>}
          {inbox && !simple && <button role="menuitem" onClick={() => go('/portal-requests')} className={item}>Portal requests</button>}
          {inbox && !simple && access.can('mail.inbox.view') && <button role="menuitem" onClick={() => go('/inbox')} className={item}>Mail and documents</button>}
          <button role="menuitem" onClick={() => { setOpen(false); void signOut() }} className={`${item} border-t border-border`}><LogOut size={14} /> Log out</button>
          <button role="menuitem" onClick={() => { setOpen(false); void signOutForgetDevice() }} title="Also removes this device from your remembered devices, so the next sign-in here starts fresh"
            className="flex w-full items-center px-3 pb-2.5 pl-[34px] text-left text-fs-caption text-text-muted hover:bg-surface-head hover:text-text">Also forget this device</button>
        </div>
      )}
    </div>
  )
}


/** Kinetic UI v2 (22 Dec): one glass pill that slides to the menu item you are on (kinetic-v2.css draws it). Kinetic only. */
function useNavPill(on: boolean, pathname: string) {
  const nav = useRef<HTMLElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!on) return
    const place = () => {
      const n = nav.current, p = pill.current
      if (!n || !p) return
      const a = n.querySelector<HTMLElement>(':scope > .rks-nav-link.is-active, :scope > div > .rks-nav-link.is-active')
      if (!a) { p.style.opacity = '0'; return }
      // offsets, not screen boxes, so the menu's own fade-in movement never throws the pill off
      let x = 0, y = 0, el: HTMLElement | null = a
      while (el && el !== n) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent as HTMLElement | null }
      p.style.transform = `translateX(${x}px)`
      p.style.width = `${a.offsetWidth}px`
      p.style.height = `${a.offsetHeight}px`
      p.style.top = `${y}px`
      p.style.opacity = '1'
    }
    place()
    const raf = requestAnimationFrame(place) // fonts and the group buttons' labels settle a frame later
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    // the items too: one that comes in later, or grows by its red number, moves the ones after it while the row keeps its size
    const watch = () => { if (ro && nav.current) for (const e of [nav.current, ...nav.current.querySelectorAll('.rks-nav-link')]) ro.observe(e) }
    watch()
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => { watch(); place() })
    if (mo && nav.current) mo.observe(nav.current, { childList: true })
    window.addEventListener('resize', place)
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); mo?.disconnect(); window.removeEventListener('resize', place) }
  }, [on, pathname])
  return { nav, pill }
}

/** RKS top bar (Ameya's glass design, 20 Dec), full width (Siddharth, 20 Dec):
 *  logo and company switcher in the top-left corner, then the main menu (Finance and Control as dropdowns),
 *  then a compact search and, in the top-right corner, light or dark, warnings, bell and profile.
 *  Ameya (21 Dec): no side menu at any width. Under 1280 px the menu takes its own scrolling row under the bar
 *  (a phone also gets the search on a row of its own). */
export function RksTopNav() {
  const { visible, kind, klVisible } = useKlNav()
  const { pathname, search } = useLocation()
  // E5 (switch menu_fit): Kinetic's long menu fits, or shows that there is more
  const fit = useFeature('menu_fit') && kind === 'kinetic'
  // Kinetic (21 Dec): the bar is drawn from Kinetic's own menu (KL_NAV), so NVOCC bookings, Fleet, Free days & M&R, Documents and
  // Enquiries are on it. Home, Sales, NVOCC and Freight forwarding show as links; Finance and Control open as menus, as at RKS.
  // the simple bookings list has its own search box, so a phone does not show two (22 Dec)
  const ownSearch = useSimpleBookings() && pathname === '/freight'
  // F179: on a phone the bar took about 160 px of every page. Away from Home the search box waits behind an icon, and closes again on the next page.
  const foldSearch = (kind === 'rks' || fit) && pathname !== '/home'
  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => setSearchOpen(false), [pathname])
  // the MD's bar has no warnings list and no to-do list: both are staff work (22 Dec)
  const simple = useSimpleView()
  const klOn = kind === 'kinetic' ? klActivePath(pathname) : null
  // the simple view keeps Invoicing (his approvals) on the main row, so its number shows there
  const toApprove = useInvoiceApprovalCount()
  const { nav: navRef, pill } = useNavPill(kind === 'kinetic', pathname)
  // the MD view (F159): on a phone the menu row fades where more is hidden and the open item slides into view. Customer summary, Reports and
  // Finance belong to Company report there, so it stays lit on them.
  const md = useMdView()
  const groups: { key: string; title?: string; items: BarItem[]; inline?: boolean }[] = kind === 'kinetic'
    ? KL_NAV_GROUPS.map((g) => ({ key: g.key, title: g.key === 'ff' ? 'Freight' : g.title, inline: md || !(fit ? ['ff', 'finance', 'control'] : ['finance', 'control']).includes(g.key), items: klVisible.filter((i) => i.group === g.key) })).filter((g) => g.items.length)
    : RKS_NAV_GROUPS.map((g) => ({ ...g, items: visible.filter((i) => (i.group ?? 'control') === g.key).sort(byNavRank) })).filter((g) => g.items.length)
  // the MD's row holds two addresses of the bookings page (Bookings and Rates), and at Kinetic his approvals and agents belong to Invoicing and SOA
  const own = kind === 'kinetic' ? groups.flatMap((g) => g.items).find((i) => (i as { also?: string[] }).also?.some((p) => isOn(pathname, p)))?.path : null
  const mdOn = !md ? null : mdReportOf(pathname) ? '/company' : rowActive(groups.flatMap((g) => g.items.map((i) => i.path)), pathname, search) ?? own ?? ''
  const navN = groups.reduce((n, g) => n + g.items.length, 0) // the items come in once the person's rights are read, so the row is placed again then
  useMoreHint(navRef, `${pathname} ${navN}`, md || fit)
  useEffect(() => { if (md || fit) return slideTo(navRef.current, '.is-active') }, [md, fit, pathname, search, navN, navRef])
  return (
    <header className={`rks-topnav ${fit ? 'menu-fit' : ''}`} data-testid="rks-topnav">
      <div className="flex min-w-0 items-center gap-3 lg:gap-5">
        {kind === 'kinetic'
          ? <NavLink to="/home" aria-label="Kinetic Line, Home" className="relative shrink-0"><SeasonHat left="-5px" /><img src="/brand/kinetic-line-light.png" alt="Kinetic Line" draggable={false} className="kl-topnav-logo h-[20px] w-auto lg:h-[26px]" /></NavLink>
          : <NavLink to="/home" aria-label="RKS Global Logistics, Home" className="relative shrink-0"><SeasonHat left="34%" /><RksGlassLogo className="h-[19px] w-auto lg:h-6" /></NavLink>}
        <div className={`rks-topnav-tools shell-tools-left flex shrink-0 items-center ${foldSearch ? 'max-md:[&_button>span]:hidden max-md:[&_button]:gap-1 max-md:[&_button]:px-2' : ''}`}><CompanySwitcher /></div>
        <span aria-hidden="true" className="shell-tools-sep hidden shrink-0 xl:block" />
      </div>
      <nav ref={navRef} aria-label="Main" className={`rks-mainnav ${md || fit ? 'md-slide' : ''}`} data-testid="rks-mainnav">
        {kind === 'kinetic' && <span ref={pill} aria-hidden="true" className="kl-nav-pill" />}
        {groups.map((g) => (g.inline || !g.title || g.items.length === 1)
          ? g.items.map((i) => <NavLink key={i.path} to={i.path} className={({ isActive }) => `rks-nav-link shrink-0 ${(mdOn !== null ? mdOn === i.path : klOn ? klOn === i.path : isActive) ? 'is-active' : ''}`}>{label(i)}{i.path === APPROVALS_PATH && <WaitingChip n={toApprove} />}</NavLink>)
          : <NavGroup key={g.key} title={g.title ?? ''} items={g.items} />)}
      </nav>
      {/* E5: what does not fit is one press away; a keyboard reaches every item in the row itself, so the arrow is for the mouse and the finger */}
      {(md || fit) && <span aria-hidden="true" className="rks-nav-more relative w-0 shrink-0 max-xl:hidden"><button type="button" tabIndex={-1} title="More of the menu" className="absolute -top-4 right-0 h-8 w-8 items-center justify-center rounded-full text-white/90 hover:bg-white/15" onClick={() => navRef.current?.scrollBy({ left: navRef.current.clientWidth * 0.7, behavior: 'smooth' })}><ChevronRight size={18} /></button></span>}
      {/* one search box: a compact one in the bar from a tablet up, on its own row under the bar on a phone */}
      <div className={`rks-search order-last flex ${ownSearch || (foldSearch && !searchOpen) ? 'max-md:!hidden' : ''} w-full min-w-0 basis-full pb-2 md:order-none md:ml-auto md:w-auto md:max-w-[16rem] md:flex-1 md:basis-auto md:pb-0`}><div className="min-w-0 flex-1"><GlobalSearch /></div>{/* on a phone the icons above have no room for one more */}<span className="rks-topnav-tools ml-1 shrink-0 sm:hidden"><FxButton /></span></div>
      {/* top-right corner (Siddharth, 20 Dec: "put these on the top right") */}
      <div className={`rks-topnav-tools flex shrink-0 items-center sm:gap-2 ${foldSearch ? 'gap-0' : 'gap-1.5'}`}>
        {foldSearch && !ownSearch && <button type="button" aria-label={searchOpen ? 'Hide search' : 'Search'} aria-expanded={searchOpen} onClick={() => setSearchOpen((v) => !v)} className="rounded-btn p-2 md:hidden" data-testid="phone-search"><Search size={18} /></button>}
        <FxButton className="hidden sm:block" />
        <span className="hidden sm:contents"><ThemeMoonButton /></span>
        {!simple && <RksWarnings />}
        {!simple && <MyTodos />}
        <RksNotifications />
        <ProfileMenu />
      </div>
    </header>
  )
}
