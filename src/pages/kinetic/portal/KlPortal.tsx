import { useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Home, FileText, Boxes, ArrowLeftRight, ClipboardList, FilePen, Landmark, MessageSquare, Bell, UserCog } from 'lucide-react'
import { useAuthStore, type AppUser } from '../../../store/useAuthStore'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import { rows, type AgentBooking, type PortalMe } from './klPortal'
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
 * Portal phase 7: a Kinetic agent gets the portal frame in Kinetic colours. Each menu item is an address, so the back
 * button and a shared link work. Agents live under /agent (pack KA01 to KA12). A page shows only when the login's role can use it (pack section 4, SQL 1204);
 * the database checks the role again on every write.
 */
interface KlPage { tab: string; path: string; label: string; page: string; icon: PortalMenuItem['icon']; place?: PortalMenuItem['place']; needs?: PortalArea; /** Shows invoices, statements or amounts. */ money?: boolean }

/** Statements wait on open decision Q2; the page is kept as built. */
const AGENT_PAGES: KlPage[] = [
  { tab: 'home', path: '/agent', label: 'Home', page: 'Home', icon: Home },
  { tab: 'boxes', path: '/agent/boxes', label: 'Boxes at my port', page: 'Boxes at my port', icon: Boxes, needs: 'gate' },
  { tab: 'moves', path: '/agent/gate-moves', label: 'Gate moves', page: 'Gate moves', icon: ArrowLeftRight, needs: 'gate' },
  { tab: 'booking', path: '/agent/bookings/new', label: 'Booking requests', page: 'Booking requests', icon: ClipboardList, needs: 'operations' },
  { tab: 'hbl', path: '/agent/bl-requests', label: 'BL requests', page: 'BL requests', icon: FilePen, needs: 'operations' },
  { tab: 'documents', path: '/agent/documents', label: 'Documents', page: 'Documents', icon: FileText },
  { tab: 'statements', path: '/agent/statements', label: 'Statements', page: 'Statements', icon: Landmark, needs: 'accounts', money: true },
  { tab: 'messages', path: '/agent/messages', label: 'Messages', page: 'Messages', icon: MessageSquare },
  { tab: 'notifications', path: '/agent/notifications', label: 'Notifications', page: 'Notifications', icon: Bell, place: 'bell' },
  { tab: 'profile', path: '/agent/profile', label: 'Profile and users', page: 'Profile and users', icon: UserCog, place: 'profile' },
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

function useRefs(): RequestRef[] {
  const [refs, setRefs] = useState<RequestRef[]>([])
  useEffect(() => {
    void rows<AgentBooking>('kl_agent_my_bookings').then((r) => setRefs(r.rows.map((b) => ({ ref: b.booking_ref, note: `${b.pol ?? ''} to ${b.pod ?? ''}` }))))
  }, [])
  return refs
}

/** The Kinetic agent portal (P03, P04). Kinetic customers use the shared customer portal, pages/rks/portal/RksPortal. */
export function KlPortal({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { role, tenantId } = usePortalBasics()
  const moneyRoles = useFeature('portal_money_roles'), known = useFeaturesRead()
  const pages = useMemo(() => pagesFor(AGENT_PAGES, role ?? 'Admin', moneyRoles), [role, moneyRoles])
  const current = pages.find((p) => p.path === pathname) ?? pages[0]
  const refs = useRefs()
  useEffect(() => { applyPortalTab('kinetic', 'agent', current.page) }, [current.page])
  // Agents live under /agent (pack KA01); an old address or /agent/login after signing in lands on Home.
  if (!pages.some((p) => p.path === pathname)) return <Navigate to={current.path} replace />
  if (!known || role === null) return <Loading /> // which pages this login has depends on both, so nobody sees "To pay 0" flash by
  const menu: PortalMenuItem[] = pages.map((p) => ({ to: p.path, label: p.label, icon: p.icon, place: p.place }))
  return (
    <PortalShell company="kinetic" portal="agent" partyName={me.agentName ?? (me.ports.length ? `Ports: ${me.ports.join(', ')}` : '')} userName={user.name || user.email} menu={menu} onSignOut={() => void signOut()}>
      <PortalTermsGate company="kinetic" />
      {current.tab === 'messages' ? <RequestsPage company="kinetic" title="Messages" tenantId={tenantId} refs={refs} canWrite={roleCan(role, 'requests')} />
        : current.tab === 'notifications' ? <NotificationsPage note="Updates about bookings and boxes at your port." />
        : current.tab === 'profile' ? <ProfilePage company="kinetic" tenantId={tenantId} />
        : current.tab === 'documents' ? <AgentDocuments userId={user.id} canUpload={roleCan(role, 'operations')} />
        : <AgentPortal me={me} tab={current.tab} onTab={(k) => navigate(pages.find((p) => p.tab === k)?.path ?? '/agent')} />}
    </PortalShell>
  )
}
