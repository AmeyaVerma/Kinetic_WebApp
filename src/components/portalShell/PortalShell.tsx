import { LiquidBack } from '../ui/Liquid'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Bell, LogOut } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { CompanyKind } from '../../lib/company'
import { PORTAL_SITES, type PortalKind } from '../../lib/portalHost'
import type { PortalChipTone, PortalStatus } from '../../lib/portalStatus'
import { useCurrentUser } from '../../store/useAuthStore'
import { useUiStore } from '../../store/useUiStore'
import { applySavedTheme } from '../../lib/themePref'
import { slideTo, useMoreHint } from '../../lib/slideRow'
import { useTabArrows } from '../../lib/tabArrows'
import { useDismiss } from '../../lib/useDismiss'
import { fullWidthShell } from '../layout/shellPrefs'
import { ThemeMoonButton } from '../layout/ThemeToggle'
import { RksGlassLogo } from '../layout/RksGlassLogo'
import { useNavPill } from '../layout/useNavPill'
import { RksHeroArt } from '../rks/RksHeroArt'
import { KineticHeroArt, KineticPageFlow } from '../kinetic/KineticHeroArt'
import { HeroSlotContext } from '../ui/heroSlot'
import { PageHeader } from '../ui/PageHeader'
import { Card, CardHeader } from '../ui/Card'
import { Chip, type ChipVariant } from '../ui/Chip'
import { useExit } from '../ui/motionKit'
import { countUnreadNotices, NOTICES_READ } from './portalApi'
import '../ops/ops.css'

/**
 * The frame of every portal page, in the ERP's current look (Siddharth, 26 Dec: "make it in the new ui we follow for rks and kinetic").
 * The same parts as the staff Layout: the company's gradient banner with the page title in it, the menu in the top bar (a sliding row under
 * the bar below 1280 px), frosted cards, light and dark. The look comes from styles/ through html[data-tenant], as for staff; nothing here
 * sets a colour of its own. Staff-only tools (search, company switcher, warnings, to-dos) are left out on purpose.
 */
export interface PortalMenuItem {
  to: string
  label: string
  icon: LucideIcon
  count?: number
  /** Notifications sit behind the bell and the company profile in the round menu at the top right, as in the ERP. */
  place?: 'bell' | 'profile'
}

export function PortalShell({ company, portal, partyName, userName, menu, onSignOut, children }: {
  company: CompanyKind
  portal: PortalKind
  partyName: string
  userName: string
  menu: PortalMenuItem[]
  onSignOut: () => void
  children: ReactNode
}) {
  const site = PORTAL_SITES[company]
  const { pathname } = useLocation()
  const userId = useCurrentUser()?.id
  useTabArrows()
  const portalName = portal === 'agent' ? 'Agent portal' : 'Customer portal'

  // The company's look, set before the browser paints (same attributes as the staff Layout)
  useLayoutEffect(() => {
    const d = document.documentElement.dataset
    d.company = 'rks'
    d.tenant = company
    if (fullWidthShell(company)) d.shell = 'full'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', company === 'kinetic' ? '#0B5A58' : company === 'fedrex' ? '#7A241D' : '#0A2A78')
    return () => { delete d.company; delete d.tenant; delete d.shell }
  }, [company])
  // light or dark: the person's saved choice, as for staff
  useEffect(() => {
    if (userId) applySavedTheme(userId, (m) => { if (m !== useUiStore.getState().themeMode) useUiStore.getState().setThemeMode(m, false) })
  }, [userId])

  // the banner runs up under the bar by the bar's own height
  const [heroEl, setHeroEl] = useState<HTMLElement | null>(null)
  const [barEl, setBarEl] = useState<HTMLDivElement | null>(null)
  const [barH, setBarH] = useState(56)
  useEffect(() => {
    if (!barEl || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setBarH(Math.round(barEl.getBoundingClientRect().height) || 56))
    ro.observe(barEl)
    return () => ro.disconnect()
  }, [barEl])

  const items = menu.filter((m) => !m.place)
  const bell = menu.find((m) => m.place === 'bell')
  const profile = menu.find((m) => m.place === 'profile')
  const { nav, pill } = useNavPill(company === 'kinetic', pathname)
  useMoreHint(nav, `${pathname} ${items.length}`)
  useEffect(() => slideTo(nav.current, '.is-active'), [pathname, items.length, nav])

  return (
    <div className="rks-app flex min-h-screen bg-bg font-sans text-text" data-testid={`portal-shell-${company}`}>
      <a href="#page" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-[6px] focus:bg-white focus:px-4 focus:py-2 focus:text-[14px] focus:font-semibold focus:text-[#0F1B2D] focus:shadow-card">Skip to content</a>
      {company === 'kinetic' && <KineticPageFlow />}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="edge-top" aria-hidden="true" />
        <div ref={setBarEl} className="rks-topnav-wrap print:hidden">
          <header className="rks-topnav">
            <div className="flex min-w-0 items-center gap-3">
              <NavLink to={items[0]?.to ?? '/'} aria-label={`${site.name}, ${items[0]?.label ?? 'Home'}`} className="shrink-0">
                {company === 'rks' ? <RksGlassLogo className="h-[22px] w-auto lg:h-6" />
                  : company === 'kinetic' ? <><img src="/brand/kinetic-line-light.webp" width={800} height={105} alt={site.name} draggable={false} className="kl-topnav-logo hidden h-[20px] dark:block w-auto lg:h-[26px]" /><img src="/brand/kinetic-line.webp" width={800} height={105} alt={site.name} draggable={false} className="kl-topnav-logo h-[20px] w-auto dark:hidden lg:h-[26px]" /></>
                  : <span className="text-[14px] font-bold">{site.name}</span>}
              </NavLink>
              <span className={`whitespace-nowrap border-l border-white/25 pl-3 text-[13px] font-medium text-white/80 ${company === 'kinetic' ? 'max-sm:hidden' : ''}`}>{portalName}</span>
            </div>
            <nav ref={nav} aria-label={portalName} className="rks-mainnav md-slide" data-testid="portal-nav">
              {company === 'kinetic' && <span ref={pill} aria-hidden="true" className="kl-nav-pill" />}
              {items.map((m) => (
                <NavLink key={m.to} to={m.to} end={m.to === '/' || m.to === '/agent'} className={({ isActive }) => `rks-nav-link shrink-0 ${isActive ? 'is-active' : ''}`}>
                  {m.label}{!!m.count && <span className="ml-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-white/20 px-1 text-[11px] font-semibold leading-none text-white">{m.count > 99 ? '99+' : m.count}</span>}
                </NavLink>
              ))}
            </nav>
            <div className="rks-topnav-tools ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
              <span className="contents"><ThemeMoonButton /></span>
              {bell && <BellLink to={bell.to} label={bell.label} />}
              <PersonMenu userName={userName} partyName={partyName} profile={profile} onSignOut={onSignOut} />
            </div>
          </header>
        </div>
        <section className="rks-hero" aria-label="Page title" style={{ marginTop: -barH, paddingTop: barH }}>
          {company === 'rks' && <RksHeroArt />}{company === 'kinetic' && <KineticHeroArt />}
          <div className="we-hero"><LiquidBack /><div ref={setHeroEl} className="rks-hero-slot" /></div>
        </section>
        <HeroSlotContext.Provider value={heroEl}>
          <main id="page" tabIndex={-1} style={{ outline: 'none' }} className={fullWidthShell(company) ? 'app-main w-full min-w-0 flex-1 pb-6 pt-5 lg:pt-6' : 'mx-auto w-full max-w-[1480px] flex-1 px-4 pb-6 pt-5 lg:p-page lg:pt-6'}>
            <div className="page-in">{children}</div>
            <p className="mt-8 text-center text-fs-caption text-text-muted print:hidden">Powered by ShippingDesk</p>
          </main>
        </HeroSlotContext.Provider>
      </div>
    </div>
  )
}

/** The bell opens the Notifications page and shows how many are unread. */
function BellLink({ to, label }: { to: string; label: string }) {
  const { pathname } = useLocation()
  const [n, setN] = useState(0)
  useEffect(() => {
    let off = false
    const count = () => void countUnreadNotices().then((x) => { if (!off) setN(x) })
    count()
    window.addEventListener(NOTICES_READ, count)
    return () => { off = true; window.removeEventListener(NOTICES_READ, count) }
  }, [pathname])
  return (
    <NavLink to={to} aria-label={n ? `${label}, ${n} unread` : label} title={label} className="rks-icon-btn relative inline-flex">
      <Bell size={18} aria-hidden />
      {n > 0 && <span className="absolute right-0.5 top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white">{n > 99 ? '99+' : n}</span>}
    </NavLink>
  )
}

/** The round button at the top right: who is signed in, the company profile and Log out. */
function PersonMenu({ userName, partyName, profile, onSignOut }: { userName: string; partyName: string; profile?: PortalMenuItem; onSignOut: () => void }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  useEffect(() => { setOpen(false) }, [pathname])
  const exit = useExit(open, 120)
  const item = 'flex w-full items-center gap-2 px-3 py-2.5 text-left text-fs-body font-medium text-text hover:bg-surface-head'
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Profile menu" aria-haspopup="menu" aria-expanded={open} className="rks-avatar" title={userName}>{initials(userName)}</button>
      {exit.show && (
        <div role="menu" aria-label="Profile menu" className={`absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-card border border-border bg-surface py-1 shadow-card ${exit.closing ? 'm-x-menu' : ''}`}>
          <div role="presentation" className="border-b border-border px-3 py-2.5">
            <p className="truncate text-fs-body font-semibold text-text">{userName}</p>
            <p className="truncate text-fs-caption text-text-muted">{partyName}</p>
          </div>
          {profile && <Link role="menuitem" to={profile.to} className={item}>{profile.label}</Link>}
          <button role="menuitem" type="button" onClick={onSignOut} className={`${item} border-t border-border`}><LogOut size={14} aria-hidden /> Log out</button>
        </div>
      )}
    </div>
  )
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared pieces, drawn from the ERP's own kit (components/ui, ops.css) so the portals follow it: page head, banner, chip, tabs, card, empty
// state, pager, buttons and fields.
// ---------------------------------------------------------------------------------------------------------------------
export const BTN = 'ops-btn'
export const BTN_MAIN = 'ops-btn ops-btn-primary'
export const LINK = 'ops-link text-[13px] font-semibold'
export const FIELD = 'ops-input w-full'
/** A file picker whose button looks like the other buttons. */
export const FILE = 'mt-1 block w-full text-[13px] text-text-muted file:mr-3 file:h-[30px] file:cursor-pointer file:rounded-btn file:border file:border-solid file:border-border file:bg-surface file:px-3 file:text-[13px] file:font-medium file:text-text'
export const LABEL = 'block text-[13px] font-medium text-text-2'

/** The page title, in the banner. */
export function PageHead({ title, note, actions, back }: { title: string; note?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return <PageHeader title={title} actions={actions}
    subtitle={note || back ? <>{back && <><Link to={back.to}>{back.label}</Link>{note ? ' · ' : ''}</>}{note}</> : undefined} />
}

export function PCard({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <Card className="overflow-hidden">
      {title && <CardHeader title={title} action={actions} />}
      <div className={pad ? `px-5 pb-5 ${title ? '' : 'pt-5'}` : ''}>{children}</div>
    </Card>
  )
}

export type BannerTone = 'info' | 'warn' | 'bad' | 'ok'
const DOT: Record<BannerTone, string> = { info: 'bg-accent', warn: 'bg-warning', bad: 'bg-danger', ok: 'bg-success' }
export function Banner({ tone = 'info', children, action }: { tone?: BannerTone; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-3 px-5 py-3" role={tone === 'bad' ? 'alert' : 'status'}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`} aria-hidden="true" />
      <div className={`min-w-0 flex-1 text-[14px] font-medium ${tone === 'bad' ? 'text-danger' : 'text-text'}`}>{children}</div>
      {action}
    </Card>
  )
}

const CHIP_OF: Record<PortalChipTone, ChipVariant> = { purple: 'arrived', grey: 'booked', amber: 'customs', blue: 'transit', green: 'delivered', red: 'hold' }
export function StatusChip({ status }: { status: PortalStatus }) {
  return (
    <span className="inline-flex flex-col items-start">
      <Chip variant={CHIP_OF[status.tone]}>{status.label}</Chip>
      {status.note && <span className="mt-0.5 text-fs-caption text-text-muted">{status.note}</span>}
    </span>
  )
}

export function TabBar<K extends string>({ tabs, value, onChange }: { tabs: { key: K; label: string; count?: number }[]; value: K; onChange: (k: K) => void }) {
  return (
    <div className="ops-tabs mb-4 max-md:!flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none]" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === value} onClick={() => onChange(t.key)} className="ops-tab max-md:shrink-0">
          {t.label}{t.count !== undefined && <span className="n">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="m-empty px-5 py-10 text-center text-[13px] text-text-muted">{children}</p>
}

export const PAGE_SIZE = 25
export function Pager({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-end gap-2 border-t border-row-line px-5 py-3 text-[13px] text-text-muted">
      <button type="button" disabled={page <= 0} onClick={() => onPage(page - 1)} className="ops-btn ops-btn-sm">Previous</button>
      <span>Page {page + 1} of {pages}</span>
      <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="ops-btn ops-btn-sm">Next</button>
    </div>
  )
}

export const P_TH = 'h-10 px-5 text-left text-fs-caption font-semibold text-text-muted'
export const P_TD = 'px-5 py-3 text-[13px] text-text'
/** Lines between the rows of a list or table in a card. */
export const ROWS = 'divide-y divide-row-line'
export const MONO = 'font-mono'
