import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Home, PlusCircle, Receipt, FileText, Boxes, ArrowLeftRight, ClipboardList, FilePen, Landmark } from 'lucide-react'
import { useAuthStore, type AppUser } from '../../../store/useAuthStore'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import type { PortalMe } from './klPortal'
import { CustomerPortal } from './CustomerPortal'
import { AgentPortal } from './AgentPortal'
import { PortalShell, type PortalMenuItem } from '../../../components/portalShell/PortalShell'
import { applyPortalTab } from '../../../lib/portalHost'

/**
 * Portal phase 4: a Kinetic customer gets the pack's frame (rail, top bar, phone bottom bar) in Kinetic colours. Each
 * menu item is an address, so the browser's back button and a shared link work. The screens inside are today's.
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

/** Portal phase 7: the agent portal in the same frame, one address per page. Statements wait on open decision Q2. */
const AGENT_PAGES: typeof CUSTOMER_PAGES = [
  { tab: 'boxes', path: '/', label: 'Boxes at my port', page: 'Boxes at my port', icon: Boxes, primary: true },
  { tab: 'moves', path: '/gate-moves', label: 'Gate moves', page: 'Gate moves', icon: ArrowLeftRight, primary: true },
  { tab: 'booking', path: '/bookings', label: 'Booking requests', page: 'Booking requests', icon: ClipboardList, primary: true },
  { tab: 'hbl', path: '/bl-requests', label: 'HBL changes', page: 'HBL changes', icon: FilePen },
  { tab: 'statements', path: '/statements', label: 'Statements', page: 'Statements', icon: Landmark, primary: true },
]

function KlAgentFrame({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const current = AGENT_PAGES.find((p) => p.path === pathname) ?? AGENT_PAGES[0]
  useEffect(() => { applyPortalTab('kinetic', 'agent', current.page) }, [current.page])
  const menu: PortalMenuItem[] = AGENT_PAGES.map((p) => ({ to: p.path, label: p.label, icon: p.icon, primary: p.primary }))
  return (
    <PortalShell company="kinetic" portal="agent" partyName={me.agentName ?? (me.ports.length ? `Ports: ${me.ports.join(', ')}` : '')} userName={user.name || user.email} menu={menu} onSignOut={() => void signOut()}>
      <PortalTermsGate />
      <AgentPortal me={me} tab={current.tab} onTab={(k) => navigate(AGENT_PAGES.find((p) => p.tab === k)?.path ?? '/')} />
    </PortalShell>
  )
}

/** The Kinetic Line portal (P01 to P04): the customer or the agent frame by who signed in. */
export function KlPortal({ user, me }: { user: AppUser; me: PortalMe }) {
  if (me.kind === 'customer') return <KlCustomerFrame user={user} me={me} />
  return <KlAgentFrame user={user} me={me} />
}
