import { SeasonHat } from '../ui/Season'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronDown } from 'lucide-react'
import { GROUPS, type FxItem } from './FedrexSidebar'
import { ProfileMenu } from './RksTopNav'
import { inMenuLayer, useMenuSpot } from './useMenuSpot'
import { CompanySwitcher } from './CompanySwitcher'
import { ThemeMoonButton } from './ThemeToggle'
import { CfsSearch, CfsSelector, CfsBell } from './FedrexTopbar'
import { MyTodos } from './MyTodos'
import { MyViews } from './MyViews'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useDismiss } from '../../lib/useDismiss'

const isOn = (pathname: string, path: string) => pathname === path || pathname.startsWith(path + '/')

/** A titled group (Ops, Billing, Control) as one button with a dropdown. It keeps the group's name and is highlighted while you are on one of its pages
 *  (UI review fix 9, Ameya 21 Dec: the label no longer changes to the page name, so "Ops" or "Billing" never disappears). */
function FxGroup({ title, items }: { title: string; items: FxItem[] }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box, menu)
  useEffect(() => { setOpen(false) }, [pathname])
  const btn = useRef<HTMLButtonElement>(null)
  const { style, layer } = useMenuSpot(open, btn, 240)
  const current = items.find((i) => isOn(pathname, i.path))
  return (
    <div ref={box} className="relative shrink-0">
      <button ref={btn} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`rks-nav-link ${current ? 'is-active' : ''}`}>
        {title}<ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && inMenuLayer(layer,
        <div ref={menu} role="menu" aria-label={title} style={style} className="z-50 overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card">
          {items.map((i) => {
            const Icon = i.icon
            return (
              <NavLink key={i.path} to={i.path} role="menuitem" onClick={() => setOpen(false)}
                className={({ isActive }) => `flex items-center gap-2.5 px-3 py-2.5 text-fs-body ${isActive ? 'bg-accent-tint font-semibold text-accent' : 'text-text hover:bg-surface-head'}`}>
                <Icon size={16} strokeWidth={1.7} className="shrink-0" />{i.label}
              </NavLink>
            )
          })}
        </div>,
      )}
    </div>
  )
}

/** Fedrex UI v2 (21 Dec): one glass pill that slides to the menu item you are on (fedrex-v2.css draws it). */
function useNavPill(pathname: string) {
  const nav = useRef<HTMLElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const place = () => {
      const n = nav.current, p = pill.current
      if (!n || !p) return
      const a = n.querySelector<HTMLElement>(':scope > .rks-nav-link.is-active, :scope > div > .rks-nav-link.is-active')
      if (!a) { p.style.opacity = '0'; return }
      const nb = n.getBoundingClientRect(), ab = a.getBoundingClientRect()
      p.style.transform = `translateX(${ab.left - nb.left + n.scrollLeft}px)`
      p.style.width = `${ab.width}px`
      p.style.height = `${ab.height}px`
      p.style.top = `${ab.top - nb.top + n.scrollTop}px`
      p.style.opacity = '1'
    }
    place()
    const raf = requestAnimationFrame(place) // fonts and the group buttons' labels settle a frame later
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    if (ro && nav.current) ro.observe(nav.current)
    window.addEventListener('resize', place)
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener('resize', place) }
  }, [pathname])
  return { nav, pill }
}

/** Fedrex top bar (20 Dec): the RKS glass bar in Fedrex colours. Logo, menu, CFS picker, search, company, light or dark, bell, profile.
 *  Ameya (21 Dec): no side menu at any width; under 1280 px the menu takes its own scrolling row under the bar, as on RKS. */
export function FedrexTopNav() {
  const user = useCurrentUser()
  const access = useAccess()
  const show = (i: FxItem) => (i.admin ? user?.role === 'admin' : i.key ? access.can(i.key) : i.any ? i.any.some((k) => access.can(k)) : true)
  const { pathname } = useLocation()
  const { nav: navRef, pill } = useNavPill(pathname)
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter(show) })).filter((g) => g.items.length)
  // Siddharth, 20 Dec: same as RKS, company and CFS in the top-left beside the logo; light or dark, bell and profile in the top-right corner
  return (
    <header className="rks-topnav" data-testid="fedrex-topnav">
      <div className="flex min-w-0 items-center gap-3 lg:gap-5">
        <NavLink to="/home" aria-label="Fedrex Terminals, Home" className="fx-logo-tile relative shrink-0"><SeasonHat left="-5px" /><img src="/brand/fedrex-mark-white.png" alt="Fedrex Terminals" className="hidden h-[16px] w-auto dark:block lg:h-[19px]" /><img src="/brand/fedrex-clear.png" alt="Fedrex Terminals" className="h-[16px] w-auto dark:hidden lg:h-[19px]" /></NavLink>
        <div className="rks-topnav-tools shell-tools-left flex shrink-0 items-center gap-1.5 sm:gap-2"><CompanySwitcher /><span className="hidden sm:contents"><CfsSelector /></span></div>
        <span aria-hidden="true" className="shell-tools-sep hidden shrink-0 xl:block" />
      </div>
      <nav ref={navRef} aria-label="Main" className="rks-mainnav" data-testid="fedrex-mainnav">
        <span ref={pill} aria-hidden="true" className="fx-nav-pill" />
        {groups.map((g, gi) => (!g.title || g.items.length === 1)
          ? g.items.map((i) => <NavLink key={i.path} to={i.path} end={i.path === '/home'} className={({ isActive }) => `rks-nav-link shrink-0 ${isActive ? 'is-active' : ''}`}>{i.label}</NavLink>)
          : <FxGroup key={gi} title={g.title} items={g.items} />)}
      </nav>
      <div className="rks-search order-last flex w-full min-w-0 basis-full pb-2 md:order-none md:ml-auto md:w-auto md:max-w-[16rem] md:flex-1 md:basis-auto md:pb-0"><CfsSearch /></div>
      <div className="rks-topnav-tools flex shrink-0 items-center gap-1.5 sm:gap-2">
        <span className="hidden sm:contents"><ThemeMoonButton /></span>
        <MyViews />
        <MyTodos />
        <CfsBell />
        <ProfileMenu fedrex />
      </div>
    </header>
  )
}
