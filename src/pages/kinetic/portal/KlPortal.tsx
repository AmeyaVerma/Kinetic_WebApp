import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import { ArrowLeftRight, Bell, Boxes, ClipboardList, FileText, Home, Landmark, MessageSquare, Ship, UserCog } from 'lucide-react'
import { useAuthStore, type AppUser } from '../../../store/useAuthStore'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import { Loading } from '../../../components/ui/Loading'
import { Banner, BTN, BTN_MAIN, Empty, PageHead, PCard, PortalShell, type PortalMenuItem } from '../../../components/portalShell/PortalShell'
import { NotificationsPage, RequestsPage } from '../../../components/portalShell/PortalRequests'
import { ProfilePage } from '../../../components/portalShell/PortalProfile'
import { loadPortalRole, loadPortalTenant, notePortal } from '../../../components/portalShell/portalApi'
import { roleCan } from '../../../lib/portalRoles'
import { viewingPortal } from '../../../lib/portalView'
import type { PortalMe } from './klPortal'
import { loadAccess, loadBookings, NOT_ON, say, type AgentAccess } from './agent/agentApi'
import { routeText } from './agent/agentWords'
import { day, useList, useTab } from './agent/agentUtil'
import { AgentHome } from './agent/AgentHome'
import { AgentBookingPage, AgentBookings } from './agent/AgentBookings'
import { AgentContainers } from './agent/AgentContainers'
import { AgentMoveForm, AgentMoves } from './agent/AgentMoves'
import { AgentTdr } from './agent/AgentTdr'
import { AgentSoa } from './agent/AgentSoa'
import { AgentAskBooking, AgentBlChange, AgentRequests } from './agent/AgentRequests'

/**
 * The Kinetic agent portal (docs/KINETIC_PORTAL_RULES.md, Agent portal), in the same frame as the customer portal. Agents live under /agent.
 * A page shows only when the login's role can use it; the database checks the role again on every call.
 * Kinetic customers use the shared customer portal, pages/rks/portal/RksPortal.
 */
export function KlPortal({ user, me, onLeave }: { user: AppUser; me: PortalMe; /** View as: Log out closes the view, not the Admin's own session */ onLeave?: () => void }) {
  const { signOut } = useAuthStore()
  const out = () => (onLeave ? onLeave() : void signOut())
  const [who, setWho] = useState<{ role: string; tenantId: string | null } | null>(null)
  const [access, setAccess] = useState<{ a: AgentAccess | null; err: string } | null>(null)
  const state = access?.a?.state ?? 'on'
  // after the agreement ended the bookings are not asked for
  const { rows, err: listErr, reload } = useList(state === 'on' ? loadBookings : null)
  const err = (state === 'on' && listErr) || access?.err || ''
  useEffect(() => {
    let live = true
    void loadAccess().then((a) => { if (live) setAccess({ a, err: '' }) }, (e: unknown) => { if (live) setAccess({ a: null, err: say(e, 'Could not load this page.') }) })
    void Promise.all([loadPortalRole(), loadPortalTenant()]).then(([role, tenantId]) => { if (live) setWho({ role, tenantId }) })
    notePortal('Signed in')
    return () => { live = false }
  }, [])
  const refs = useMemo(() => (rows ?? []).map((b) => ({ ref: b.ref, note: routeText(b.pol, b.pod) })), [rows])
  const role = who?.role ?? 'Viewer', looks = role === 'Viewer'
  const can = { send: roleCan(role, 'requests'), ask: roleCan(role, 'operations'), gate: roleCan(role, 'gate'), money: roleCan(role, 'accounts') }
  const on = state === 'on'
  const sees = { bookings: on && role !== 'Gate moves', gate: on && (can.gate || looks), requests: on && (can.ask || looks), soa: can.money, collect: can.send }
  const notReady = err === NOT_ON
  const menu: PortalMenuItem[] = !who || !access || notReady || state === 'closed' ? [] : [
    { to: '/agent', label: 'Home', icon: Home },
    ...(sees.bookings ? [{ to: '/agent/bookings', label: 'Bookings', icon: Ship }] : []),
    ...(sees.gate ? [{ to: '/agent/containers', label: 'Containers', icon: Boxes }, { to: '/agent/gate-moves', label: 'Gate moves', icon: ArrowLeftRight }] : []),
    ...(sees.bookings ? [{ to: '/agent/tdr', label: 'TDR', icon: FileText }] : []),
    ...(sees.soa ? [{ to: '/agent/soa', label: 'SOA', icon: Landmark }] : []),
    ...(sees.requests ? [{ to: '/agent/requests', label: 'Requests', icon: ClipboardList }] : []),
    { to: '/agent/messages', label: 'Messages', icon: MessageSquare },
    { to: '/agent/notifications', label: 'Notifications', icon: Bell, place: 'bell' },
    { to: '/agent/profile', label: 'Profile and users', icon: UserCog, place: 'profile' },
  ]
  return (
    <PortalShell company="kinetic" portal="agent" partyName={me.agentName ?? ''} userName={user.name || user.email} menu={menu} onSignOut={out}>
      {!viewingPortal() && <PortalTermsGate company="kinetic" agent />}
      {err && !notReady && <Banner tone="bad">{err}</Banner>}
      {!rows || !who || !access ? <Loading /> : notReady ? <Closed name={me.agentName} onOut={out}>The portal is not ready yet. Please write to us.</Closed>
        : state === 'closed' ? <Closed name={me.agentName} onOut={out}>Your agreement with Kinetic Line has ended, and this portal is closed for you. Please write to us by mail.</Closed> : (
        <Routes>
          <Route path="/agent" element={!on ? <Ended name={me.agentName} until={access.a?.until ?? null} soa={sees.soa} /> : <AgentHome me={me} bookings={rows} sees={{ bookings: sees.bookings, gate: sees.gate, soa: sees.soa, collect: sees.collect, send: !looks, write: can.send }} />} />
          {sees.bookings && <Route path="/agent/bookings" element={<AgentBookings rows={rows} seesCollect={sees.collect} />} />}
          <Route path="/agent/bookings/new" element={<Navigate to="/agent/requests/booking" replace />} />
          {sees.bookings && <Route path="/agent/bookings/:ref" element={<AgentBookingPage canSend={can.send} canAsk={can.ask} canCollect={can.send} seesCollect={sees.collect} onChanged={reload} />} />}
          {sees.gate && <Route path="/agent/containers" element={<AgentContainers canSend={can.gate} />} />}
          {sees.gate && <Route path="/agent/gate-moves" element={<AgentMoves canSend={can.gate} />} />}
          {sees.gate && <Route path="/agent/gate-moves/new" element={<AgentMoveForm tenantId={who.tenantId} canSend={can.gate} />} />}
          {sees.bookings && <Route path="/agent/tdr" element={<AgentTdr />} />}
          {sees.soa && <Route path="/agent/soa" element={<AgentSoa tenantId={who.tenantId} canSend={can.money} />} />}
          {sees.requests && <Route path="/agent/requests" element={<AgentRequests canAsk={can.ask} />} />}
          {sees.requests && <Route path="/agent/requests/booking" element={<AgentAskBooking ports={me.ports} bookings={rows} canAsk={can.ask} />} />}
          {sees.requests && <Route path="/agent/requests/bl-change" element={<AgentBlChange bookings={rows} canAsk={can.ask} />} />}
          <Route path="/agent/messages" element={<Page name="Messages"><RequestsPage company="kinetic" agent title="Messages" tenantId={who.tenantId} refs={refs} canWrite={can.send} shipmentHref={sees.bookings ? (r) => `/agent/bookings/${encodeURIComponent(r)}` : undefined} /></Page>} />
          <Route path="/agent/notifications" element={<Page name="Notifications">{viewingPortal() ? <><PageHead title="Notifications" /><PCard><Empty>The agent's own notifications are not shown in this view.</Empty></PCard></> : <NotificationsPage agent note="Updates about your bookings, containers and SOA." />}</Page>} />
          <Route path="/agent/profile" element={<Page name="Profile and users"><ProfilePage company="kinetic" tenantId={who.tenantId} /></Page>} />
          {/* the addresses of the first agent pages, kept for links in older notices */}
          {[['boxes', 'containers'], ['statements', 'soa'], ['documents', 'messages'], ['bl-requests', 'requests']].map(([a, b]) => <Route key={a} path={`/agent/${a}`} element={<Navigate to={`/agent/${b}`} replace />} />)}
          <Route path="*" element={<Navigate to="/agent" replace />} />
        </Routes>
      )}
    </PortalShell>
  )
}

function Page({ name, children }: { name: string; children: ReactNode }) {
  useTab(name)
  return <>{children}</>
}

/** The 60 days after the agreement ended: only the SOA and the messages. */
function Ended({ name, until, soa }: { name: string | null; until: string | null; soa: boolean }) {
  useTab('Home')
  return (
    <>
      <PageHead title={`Welcome, ${name ?? 'agent'}`} />
      <PCard>
        <div className="space-y-3 text-[14px]" data-testid="agent-ended">
          <p>Your agreement with Kinetic Line has ended. {soa ? 'You can still send your SOA and write to us' : 'You can still write to us'} until {day(until)}.</p>
          <div className="flex flex-wrap gap-2">{soa && <Link to="/agent/soa" className={BTN_MAIN}>Open SOA</Link>}<Link to="/agent/messages" className={BTN}>Open messages</Link></div>
        </div>
      </PCard>
    </>
  )
}

/** Before the agent files of the database are in (SQL 3840 to 3844), or after the 60 days. */
function Closed({ name, onOut, children }: { name: string | null; onOut: () => void; children: ReactNode }) {
  useTab('Home')
  return <><PageHead title={`Welcome, ${name ?? 'agent'}`} /><PCard><div className="flex flex-wrap items-center justify-between gap-3 text-[14px]" data-testid="portal-not-ready"><span>{children}</span><button type="button" onClick={onOut} className={BTN}>Sign out</button></div></PCard></>
}
