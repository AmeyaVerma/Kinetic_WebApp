import { useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Home, PlusCircle, Receipt, FileText, Boxes, ArrowLeftRight, ClipboardList, FilePen, Landmark, MessageSquare, Bell, Building2, UserCog } from 'lucide-react'
import { useAuthStore, type AppUser } from '../../../store/useAuthStore'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import { rows, type AgentBooking, type CustBooking, type PortalMe } from './klPortal'
import { CustomerPortal } from './CustomerPortal'
import { AgentPortal } from './AgentPortal'
import { AgentDocuments } from './AgentDocuments'
import { PortalShell, type PortalMenuItem } from '../../../components/portalShell/PortalShell'
import { RequestsPage, NotificationsPage, type RequestRef } from '../../../components/portalShell/PortalRequests'
import { ProfilePage } from '../../../components/portalShell/PortalProfile'
import { loadPortalRole, loadPortalTenant } from '../../../components/portalShell/portalApi'
import { applyPortalTab } from '../../../lib/portalHost'
import { roleCan, type PortalArea } from '../../../lib/portalRoles'
import { useFeature, useFeaturesRead } from '../../../lib/features'
import { Loading } from '../../../components/ui/Loading'

/**
 * Portal phase 4 and 7: a Kinetic customer or agent gets the pack's frame (rail, top bar, phone bottom bar) in Kinetic
 * colours. Each menu item is an address, so the back button and a shared link work. Agents live under /agent (pack
 * KA01 to KA12), customers at the root. A page shows only when the login's role can use it (pack section 4, SQL 1204);
 * the database checks the role again on every write.
 */
interface KlPage { tab: string; path: string; label: string; page: string; icon: PortalMenuItem['icon']; primary?: boolean; needs?: PortalArea; /** Shows invoices, statements or amounts. */ money?: boolean }

const CUSTOMER_PAGES: KlPage[] = [
  { tab: 'bookings', path: '/', label: 'My bookings', page: 'My bookings', icon: Home, primary: true },
  { tab: 'request', path: '/request', label: 'Request a booking', page: 'Request a booking', icon: PlusCircle, needs: 'operations' },
  { tab: 'invoices', path: '/invoices', label: 'Invoices', page: 'Invoices', icon: Receipt, primary: true, money: true },
  { tab: 'documents', path: '/documents', label: 'Documents', page: 'Documents', icon: FileText, primary: true },
  { tab: 'boxes', path: '/boxes', label: 'Boxes with me', page: 'Boxes with me', icon: Boxes, primary: true },
  { tab: 'requests', path: '/requests', label: 'Requests', page: 'Requests', icon: MessageSquare },
  { tab: 'notifications', path: '/notifications', label: 'Notifications', page: 'Notifications', icon: Bell },
  { tab: 'profile', path: '/profile', label: 'Company profile', page: 'Company profile', icon: Building2 },
]

/** Statements wait on open decision Q2; the page is kept as built. */
const AGENT_PAGES: KlPage[] = [
  { tab: 'home', path: '/agent', label: 'Home', page: 'Home', icon: Home, primary: true },
  { tab: 'boxes', path: '/agent/boxes', label: 'Boxes at my port', page: 'Boxes at my port', icon: Boxes, primary: true, needs: 'gate' },
  { tab: 'moves', path: '/agent/gate-moves', label: 'Gate moves', page: 'Gate moves', icon: ArrowLeftRight, needs: 'gate' },
  { tab: 'booking', path: '/agent/bookings/new', label: 'Booking requests', page: 'Booking requests', icon: ClipboardList, needs: 'operations' },
  { tab: 'hbl', path: '/agent/bl-requests', label: 'BL requests', page: 'BL requests', icon: FilePen, needs: 'operations' },
  { tab: 'documents', path: '/agent/documents', label: 'Documents', page: 'Documents', icon: FileText },
  { tab: 'statements', path: '/agent/statements', label: 'Statements', page: 'Statements', icon: Landmark, needs: 'accounts', money: true },
  { tab: 'messages', path: '/agent/messages', label: 'Messages', page: 'Messages', icon: MessageSquare, primary: true },
  { tab: 'notifications', path: '/agent/notifications', label: 'Notifications', page: 'Notifications', icon: Bell },
  { tab: 'profile', path: '/agent/profile', label: 'Profile and users', page: 'Profile and users', icon: UserCog },
]

/** Pages the role may open. Viewer sees every page without money but cannot send. Money pages are for Admin and Accounts (switch portal_money_roles, SQL 3624). */
function pagesFor(list: KlPage[], role: string, moneyRoles: boolean): KlPage[] {
  return list.filter((p) => (moneyRoles && p.money ? roleCan(role, 'accounts') : role === 'Viewer' || !p.needs || roleCan(role, p.needs)))
}

function usePortalBasics() {
  const [role, setRole] = useState<string | null>(null)
  const [tenantId, setTenantId] = useState<string | null>(null)
  useEffect(() => {
    let off = false
    void Promise.all([loadPortalRole(), loadPortalTenant()]).then(([r, t]) => { if (!off) { setRole(r); setTenantId(t) } })
    return () => { off = true }
  }, [])
  return { role, tenantId }
}

function useRefs(fn: 'kl_customer_my_bookings' | 'kl_agent_my_bookings'): RequestRef[] {
  const [refs, setRefs] = useState<RequestRef[]>([])
  useEffect(() => {
    void rows<CustBooking | AgentBooking>(fn).then((r) => setRefs(r.rows.map((b) => ({ ref: b.booking_ref, note: `${b.pol ?? ''} to ${b.pod ?? ''}` }))))
  }, [fn])
  return refs
}

function KlCustomerFrame({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { pathname, key } = useLocation()
  const navigate = useNavigate()
  const { role, tenantId } = usePortalBasics()
  const moneyRoles = useFeature('portal_money_roles'), known = useFeaturesRead()
  const pages = useMemo(() => pagesFor(CUSTOMER_PAGES, role ?? 'Admin', moneyRoles), [role, moneyRoles])
  const current = pages.find((p) => p.path === pathname) ?? pages[0]
  const refs = useRefs('kl_customer_my_bookings')
  useEffect(() => { applyPortalTab('kinetic', 'customer', current.page) }, [current.page])
  if (pathname.startsWith('/agent')) return <Navigate to="/" replace />
  if (!known || role === null) return <Loading /> // which pages this login has depends on both, so nobody sees "To pay 0" flash by
  const menu: PortalMenuItem[] = pages.map((p) => ({ to: p.path, label: p.label, icon: p.icon, primary: p.primary }))
  return (
    <PortalShell company="kinetic" portal="customer" partyName={me.partyName ?? ''} userName={user.name || user.email} menu={menu} onSignOut={() => void signOut()}>
      <PortalTermsGate company="kinetic" />
      {current.tab === 'requests' ? <RequestsPage company="kinetic" tenantId={tenantId} refs={refs} canWrite={roleCan(role, 'requests')} />
        : current.tab === 'notifications' ? <NotificationsPage company="kinetic" note="Updates about your own bookings." />
        : current.tab === 'profile' ? <ProfilePage company="kinetic" tenantId={tenantId} savedParties />
        : <CustomerPortal me={me} userId={user.id} tab={current.tab} money={!moneyRoles || roleCan(role, 'accounts')} navKey={key} onTab={(k) => navigate(pages.find((p) => p.tab === k)?.path ?? '/')} />}
    </PortalShell>
  )
}

function KlAgentFrame({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { role, tenantId } = usePortalBasics()
  const moneyRoles = useFeature('portal_money_roles'), known = useFeaturesRead()
  const pages = useMemo(() => pagesFor(AGENT_PAGES, role ?? 'Admin', moneyRoles), [role, moneyRoles])
  const current = pages.find((p) => p.path === pathname) ?? pages[0]
  const refs = useRefs('kl_agent_my_bookings')
  useEffect(() => { applyPortalTab('kinetic', 'agent', current.page) }, [current.page])
  // Agents live under /agent (pack KA01); an old address or /agent/login after signing in lands on Home.
  if (!pages.some((p) => p.path === pathname)) return <Navigate to={current.path} replace />
  if (!known || role === null) return <Loading /> // which pages this login has depends on both, so nobody sees "To pay 0" flash by
  const menu: PortalMenuItem[] = pages.map((p) => ({ to: p.path, label: p.label, icon: p.icon, primary: p.primary }))
  return (
    <PortalShell company="kinetic" portal="agent" partyName={me.agentName ?? (me.ports.length ? `Ports: ${me.ports.join(', ')}` : '')} userName={user.name || user.email} menu={menu} onSignOut={() => void signOut()}>
      <PortalTermsGate company="kinetic" />
      {current.tab === 'messages' ? <RequestsPage company="kinetic" title="Messages" tenantId={tenantId} refs={refs} canWrite={roleCan(role, 'requests')} />
        : current.tab === 'notifications' ? <NotificationsPage company="kinetic" note="Updates about bookings and boxes at your port." />
        : current.tab === 'profile' ? <ProfilePage company="kinetic" tenantId={tenantId} />
        : current.tab === 'documents' ? <AgentDocuments userId={user.id} canUpload={roleCan(role, 'operations')} />
        : <AgentPortal me={me} tab={current.tab} onTab={(k) => navigate(pages.find((p) => p.tab === k)?.path ?? '/agent')} />}
    </PortalShell>
  )
}

/** The Kinetic Line portal (P01 to P04): the customer or the agent frame by who signed in. */
export function KlPortal({ user, me }: { user: AppUser; me: PortalMe }) {
  if (me.kind === 'customer') return <KlCustomerFrame user={user} me={me} />
  return <KlAgentFrame user={user} me={me} />
}
