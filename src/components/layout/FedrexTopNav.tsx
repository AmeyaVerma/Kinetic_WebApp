import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, Menu } from 'lucide-react'
import { GROUPS, type FxItem } from './FedrexSidebar'
import { ProfileMenu } from './RksTopNav'
import { TOOLS_ON_LEFT } from './shellPrefs'
import { CompanySwitcher } from './CompanySwitcher'
import { ThemeMoonButton } from './ThemeToggle'
import { CfsSearch, CfsSelector, CfsBell } from './FedrexTopbar'
import { useUiStore } from '../../store/useUiStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useDismiss } from '../../lib/useDismiss'

const isOn = (pathname: string, path: string) => pathname === path || pathname.startsWith(path + '/')

/** A titled group (Yard, Billing, Control) as one button with a dropdown; the button names the page you are on when it is in the group (same as RKS). */
function FxGroup({ title, items }: { title: string; items: FxItem[] }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  useEffect(() => { setOpen(false) }, [pathname])
  const current = items.find((i) => isOn(pathname, i.path))
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`rks-nav-link ${current ? 'is-active' : ''}`}>
        {current ? current.label : title}<ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-1.5 w-60 overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card">
          {items.map((i) => {
            const Icon = i.icon
            return (
              <NavLink key={i.path} to={i.path} role="menuitem" onClick={() => setOpen(false)}
                className={({ isActive }) => `flex items-center gap-2.5 px-3 py-2.5 text-fs-body ${isActive ? 'bg-accent-tint font-semibold text-accent' : 'text-text hover:bg-surface-head'}`}>
                <Icon size={16} strokeWidth={1.7} className="shrink-0" />{i.label}
              </NavLink>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Fedrex top bar (20 Dec): the RKS glass bar in Fedrex colours. Logo, menu, CFS picker, search, company, light or dark, bell, profile. On a phone the menu folds into the drawer. */
export function FedrexTopNav() {
  const user = useCurrentUser()
  const access = useAccess()
  const { toggleSidebar } = useUiStore()
  const show = (i: FxItem) => (i.admin ? user?.role === 'admin' : i.key ? access.can(i.key) : i.any ? i.any.some((k) => access.can(k)) : true)
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter(show) })).filter((g) => g.items.length)
  // Siddharth, 20 Dec: same as RKS, the tools (CFS, company, light or dark, bell, profile) sit on the left beside the logo
  const tools = (
    <div className={`rks-topnav-tools flex shrink-0 items-center gap-1.5 sm:gap-2 ${TOOLS_ON_LEFT ? 'shell-tools-left' : ''}`}>
      <span className="hidden sm:contents"><CfsSelector /></span>
      <CompanySwitcher />
      <span className="hidden sm:contents"><ThemeMoonButton /></span>
      <CfsBell />
      <ProfileMenu fedrex />
    </div>
  )
  return (
    <header className={`rks-topnav ${TOOLS_ON_LEFT ? 'tools-left' : ''}`} data-testid="fedrex-topnav">
      <div className="flex min-w-0 items-center gap-3 lg:gap-5">
        <button type="button" onClick={toggleSidebar} aria-label="Menu" className="rks-icon-btn inline-flex xl:hidden"><Menu size={20} /></button>
        <NavLink to="/home" aria-label="Fedrex Terminals, Home" className="fx-logo-tile shrink-0"><img src="/brand/fedrex-mark.png" alt="Fedrex Terminals" className="h-[16px] w-auto lg:h-[19px]" /></NavLink>
        {TOOLS_ON_LEFT && <>{tools}<span aria-hidden="true" className="shell-tools-sep hidden shrink-0 xl:block" /></>}
        <nav aria-label="Main" className="hidden items-center gap-1 xl:flex">
          {groups.map((g, gi) => (!g.title || g.items.length === 1)
            ? g.items.map((i) => <NavLink key={i.path} to={i.path} end={i.path === '/home'} className={({ isActive }) => `rks-nav-link ${isActive ? 'is-active' : ''}`}>{i.label}</NavLink>)
            : <FxGroup key={gi} title={g.title} items={g.items} />)}
        </nav>
      </div>
      <div className="rks-search order-last flex w-full basis-full pb-2 md:order-none md:ml-auto md:w-auto md:max-w-[22rem] min-w-0 md:flex-1 md:basis-auto md:pb-0"><CfsSearch /></div>
      {!TOOLS_ON_LEFT && tools}
    </header>
  )
}
