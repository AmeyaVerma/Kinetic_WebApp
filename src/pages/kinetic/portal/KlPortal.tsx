import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Ship, LogOut, Home, PlusCircle, Receipt, FileText, Boxes } from 'lucide-react'
import { useAuthStore, type AppUser } from '../../../store/useAuthStore'
import { useUiStore } from '../../../store/useUiStore'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import type { PortalMe } from './klPortal'
import { CustomerPortal } from './CustomerPortal'
import { AgentPortal } from './AgentPortal'
import { PortalShell, type PortalMenuItem } from '../../../components/portalShell/PortalShell'
import { applyPortalTab } from '../../../lib/portalHost'

/**
 * Portal phase 4: a Kinetic customer gets the pack's frame (rail, top bar, phone bottom bar) in Kinetic colours. Each
 * menu item is an address, so the browser's back button and a shared link work. The agent portal keeps today's
 * header until phase 7.
 */
const CUSTOMER_PAGES: { tab: string; path: string; label: string; page: string; icon: PortalMenuItem['icon']; primary?: boolean }[] = [
  { tab: 'bookings', path: '/', label: 'My bookings', page: 'My bookings', icon: Home, primary: true },
  { tab: 'request', path: '/request', label: 'Request a booking', page: 'Request a booking', icon: PlusCircle },
  { tab: 'invoices', path: '/invoices', label: 'Invoices', page: 'Invoices', icon: Receipt, primary: true },
  { tab: 'documents', path: '/documents', label: 'Documents', page: 'Documents', icon: FileText, primary: true },
  { tab: 'boxes', path: '/boxes', label: 'Boxes with me', page: 'Boxes with me', icon: Boxes, primary: true },
]

function KlCustomerFrame({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { pathname, key } = useLocation()
  const navigate = useNavigate()
  const current = CUSTOMER_PAGES.find((p) => p.path === pathname) ?? CUSTOMER_PAGES[0]
  useEffect(() => { applyPortalTab('kinetic', 'customer', current.page) }, [current.page])
  const menu: PortalMenuItem[] = CUSTOMER_PAGES.map((p) => ({ to: p.path, label: p.label, icon: p.icon, primary: p.primary }))
  return (
    <PortalShell company="kinetic" portal="customer" partyName={me.partyName ?? ''} userName={user.name || user.email} menu={menu} onSignOut={() => void signOut()}>
      <PortalTermsGate />
      <CustomerPortal me={me} userId={user.id} tab={current.tab} navKey={key}
        onTab={(k) => navigate(CUSTOMER_PAGES.find((p) => p.tab === k)?.path ?? '/')} />
    </PortalShell>
  )
}

/** The Kinetic Line portal (P01 to P04): the customer frame above, or the agent portal under one header. */
export function KlPortal({ user, me }: { user: AppUser; me: PortalMe }) {
  if (me.kind === 'customer') return <KlCustomerFrame user={user} me={me} />
  return <KlAgentFrame user={user} me={me} />
}

function KlAgentFrame({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { theme, setTheme } = useUiStore()
  const sub = me.kind === 'agent' ? 'Agent portal' : 'Customer portal'
  return (
    <div className="min-h-screen bg-bg" data-testid="kl-portal">
      <PortalTermsGate />
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface px-4 lg:px-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-btn bg-accent-tint text-accent"><Ship size={17} strokeWidth={2.2} /></div>
          <div className="leading-tight">
            <p className="text-fs-body font-bold tracking-wide text-text">Kinetic Line</p>
            <p className="text-fs-caption text-text-muted">{sub}</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <div className="flex rounded-btn border border-border bg-surface p-0.5">
            {(['light', 'dark'] as const).map((t) => (
              <button key={t} onClick={() => setTheme(t)} aria-pressed={theme === t}
                className={`rounded-btn px-2.5 py-1 text-fs-caption font-medium capitalize ${theme === t ? 'bg-accent text-white' : 'text-text-2 hover:bg-surface-head'}`}>{t}</button>
            ))}
          </div>
          <div className="hidden text-right leading-tight sm:block">
            <p className="text-fs-body font-semibold text-text">{user.name}</p>
            <p className="text-fs-caption text-text-muted">{(me.kind === 'agent' ? me.agentName : me.partyName) ?? user.email}</p>
          </div>
          <button onClick={signOut} className="flex items-center gap-1.5 rounded-btn border border-border bg-surface px-3 py-1.5 text-fs-caption font-medium text-text-2 hover:bg-surface-head">
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-content px-4 py-6 lg:px-8">
        {me.kind === 'agent' ? <AgentPortal me={me} /> : <CustomerPortal me={me} userId={user.id} />}
      </main>
    </div>
  )
}
