import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { LogOut, Menu, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { CompanyKind } from '../../lib/company'
import { loginBrand } from '../../lib/loginBrand'
import { PORTAL_SITES, type PortalKind } from '../../lib/portalHost'
import { useTabArrows } from '../../lib/tabArrows'
import { useDialogKeys } from '../ui/useDialogKeys'
import { CHIP_STYLE, type PortalStatus } from '../../lib/portalStatus'

/**
 * Portal pack section 5: the shared frame of every portal page. Left rail 232 px in dark navy with the company's
 * logo, the portal name, the menu with counts, the signed-in person and "Powered by ShippingDesk"; a 60 px top bar;
 * #F3F5F9 page; white cards. On a phone the rail becomes a bottom bar with the first four items and More.
 */
export interface PortalMenuItem {
  to: string
  label: string
  icon: LucideIcon
  count?: number
  /** Shown in the phone bottom bar (pack: Home, Shipments or Bookings, Documents, Invoices). */
  primary?: boolean
}

const NAVY = '#0F1B2D'
const PAGE = '#F3F5F9'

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
  const [moreOpen, setMoreOpen] = useState(false)
  // A13: keyboard. Fedrex keeps its portal as it was.
  const keys = company !== 'fedrex', more = useRef<HTMLDivElement>(null)
  useTabArrows(keys)
  useDialogKeys(more, moreOpen && keys)
  useEffect(() => {
    if (!moreOpen || !keys) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); setMoreOpen(false) } }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [moreOpen, keys])
  // The pack's portals are light only. Drop the staff dark theme while a portal is on screen, without changing the
  // saved preference, and put it back when the portal closes.
  useEffect(() => {
    const root = document.documentElement
    const wasDark = root.classList.contains('dark')
    root.classList.remove('dark')
    return () => { if (wasDark) root.classList.add('dark') }
  }, [])
  const portalName = portal === 'agent' ? 'Agent portal' : 'Customer portal'
  const primary = menu.filter((m) => m.primary).slice(0, 4)
  return (
    <div className="min-h-screen font-sans text-[#0F1B2D]" style={{ background: PAGE }} data-testid={`portal-shell-${company}`}>
      {keys && <a href="#page" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-[6px] focus:bg-white focus:px-4 focus:py-2 focus:text-[14px] focus:font-semibold focus:text-[#0F1B2D] focus:shadow-card">Skip to content</a>}
      {/* Desktop rail */}
      <aside className="fixed inset-y-0 left-0 hidden w-[232px] flex-col text-white md:flex" style={{ background: NAVY }}>
        <RailHead company={company} portalName={portalName} />
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label={portalName}>
          {menu.map((m) => <RailLink key={m.to} item={m} colour={site.colour} />)}
        </nav>
        <div className="border-t border-white/10 px-4 py-3">
          <p className="truncate text-[13px] font-semibold">{userName}</p>
          <p className="truncate text-[11px] text-white/60">{partyName}</p>
          <button type="button" onClick={onSignOut} className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-white/70 hover:text-white">
            <LogOut size={13} aria-hidden /> Sign out
          </button>
          <p className="mt-3 text-[10px] text-white/40">Powered by ShippingDesk</p>
        </div>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-20 flex h-[60px] items-center gap-3 border-b border-[#E2E8F0] bg-white px-4 md:ml-[232px] md:px-6">
        <button type="button" className="md:hidden" onClick={() => setMoreOpen(true)} aria-label="Open menu"><Menu size={20} aria-hidden /></button>
        <p className="min-w-0 flex-1 truncate text-[14px] font-semibold md:hidden">{site.name}</p>
        <p className="hidden min-w-0 flex-1 truncate text-[13px] text-[#64748B] md:block">{partyName}</p>
        <span className="hidden rounded-full px-2.5 py-1 text-[11px] font-semibold sm:inline" style={{ background: site.colourLight, color: site.colourDark }}>{site.host}</span>
        <span className="flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-bold text-white" style={{ background: site.colour }} aria-hidden>
          {initials(userName)}
        </span>
      </header>

      <main id="page" tabIndex={-1} style={{ outline: 'none' }} className="px-4 pb-24 pt-5 md:ml-[232px] md:px-8 md:pb-10">{children}</main>

      {/* Phone bottom bar */}
      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-[#E2E8F0] bg-white md:hidden" aria-label="Main">
        {primary.map((m) => (
          <NavLink key={m.to} to={m.to} end={m.to === '/'} className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px]"
            style={({ isActive }) => ({ color: isActive ? site.colour : '#64748B' })}>
            <m.icon size={18} aria-hidden />{m.label}
          </NavLink>
        ))}
        <button type="button" onClick={() => setMoreOpen(true)} className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] text-[#64748B]">
          <Menu size={18} aria-hidden />More
        </button>
      </nav>

      {moreOpen && (
        <div ref={more} className="fixed inset-0 z-30 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-black/40" onClick={() => setMoreOpen(false)} aria-label="Close menu" />
          <div className="absolute inset-y-0 left-0 flex w-[260px] flex-col text-white" style={{ background: NAVY }}>
            <div className="flex items-start justify-between pr-2">
              <RailHead company={company} portalName={portalName} />
              <button type="button" onClick={() => setMoreOpen(false)} className="mt-5 text-white/70" aria-label="Close menu"><X size={18} aria-hidden /></button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-2" onClick={() => setMoreOpen(false)}>
              {menu.map((m) => <RailLink key={m.to} item={m} colour={site.colour} />)}
            </nav>
            <div className="border-t border-white/10 px-4 py-3">
              <button type="button" onClick={onSignOut} className="inline-flex items-center gap-1.5 text-[12px] text-white/70"><LogOut size={13} aria-hidden /> Sign out</button>
              <p className="mt-3 text-[10px] text-white/40">Powered by ShippingDesk</p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function RailHead({ company, portalName }: { company: CompanyKind; portalName: string }) {
  const site = PORTAL_SITES[company]
  const [logoOk, setLogoOk] = useState(true)
  return (
    <div className="px-4 pb-3 pt-5">
      {logoOk && (
        <div className="mb-2 inline-flex h-10 items-center rounded-[8px] bg-white px-2.5">
          <img src={loginBrand(company).logo} alt={site.name} onError={() => setLogoOk(false)} className="max-h-8 max-w-[160px] object-contain" />
        </div>
      )}
      <p className="text-[14px] font-bold leading-tight">{site.name}</p>
      <p className="text-[11px] text-white/60">{portalName}</p>
    </div>
  )
}

function RailLink({ item, colour }: { item: PortalMenuItem; colour: string }) {
  return (
    <NavLink to={item.to} end={item.to === '/'}
      className="mb-0.5 flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px]"
      style={({ isActive }) => ({ background: isActive ? colour : 'transparent', color: isActive ? '#fff' : 'rgba(255,255,255,0.78)' })}>
      <item.icon size={16} aria-hidden />
      <span className="flex-1">{item.label}</span>
      {!!item.count && <span className="rounded-full bg-white/15 px-1.5 text-[11px] font-semibold">{item.count}</span>}
    </NavLink>
  )
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared pieces (pack section 5): page head, counters, banner, chip, tabs, card, empty state, pager.
// ---------------------------------------------------------------------------------------------------------------------
export function PageHead({ title, note, actions }: { title: string; note?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[22px] font-bold leading-tight">{title}</h1>
        {note && <p className="mt-0.5 text-[13px] text-[#64748B]">{note}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  )
}

export function PCard({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="rounded-[8px] border border-[#E2E8F0] bg-white">
      {title && (
        <div className="flex items-center justify-between border-b border-[#EEF2F6] px-4 py-3">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          {actions}
        </div>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

export function Counter({ label, value, tone }: { label: string; value: ReactNode; tone?: 'warn' | 'bad' }) {
  const colour = tone === 'bad' ? '#B91C1C' : tone === 'warn' ? '#B45309' : '#0F1B2D'
  return (
    <div className="rounded-[8px] border border-[#E2E8F0] bg-white px-4 py-3">
      <p className="text-[12px] text-[#64748B]">{label}</p>
      <p className="mt-1 text-[24px] font-semibold tabular-nums" style={{ color: colour }}>{value}</p>
    </div>
  )
}

export function Banner({ colour, light, children, action }: { colour: string; light: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[8px] px-4 py-3 text-[13px]" style={{ background: light, color: colour }} role="status">
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  )
}

export function StatusChip({ status }: { status: PortalStatus }) {
  const c = CHIP_STYLE[status.tone]
  return (
    <span className="inline-flex flex-col">
      <span className="inline-block w-fit whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: c.fg, background: c.bg }}>{status.label}</span>
      {status.note && <span className="mt-0.5 text-[11px] text-[#64748B]">{status.note}</span>}
    </span>
  )
}

export function TabBar<K extends string>({ tabs, value, onChange, colour }: { tabs: { key: K; label: string; count?: number }[]; value: K; onChange: (k: K) => void; colour: string }) {
  return (
    <div className="mb-3 flex gap-1 overflow-x-auto border-b border-[#E2E8F0]" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === value} onClick={() => onChange(t.key)}
          className="-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium"
          style={{ borderColor: t.key === value ? colour : 'transparent', color: t.key === value ? colour : '#64748B' }}>
          {t.label}{t.count !== undefined && <span className="ml-1.5 text-[11px] text-[#94A3B8]">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-10 text-center text-[13px] text-[#64748B]">{children}</p>
}

export const PAGE_SIZE = 25
export function Pager({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-end gap-2 px-4 py-3 text-[12px] text-[#64748B]">
      <button type="button" disabled={page <= 0} onClick={() => onPage(page - 1)} className="rounded border border-[#E2E8F0] px-2 py-1 disabled:opacity-40">Previous</button>
      <span>Page {page + 1} of {pages}</span>
      <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="rounded border border-[#E2E8F0] px-2 py-1 disabled:opacity-40">Next</button>
    </div>
  )
}

export const P_TH = 'px-4 py-2.5 text-left text-[11px] font-medium uppercase tracking-wide text-[#64748B]'
export const P_TD = 'px-4 py-3 text-[13px]'
export const MONO = 'font-mono text-[12.5px]'
